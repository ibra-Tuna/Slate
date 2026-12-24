//! Truthful GPU adapter telemetry (Session 1).
//!
//! Dedicated adapter memory only — never host RAM or the pagefile. The service asks an
//! ordered set of providers and caches the result briefly so the 2 s Session pane poll and
//! per-turn placement preflight do not pay for a probe every time:
//!
//! - **Windows:** DXGI (`IDXGIFactory1::EnumAdapters1` + `IDXGIAdapter1::GetDesc1`) is the
//!   primary cross-vendor probe for adapter name, vendor, dedicated VRAM total and shared
//!   memory. System-wide dedicated usage comes from the Windows `GPU Adapter Memory(*)\Dedicated
//!   Usage` PDH counter (matched by adapter LUID); when PDH has no sample, the DXGI 1.4 local
//!   budget (`IDXGIAdapter3::QueryVideoMemoryInfo`) is the documented fallback.
//! - **Linux:** `/sys/class/drm/card*/device` (`mem_info_vram_total` / `mem_info_vram_used`)
//!   for AMD/Intel cards.
//! - **NVML (optional feature `nvml`):** dynamically loads `nvml.dll` / `libnvidia-ml.so.1`
//!   with `libloading` to enrich NVIDIA samples with system-wide used VRAM. The feature is
//!   off by default and its absence never affects AMD/Intel probes.
//! - **nvidia-smi fallback:** only consulted when no platform provider produced a sample;
//!   runs through `ProcessGuard` with a 5 s cap.
//!
//! When every provider fails the service returns `None`; callers turn that into
//! `GpuStatus::unavailable()` (`source: "unavailable"`, zero bytes), never a fabricated budget.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::models::{GpuStatus, SpillEvent};
use crate::services::process_guard::ProcessGuard;

/// Product rule: inference executes on the GPU only.
pub const GPU_ONLY: bool = true;
/// Product rule: host RAM may extend VRAM (partial offload), not replace it.
pub const RAM_FALLBACK_ALLOWED: bool = true;
/// Product rule: CPU-only inference is never allowed.
pub const CPU_FALLBACK_ALLOWED: bool = false;

pub const SOURCE_UNAVAILABLE: &str = "unavailable";
pub const SOURCE_DXGI: &str = "dxgi";
pub const SOURCE_SYSFS: &str = "sysfs";
pub const SOURCE_NVIDIA_SMI: &str = "nvidia-smi";
pub const SOURCE_NVML: &str = "nvml";

const PROBE_TIMEOUT: Duration = Duration::from_secs(5);
const DEFAULT_CACHE_TTL: Duration = Duration::from_secs(1);
const MIB: u64 = 1024 * 1024;

/// One truthful adapter sample. `vram_*` are dedicated adapter bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GpuSample {
    pub adapter_name: String,
    /// One of `nvidia` | `amd` | `intel` | `apple` | `unknown`.
    pub vendor: String,
    pub vram_total_bytes: u64,
    pub vram_used_bytes: u64,
    pub vram_free_bytes: u64,
    pub shared_memory_bytes: Option<u64>,
    pub source: String,
}

impl GpuSample {
    /// Clamp contradictory numbers and normalize vendor/source strings.
    pub fn normalized(mut self) -> Self {
        self.vendor = normalize_vendor(&self.vendor);
        self.adapter_name = self.adapter_name.trim().to_string();
        self.vram_used_bytes = self.vram_used_bytes.min(self.vram_total_bytes);
        self.vram_free_bytes = self.vram_total_bytes.saturating_sub(self.vram_used_bytes);
        self.shared_memory_bytes = self.shared_memory_bytes.filter(|b| *b > 0);
        self
    }

    /// Whether this sample describes a usable GPU (dedicated or shared GPU memory reported).
    pub fn is_usable_gpu(&self) -> bool {
        self.vram_total_bytes > 0 || self.shared_memory_bytes.unwrap_or(0) > 0
    }

    /// Converts the sample into the wire `GpuStatus` with the frozen product policy flags.
    pub fn into_status(self, tenants: Vec<String>, last_spill: Option<SpillEvent>) -> GpuStatus {
        let sample = self.normalized();
        GpuStatus {
            adapter_name: sample.adapter_name,
            vendor: sample.vendor,
            vram_total_bytes: sample.vram_total_bytes,
            vram_used_bytes: sample.vram_used_bytes,
            vram_free_bytes: sample.vram_free_bytes,
            shared_memory_bytes: sample.shared_memory_bytes,
            source: sample.source,
            gpu_only: GPU_ONLY,
            ram_fallback_allowed: RAM_FALLBACK_ALLOWED,
            cpu_fallback_allowed: CPU_FALLBACK_ALLOWED,
            sampled_at: chrono::Utc::now().to_rfc3339(),
            tenants,
            last_spill,
            ep: None,
        }
    }
}

/// A synchronous probe provider (DXGI, sysfs, NVML). Embedded/async shell probes live in
/// [`GpuTelemetry`] so the trait stays object-safe and cheap.
pub trait GpuProvider: Send + Sync {
    fn sample(&self) -> Option<GpuSample>;
}

/// Cached GPU telemetry service. Cheap to share via `AppState`.
pub struct GpuTelemetry {
    primary: Option<Arc<dyn GpuProvider>>,
    nvml: Option<Arc<dyn GpuProvider>>,
    allow_nvidia_smi: bool,
    cache: Mutex<Option<(Instant, Option<GpuSample>)>>,
    ttl: Duration,
}

impl Default for GpuTelemetry {
    fn default() -> Self {
        Self::new()
    }
}

impl std::fmt::Debug for GpuTelemetry {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GpuTelemetry")
            .field("primary", &self.primary.is_some())
            .field("nvml", &self.nvml.is_some())
            .field("allow_nvidia_smi", &self.allow_nvidia_smi)
            .finish()
    }
}

impl GpuTelemetry {
    /// Production service: platform provider (DXGI/sysfs) + optional NVML + nvidia-smi
    /// fallback when no in-process provider works.
    pub fn new() -> Self {
        Self {
            primary: platform_provider(),
            nvml: nvml_provider(),
            allow_nvidia_smi: true,
            cache: Mutex::new(None),
            ttl: DEFAULT_CACHE_TTL,
        }
    }

    /// Explicit providers for tests or embeddings: never shells out and never reads hardware
    /// unless the injected provider does.
    pub fn from_providers(
        primary: Option<Arc<dyn GpuProvider>>,
        nvml: Option<Arc<dyn GpuProvider>>,
    ) -> Self {
        Self {
            primary,
            nvml,
            allow_nvidia_smi: false,
            cache: Mutex::new(None),
            ttl: DEFAULT_CACHE_TTL,
        }
    }

    pub fn with_ttl(mut self, ttl: Duration) -> Self {
        self.ttl = ttl;
        self
    }

    /// Samples the injected in-process providers only (synchronous; used by tests).
    pub fn sample_inprocess(&self) -> Option<GpuSample> {
        let primary = self.primary.as_ref().and_then(|p| p.sample());
        let nvml = self.nvml.as_ref().and_then(|p| p.sample());
        merge_samples(primary, nvml)
    }

    /// Current sample, cached for [`Self::ttl`]. `None` = no verified adapter.
    pub async fn sample(&self) -> Option<GpuSample> {
        if let Some(hit) = self.cached() {
            return hit;
        }
        let mut sample = self.sample_inprocess();
        if sample.is_none() && self.allow_nvidia_smi {
            sample = probe_nvidia_smi()
                .await
                .map(|(name, total, used)| GpuSample {
                    adapter_name: name,
                    vendor: "nvidia".into(),
                    vram_total_bytes: total,
                    vram_used_bytes: used,
                    vram_free_bytes: total.saturating_sub(used),
                    shared_memory_bytes: None,
                    source: SOURCE_NVIDIA_SMI.into(),
                });
        }
        let sample = sample.map(GpuSample::normalized);
        *self.cache.lock().unwrap_or_else(|p| p.into_inner()) =
            Some((Instant::now(), sample.clone()));
        sample
    }

    fn cached(&self) -> Option<Option<GpuSample>> {
        let guard = self.cache.lock().unwrap_or_else(|p| p.into_inner());
        let (at, sample) = guard.as_ref()?;
        (at.elapsed() < self.ttl).then(|| sample.clone())
    }
}

/// Merge a platform sample with an optional NVML sample. NVML only enriches an NVIDIA
/// primary sample (system-wide used bytes); it never replaces a non-NVIDIA adapter.
pub fn merge_samples(primary: Option<GpuSample>, nvml: Option<GpuSample>) -> Option<GpuSample> {
    let primary = primary.map(GpuSample::normalized);
    let nvml = nvml.map(GpuSample::normalized);
    match (primary, nvml) {
        (Some(mut base), Some(nvml)) if base.vendor == "nvidia" && nvml.vram_total_bytes > 0 => {
            if nvml.vram_used_bytes <= base.vram_total_bytes {
                base.vram_used_bytes = nvml.vram_used_bytes;
                base = base.normalized();
            }
            Some(base)
        }
        (Some(base), _) => Some(base),
        (None, Some(mut nvml)) => {
            nvml.source = SOURCE_NVML.into();
            Some(nvml.normalized())
        }
        (None, None) => None,
    }
}

fn normalize_vendor(v: &str) -> String {
    match v.trim().to_ascii_lowercase().as_str() {
        "nvidia" | "0x10de" | "10de" => "nvidia".into(),
        "amd" | "ati" | "0x1002" | "1002" => "amd".into(),
        "intel" | "0x8086" | "8086" => "intel".into(),
        "apple" | "0x106b" | "106b" => "apple".into(),
        _ => "unknown".into(),
    }
}

pub fn vendor_from_pci(vendor_id: u32) -> &'static str {
    match vendor_id {
        0x10DE => "nvidia",
        0x1002 => "amd",
        0x8086 => "intel",
        0x106B => "apple",
        _ => "unknown",
    }
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn vendor_from_sysfs_hex(raw: &str) -> String {
    let trimmed = raw.trim().trim_start_matches("0x").trim_start_matches("0X");
    let id = u32::from_str_radix(trimmed, 16).unwrap_or(0);
    vendor_from_pci(id).to_string()
}

fn platform_provider() -> Option<Arc<dyn GpuProvider>> {
    #[cfg(windows)]
    {
        Some(Arc::new(dxgi::DxgiProvider))
    }
    #[cfg(all(not(windows), target_os = "linux"))]
    {
        Some(Arc::new(sysfs::SysfsProvider))
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        None
    }
}

fn nvml_provider() -> Option<Arc<dyn GpuProvider>> {
    #[cfg(feature = "nvml")]
    {
        Some(Arc::new(nvml::NvmlProvider))
    }
    #[cfg(not(feature = "nvml"))]
    {
        None
    }
}

// ---------------------------------------------------------------- nvidia-smi fallback

/// Parses `nvidia-smi --query-gpu=name,memory.total,memory.used` CSV (nounits, MiB).
/// Multi-GPU output sums dedicated VRAM; the first adapter's name is kept.
pub fn parse_nvidia_smi(out: &str) -> Option<(String, u64, u64)> {
    let mut name = String::new();
    let mut total = 0u64;
    let mut used = 0u64;
    let mut rows = 0usize;
    for line in out.lines().map(str::trim).filter(|l| !l.is_empty()) {
        let mut it = line.split(',').map(str::trim);
        let adapter = it.next()?;
        let t: u64 = it.next()?.parse().ok()?;
        let u: u64 = it.next()?.parse().ok()?;
        if adapter.is_empty() || adapter.eq_ignore_ascii_case("N/A") {
            return None;
        }
        if rows == 0 {
            name = adapter.to_string();
        }
        total = total.saturating_add(t.saturating_mul(MIB));
        used = used.saturating_add(u.saturating_mul(MIB));
        rows += 1;
    }
    (rows > 0).then_some((name, total, used))
}

async fn probe_nvidia_smi() -> Option<(String, u64, u64)> {
    let mut cmd = tokio::process::Command::new("nvidia-smi");
    cmd.args([
        "--query-gpu=name,memory.total,memory.used",
        "--format=csv,noheader,nounits",
    ])
    .stdout(std::process::Stdio::piped())
    .stderr(std::process::Stdio::null())
    .stdin(std::process::Stdio::null());
    let mut child = ProcessGuard::spawn(cmd).ok()?;
    let stdout = child.take_stdout();
    let read = async {
        let mut out = String::new();
        if let Some(mut so) = stdout {
            use tokio::io::AsyncReadExt;
            let _ = so.read_to_string(&mut out).await;
        }
        let status = child.wait().await;
        (out, status)
    };
    match tokio::time::timeout(PROBE_TIMEOUT, read).await {
        Ok((out, Ok(st))) if st.success() => parse_nvidia_smi(&out),
        _ => None,
    }
}

// ---------------------------------------------------------------- Windows DXGI + PDH

#[cfg(windows)]
mod dxgi {
    use super::{GpuProvider, GpuSample, SOURCE_DXGI, vendor_from_pci};
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, DXGI_ADAPTER_DESC1, DXGI_ADAPTER_FLAG_SOFTWARE, DXGI_ERROR_NOT_FOUND,
        DXGI_MEMORY_SEGMENT_GROUP_LOCAL, DXGI_MEMORY_SEGMENT_GROUP_NON_LOCAL,
        DXGI_QUERY_VIDEO_MEMORY_INFO, IDXGIAdapter1, IDXGIAdapter3, IDXGIFactory1,
    };
    use windows::core::{Interface, PCWSTR, PWSTR};

    pub struct DxgiProvider;

    impl GpuProvider for DxgiProvider {
        fn sample(&self) -> Option<GpuSample> {
            unsafe { sample_dxgi() }
        }
    }

    unsafe fn sample_dxgi() -> Option<GpuSample> {
        let factory: IDXGIFactory1 = unsafe { CreateDXGIFactory1().ok()? };
        let mut candidates: Vec<(DXGI_ADAPTER_DESC1, IDXGIAdapter1)> = Vec::new();
        let mut index = 0u32;
        loop {
            match unsafe { factory.EnumAdapters1(index) } {
                Ok(adapter) => {
                    index += 1;
                    let Ok(desc) = (unsafe { adapter.GetDesc1() }) else {
                        continue;
                    };
                    let flags = desc.Flags as i32;
                    if flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 != 0 {
                        continue;
                    }
                    // Bit 1 is DXGI_ADAPTER_FLAG_REMOTE; skip remote session adapters.
                    if flags & 1 != 0 {
                        continue;
                    }
                    candidates.push((desc, adapter));
                }
                Err(e) if e.code() == DXGI_ERROR_NOT_FOUND => break,
                Err(_) => break,
            }
        }
        if candidates.is_empty() {
            return None;
        }
        // Prefer the adapter with the most dedicated VRAM; fall back to shared memory.
        candidates.sort_by_key(|(d, _)| (d.DedicatedVideoMemory, d.SharedSystemMemory));
        let (desc, adapter) = candidates.pop()?;
        let total = desc.DedicatedVideoMemory as u64;
        let mut shared = (desc.SharedSystemMemory > 0).then_some(desc.SharedSystemMemory as u64);
        let luid = format!(
            "luid_0x{:08x}_0x{:08x}",
            desc.AdapterLuid.HighPart as u32, desc.AdapterLuid.LowPart
        );

        let mut used = pdh_dedicated_usage(&luid);
        if let Ok(adapter3) = adapter.cast::<IDXGIAdapter3>() {
            if used.is_none() {
                let mut info = DXGI_QUERY_VIDEO_MEMORY_INFO::default();
                if unsafe {
                    adapter3.QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_LOCAL, &mut info)
                }
                .is_ok()
                    && info.Budget > 0
                {
                    used = Some(total.saturating_sub(info.Budget));
                }
            }
            if shared.is_none() {
                let mut info = DXGI_QUERY_VIDEO_MEMORY_INFO::default();
                if unsafe {
                    adapter3.QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_NON_LOCAL, &mut info)
                }
                .is_ok()
                    && info.Budget > 0
                {
                    shared = Some(info.Budget);
                }
            }
        }

        let used = used.unwrap_or(0).min(total);
        Some(GpuSample {
            adapter_name: wide_to_string(&desc.Description),
            vendor: vendor_from_pci(desc.VendorId).into(),
            vram_total_bytes: total,
            vram_used_bytes: used,
            vram_free_bytes: total.saturating_sub(used),
            shared_memory_bytes: shared,
            source: SOURCE_DXGI.into(),
        })
    }

    fn wide_to_string(raw: &[u16]) -> String {
        let end = raw.iter().position(|c| *c == 0).unwrap_or(raw.len());
        String::from_utf16_lossy(&raw[..end]).trim().to_string()
    }

    fn pwstr_to_string(p: PWSTR) -> Option<String> {
        if p.is_null() {
            return None;
        }
        let mut len = 0usize;
        unsafe {
            while len < 512 && *p.0.add(len) != 0 {
                len += 1;
            }
            if len == 0 {
                return None;
            }
            Some(String::from_utf16_lossy(std::slice::from_raw_parts(
                p.0, len,
            )))
        }
    }

    struct PdhQueryHandle(windows::Win32::System::Performance::PDH_HQUERY);
    impl Drop for PdhQueryHandle {
        fn drop(&mut self) {
            unsafe {
                let _ = windows::Win32::System::Performance::PdhCloseQuery(self.0);
            }
        }
    }

    /// System-wide dedicated usage from the PDH `GPU Adapter Memory` counter set, matched by
    /// adapter LUID (same source Task Manager uses). `None` when counters are unavailable.
    fn pdh_dedicated_usage(luid: &str) -> Option<u64> {
        use windows::Win32::System::Performance::*;
        unsafe {
            let mut query = PDH_HQUERY::default();
            if PdhOpenQueryW(PCWSTR::null(), 0, &mut query) != 0 {
                return None;
            }
            let query = PdhQueryHandle(query);
            let path: Vec<u16> = "\\GPU Adapter Memory(*)\\Dedicated Usage"
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            let mut counter = PDH_HCOUNTER::default();
            if PdhAddEnglishCounterW(query.0, PCWSTR(path.as_ptr()), 0, &mut counter) != 0 {
                return None;
            }
            if PdhCollectQueryData(query.0) != 0 {
                return None;
            }
            let mut size: u32 = 0;
            let mut count: u32 = 0;
            let status =
                PdhGetFormattedCounterArrayW(counter, PDH_FMT_LARGE, &mut size, &mut count, None);
            if status != PDH_MORE_DATA || size == 0 || count == 0 {
                return None;
            }
            let cap =
                (size as usize).div_ceil(std::mem::size_of::<PDH_FMT_COUNTERVALUE_ITEM_W>()) + 1;
            let mut items = vec![PDH_FMT_COUNTERVALUE_ITEM_W::default(); cap];
            let status = PdhGetFormattedCounterArrayW(
                counter,
                PDH_FMT_LARGE,
                &mut size,
                &mut count,
                Some(items.as_mut_ptr()),
            );
            if status != 0 {
                return None;
            }
            let parsed: Vec<(String, u64)> = items
                .iter()
                .take(count as usize)
                .filter_map(|item| {
                    if item.FmtValue.CStatus != 0 {
                        return None;
                    }
                    let value = item.FmtValue.Anonymous.largeValue.max(0) as u64;
                    Some((pwstr_to_string(item.szName)?, value))
                })
                .collect();
            usage_from_pdh_items(luid, &parsed)
        }
    }

    /// Picks the PDH instance for the adapter LUID. Multiple `_phys_N` rows for one LUID are
    /// summed; an exact instance match wins first.
    pub fn usage_from_pdh_items(luid: &str, items: &[(String, u64)]) -> Option<u64> {
        let luid = luid.to_ascii_lowercase();
        let exact = items
            .iter()
            .find(|(name, _)| name.eq_ignore_ascii_case(&luid));
        if let Some((_, value)) = exact {
            return Some(*value);
        }
        let mut total = 0u64;
        let mut matched = false;
        for (name, value) in items {
            let lower = name.to_ascii_lowercase();
            if lower == luid || lower.starts_with(&format!("{luid}_")) {
                total = total.saturating_add(*value);
                matched = true;
            }
        }
        matched.then_some(total)
    }
}

// ---------------------------------------------------------------- Linux sysfs

#[cfg(target_os = "linux")]
mod sysfs {
    use super::{GpuProvider, GpuSample, SOURCE_SYSFS, vendor_from_sysfs_hex};
    use std::fs;
    use std::path::Path;

    pub struct SysfsProvider;

    impl GpuProvider for SysfsProvider {
        fn sample(&self) -> Option<GpuSample> {
            sample_sysfs(Path::new("/sys/class/drm"))
        }
    }

    pub fn sample_sysfs(root: &Path) -> Option<GpuSample> {
        let entries = fs::read_dir(root).ok()?;
        let mut best: Option<GpuSample> = None;
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            let Some(card) = name.strip_prefix("card") else {
                continue;
            };
            if card.is_empty() || !card.chars().all(|c| c.is_ascii_digit()) {
                continue;
            }
            let Some(sample) = read_card(&entry.path().join("device")) else {
                continue;
            };
            if best
                .as_ref()
                .is_none_or(|b| sample.vram_total_bytes > b.vram_total_bytes)
            {
                best = Some(sample);
            }
        }
        best
    }

    fn read_card(device: &Path) -> Option<GpuSample> {
        let vendor = read_trim(&device.join("vendor"))
            .map(|v| vendor_from_sysfs_hex(&v))
            .unwrap_or_else(|| "unknown".into());
        let total = read_u64(&device.join("mem_info_vram_total"))
            .or_else(|| read_u64(&device.join("lmem_total_bytes")))?;
        if total == 0 {
            return None;
        }
        let used = read_u64(&device.join("mem_info_vram_used"))
            .or_else(|| read_u64(&device.join("lmem_used_bytes")))
            .unwrap_or(0)
            .min(total);
        let name = read_trim(&device.join("product_name"))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| match vendor.as_str() {
                "amd" => "AMD GPU".into(),
                "intel" => "Intel GPU".into(),
                "nvidia" => "NVIDIA GPU".into(),
                _ => "GPU".into(),
            });
        Some(GpuSample {
            adapter_name: name,
            vendor,
            vram_total_bytes: total,
            vram_used_bytes: used,
            vram_free_bytes: total.saturating_sub(used),
            shared_memory_bytes: None,
            source: SOURCE_SYSFS.into(),
        })
    }

    fn read_trim(path: &Path) -> Option<String> {
        fs::read_to_string(path)
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    }

    fn read_u64(path: &Path) -> Option<u64> {
        read_trim(path)?.parse().ok()
    }
}

// ---------------------------------------------------------------- optional NVML

#[cfg(feature = "nvml")]
mod nvml {
    use super::{GpuProvider, GpuSample, SOURCE_NVML};
    use std::ffi::{CStr, c_char, c_void};

    pub struct NvmlProvider;

    #[repr(C)]
    struct NvmlMemory {
        total: u64,
        free: u64,
        used: u64,
    }

    type Return = i32;
    type InitFn = unsafe extern "C" fn() -> Return;
    type ShutdownFn = unsafe extern "C" fn() -> Return;
    type CountFn = unsafe extern "C" fn(*mut u32) -> Return;
    type HandleFn = unsafe extern "C" fn(u32, *mut *mut c_void) -> Return;
    type MemoryFn = unsafe extern "C" fn(*mut c_void, *mut NvmlMemory) -> Return;
    type NameFn = unsafe extern "C" fn(*mut c_void, *mut c_char, u32) -> Return;

    impl GpuProvider for NvmlProvider {
        fn sample(&self) -> Option<GpuSample> {
            sample_nvml()
        }
    }

    fn load_library() -> Option<libloading::Library> {
        let names: &[&str] = if cfg!(windows) {
            &["nvml.dll"]
        } else {
            &["libnvidia-ml.so.1", "libnvidia-ml.so"]
        };
        for name in names {
            if let Ok(lib) = unsafe { libloading::Library::new(*name) } {
                return Some(lib);
            }
        }
        None
    }

    fn sample_nvml() -> Option<GpuSample> {
        let lib = load_library()?;
        unsafe {
            let init: libloading::Symbol<InitFn> = lib.get(b"nvmlInit_v2\0").ok()?;
            let shutdown: libloading::Symbol<ShutdownFn> = lib.get(b"nvmlShutdown\0").ok()?;
            let count: libloading::Symbol<CountFn> = lib.get(b"nvmlDeviceGetCount_v2\0").ok()?;
            let handle: libloading::Symbol<HandleFn> =
                lib.get(b"nvmlDeviceGetHandleByIndex_v2\0").ok()?;
            let memory: libloading::Symbol<MemoryFn> =
                lib.get(b"nvmlDeviceGetMemoryInfo\0").ok()?;
            let name_fn: libloading::Symbol<NameFn> = lib.get(b"nvmlDeviceGetName\0").ok()?;

            if init() != 0 {
                return None;
            }
            let sample = (|| {
                let mut device_count = 0u32;
                if count(&mut device_count) != 0 || device_count == 0 {
                    return None;
                }
                // Match DXGI's single-adapter semantics: pick the NVIDIA device with the most
                // dedicated memory instead of summing unrelated GPUs.
                let mut best: Option<(String, NvmlMemory)> = None;
                for index in 0..device_count {
                    let mut dev: *mut c_void = std::ptr::null_mut();
                    if handle(index, &mut dev) != 0 || dev.is_null() {
                        continue;
                    }
                    let mut mem = NvmlMemory {
                        total: 0,
                        free: 0,
                        used: 0,
                    };
                    if memory(dev, &mut mem) != 0 || mem.total == 0 {
                        continue;
                    }
                    let mut buf = [0 as c_char; 96];
                    let mut label = format!("NVIDIA GPU {index}");
                    if name_fn(dev, buf.as_mut_ptr(), buf.len() as u32) == 0 {
                        if let Ok(s) = CStr::from_ptr(buf.as_ptr()).to_str() {
                            let s = s.trim();
                            if !s.is_empty() {
                                label = s.to_string();
                            }
                        }
                    }
                    if best.as_ref().is_none_or(|(_, b)| mem.total > b.total) {
                        best = Some((label, mem));
                    }
                }
                let (adapter_name, mem) = best?;
                Some(GpuSample {
                    adapter_name,
                    vendor: "nvidia".into(),
                    vram_total_bytes: mem.total,
                    vram_used_bytes: mem.used.min(mem.total),
                    vram_free_bytes: mem.free.min(mem.total),
                    shared_memory_bytes: None,
                    source: SOURCE_NVML.into(),
                })
            })();
            let _ = shutdown();
            sample
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(name: &str, vendor: &str, total: u64, used: u64) -> GpuSample {
        GpuSample {
            adapter_name: name.into(),
            vendor: vendor.into(),
            vram_total_bytes: total,
            vram_used_bytes: used,
            vram_free_bytes: total.saturating_sub(used),
            shared_memory_bytes: None,
            source: SOURCE_DXGI.into(),
        }
    }

    #[test]
    fn parses_nvidia_smi_bytes_and_rejects_garbage() {
        assert_eq!(
            parse_nvidia_smi("NVIDIA GeForce RTX 4070, 8192, 1024\n"),
            Some(("NVIDIA GeForce RTX 4070".into(), 8192 * MIB, 1024 * MIB))
        );
        assert_eq!(
            parse_nvidia_smi("RTX 4070, 8192, 1024\nRTX 4070, 8192, 2\n"),
            Some(("RTX 4070".into(), 16384 * MIB, 1026 * MIB))
        );
        assert_eq!(parse_nvidia_smi(""), None);
        assert_eq!(parse_nvidia_smi("N/A, N/A, N/A"), None);
        assert_eq!(parse_nvidia_smi("RTX 4070, N/A, 1024"), None);
    }

    #[test]
    fn vendor_mapping_covers_non_nvidia_adapters() {
        assert_eq!(vendor_from_pci(0x10DE), "nvidia");
        assert_eq!(vendor_from_pci(0x1002), "amd");
        assert_eq!(vendor_from_pci(0x8086), "intel");
        assert_eq!(vendor_from_pci(0x106B), "apple");
        assert_eq!(vendor_from_pci(0x1234), "unknown");
        assert_eq!(vendor_from_sysfs_hex("0x1002\n"), "amd");
        assert_eq!(normalize_vendor("NVIDIA"), "nvidia");
        assert_eq!(normalize_vendor("something"), "unknown");
    }

    #[test]
    fn normalization_clamps_used_and_free() {
        let s = sample("Card", "AMD", 100, 250).normalized();
        assert_eq!(s.vendor, "amd");
        assert_eq!(s.vram_used_bytes, 100);
        assert_eq!(s.vram_free_bytes, 0);
        let mut with_zero_shared = s.clone();
        with_zero_shared.shared_memory_bytes = Some(0);
        assert_eq!(with_zero_shared.normalized().shared_memory_bytes, None);
    }

    #[test]
    fn sample_maps_to_status_with_policy_flags() {
        let mut s = sample("Radeon RX 7800", "amd", 16 * 1024 * MIB, 4 * 1024 * MIB);
        s.shared_memory_bytes = Some(8 * 1024 * MIB);
        let status = s.into_status(vec!["slate-chat".into()], None);
        assert_eq!(status.adapter_name, "Radeon RX 7800");
        assert_eq!(status.vendor, "amd");
        assert_eq!(status.vram_total_bytes, 16 * 1024 * MIB);
        assert_eq!(status.vram_used_bytes, 4 * 1024 * MIB);
        assert_eq!(status.vram_free_bytes, 12 * 1024 * MIB);
        assert_eq!(status.shared_memory_bytes, Some(8 * 1024 * MIB));
        assert_eq!(status.source, SOURCE_DXGI);
        assert!(status.gpu_only && status.ram_fallback_allowed && !status.cpu_fallback_allowed);
        assert!(!status.sampled_at.is_empty());
        assert_eq!(status.tenants, vec!["slate-chat".to_string()]);
        assert!(status.last_spill.is_none());
    }

    #[test]
    fn merge_prefers_nvml_used_for_nvidia_only() {
        let amd = sample("Radeon", "amd", 8_000, 1_000);
        let nv = sample("RTX", "nvidia", 6_000, 2_500);
        let merged = merge_samples(Some(amd.clone()), Some(nv.clone())).unwrap();
        assert_eq!(merged.vendor, "amd");
        assert_eq!(merged.vram_used_bytes, 1_000);
        assert_eq!(merged.source, SOURCE_DXGI);

        let nvidia = sample("GTX 1060", "nvidia", 6_000, 100);
        let merged = merge_samples(Some(nvidia), Some(nv)).unwrap();
        assert_eq!(merged.adapter_name, "GTX 1060");
        assert_eq!(merged.vram_total_bytes, 6_000);
        assert_eq!(merged.vram_used_bytes, 2_500);
        assert_eq!(merged.vram_free_bytes, 3_500);
        assert_eq!(merged.source, SOURCE_DXGI);

        // Implausible NVML used (> DXGI total) is ignored.
        let nvidia = sample("GTX 1060", "nvidia", 6_000, 100);
        let huge = sample("RTX", "nvidia", 24_000, 20_000);
        let merged = merge_samples(Some(nvidia), Some(huge)).unwrap();
        assert_eq!(merged.vram_used_bytes, 100);

        // NVML alone is reported as its own source.
        let merged = merge_samples(None, Some(sample("RTX", "nvidia", 8_000, 2_000))).unwrap();
        assert_eq!(merged.source, SOURCE_NVML);
        assert!(merge_samples(None, None).is_none());
    }

    #[test]
    #[cfg(windows)]
    fn pdh_items_match_by_luid_and_sum_phys_nodes() {
        use super::dxgi::usage_from_pdh_items;
        let items = vec![
            ("luid_0x00000000_0x0000efbe_phys_0".to_string(), 1_500),
            ("luid_0x00000000_0x00010233_phys_0".to_string(), 9),
        ];
        let usage = usage_from_pdh_items("luid_0x00000000_0x0000EFBE", &items);
        assert_eq!(usage, Some(1_500));
        let split = vec![
            ("luid_0x00000000_0x0000efbe_phys_0".to_string(), 100),
            ("luid_0x00000000_0x0000efbe_phys_1".to_string(), 50),
        ];
        assert_eq!(
            usage_from_pdh_items("luid_0x00000000_0x0000efbe", &split),
            Some(150)
        );
        assert_eq!(
            usage_from_pdh_items("luid_0x00000000_0x0000ffff", &items),
            None
        );
    }

    #[test]
    #[ignore = "reads real GPU hardware"]
    fn probe_real_adapter_smoke() {
        let t = GpuTelemetry::new();
        let sample = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(t.sample());
        eprintln!("GPU sample: {sample:?}");
        assert!(sample.is_some());
    }

    #[test]
    fn telemetry_uses_injected_providers_without_hardware() {
        struct Static(Option<GpuSample>);
        impl GpuProvider for Static {
            fn sample(&self) -> Option<GpuSample> {
                self.0.clone()
            }
        }
        let telemetry = GpuTelemetry::from_providers(
            Some(Arc::new(Static(Some(sample(
                "RX 7800", "amd", 8_000, 2_000,
            ))))),
            None,
        );
        let got = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap()
            .block_on(telemetry.sample())
            .unwrap();
        assert_eq!(got.adapter_name, "RX 7800");
        assert_eq!(got.vram_free_bytes, 6_000);

        let none = GpuTelemetry::from_providers(Some(Arc::new(Static(None))), None);
        assert!(
            tokio::runtime::Builder::new_current_thread()
                .build()
                .unwrap()
                .block_on(none.sample())
                .is_none()
        );
    }
}
