//! Adapter-based local model catalog. Scans `modelRoot` read-only (never writes into it) and
//! describes discovered models by engine adapter: Ollama, local OpenAI-compatible servers,
//! Parakeet-TDT ONNX (STT) and Chatterbox ONNX (TTS). Custom folders can add a `slate-model.json`
//! descriptor matching one of the supported engine schemas.

use std::collections::{BTreeMap, HashMap};
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, UNIX_EPOCH};

use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::models::{
    LocalEngineKind, LocalModelDescriptor, LocalModelFileInfo, ModelCatalog, ModelSummary,
};
use crate::services::http_egress::is_loopback;
use crate::services::voice::resolve_model_root;
use crate::state::AppState;

type HashCache = Mutex<HashMap<(PathBuf, u64, u128), String>>;

fn sha256_cached(path: &Path) -> Option<String> {
    static CACHE: OnceLock<HashCache> = OnceLock::new();
    let meta = path.metadata().ok()?;
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let key = (path.to_path_buf(), meta.len(), modified);
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(map) = cache.lock()
        && let Some(hit) = map.get(&key)
    {
        return Some(hit.clone());
    }
    let digest = sha256_file(path)?;
    if let Ok(mut map) = cache.lock() {
        map.insert(key, digest.clone());
    }
    Some(digest)
}

fn file_info(path: &Path, name: &str, verify: Option<&str>) -> Option<LocalModelFileInfo> {
    let meta = path.metadata().ok()?;
    let sha256 = verify.map(|_| sha256_cached(path).unwrap_or_default());
    let verified = verify.map(|expected| {
        sha256
            .as_deref()
            .is_some_and(|h| h.eq_ignore_ascii_case(expected))
    });
    Some(LocalModelFileInfo {
        name: name.to_string(),
        bytes: meta.len(),
        sha256,
        verified,
    })
}

fn sha256_file(path: &Path) -> Option<String> {
    let mut f = File::open(path).ok()?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 1024 * 1024];
    loop {
        let n = f.read(&mut buf).ok()?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Some(
        hasher
            .finalize()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect(),
    )
}

/// Parse `SHA256SUMS` (`<hex>  <relative path>`) into a path->expected-hash map.
fn sha_sums(folder: &Path) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let Ok(text) = std::fs::read_to_string(folder.join("SHA256SUMS")) else {
        return out;
    };
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut parts = line.split_whitespace();
        if let (Some(hash), Some(name)) = (parts.next(), parts.next()) {
            out.insert(
                name.trim_start_matches('*').replace('\\', "/"),
                hash.to_ascii_lowercase(),
            );
        }
    }
    out
}

fn parakeet_descriptor(folder: &Path, verify: bool) -> Option<LocalModelDescriptor> {
    let entries: Vec<_> = std::fs::read_dir(folder).ok()?.flatten().collect();
    let names: Vec<String> = entries
        .iter()
        .filter_map(|e| e.file_name().into_string().ok())
        .collect();
    let encoder = names
        .iter()
        .find(|n| n.starts_with("encoder") && n.ends_with(".onnx") && !n.contains(".int8."))
        .cloned();
    let decoder = names
        .iter()
        .find(|n| {
            (n.starts_with("decoder_joint") || n.starts_with("decoder-model"))
                && n.ends_with(".onnx")
                && !n.contains(".int8.")
        })
        .cloned();
    let has_vocab = names.iter().any(|n| n == "vocab.txt");
    let has_config = names.iter().any(|n| n == "config.json");
    if encoder.is_none() && decoder.is_none() && !has_vocab {
        return None;
    }
    let directory = folder.file_name()?.to_string_lossy().to_string();
    let mut files = Vec::new();
    for name in [
        encoder.clone(),
        decoder.clone(),
        has_vocab.then(|| "vocab.txt".to_string()),
        has_config.then(|| "config.json".to_string()),
    ]
    .into_iter()
    .flatten()
    {
        if let Some(info) = file_info(&folder.join(&name), &name, None) {
            files.push(info);
        }
    }
    let ready = encoder.is_some() && decoder.is_some() && has_vocab && has_config;
    let mut detail = Vec::new();
    if encoder.is_none() {
        detail.push("missing encoder-model*.onnx".to_string());
    }
    if decoder.is_none() {
        detail.push("missing decoder_joint-model*.onnx".to_string());
    }
    if !has_vocab {
        detail.push("missing vocab.txt".to_string());
    }
    if !has_config {
        detail.push("missing config.json".to_string());
    }
    if verify {
        // Parakeet ships no SHA256SUMS; verification is structural only.
        for f in &mut files {
            f.verified = Some(f.bytes > 0);
        }
    }
    Some(LocalModelDescriptor {
        id: format!("stt-{directory}"),
        name: directory,
        engine: LocalEngineKind::ParakeetOnnx,
        roles: vec!["stt".into()],
        folder: Some(folder.to_string_lossy().into_owned()),
        files,
        capabilities: vec!["speech-to-text".into(), "english".into()],
        context_length: None,
        sample_rate: Some(16_000),
        license: Some("CC-BY-4.0".into()),
        attribution: Some("NVIDIA Parakeet TDT / moondream Parakeet Ultra ONNX".into()),
        status: if ready {
            "ready".into()
        } else {
            "invalid".into()
        },
        detail: (!detail.is_empty()).then(|| detail.join("; ")),
    })
}

fn chatterbox_descriptor(folder: &Path, verify: bool) -> Option<LocalModelDescriptor> {
    // Skip the `onnx/` graph subfolder itself; the selectable model folder is its parent.
    if folder.file_name().is_some_and(|n| n == "onnx") {
        return None;
    }
    let onnx = folder.join("onnx");
    let base = if onnx.is_dir() {
        onnx
    } else {
        folder.to_path_buf()
    };
    let required = [
        "speech_encoder.onnx",
        "embed_tokens.onnx",
        "language_model.onnx",
        "conditional_decoder.onnx",
        "conditional_decoder.onnx_data",
    ];
    let has_tokenizer = folder.join("tokenizer.json").is_file();
    let looks = required.iter().any(|f| base.join(f).is_file())
        || folder.join("manifest.json").is_file()
        || folder.join("tokenizer.json").is_file();
    if !looks {
        return None;
    }
    let directory = folder.file_name()?.to_string_lossy().to_string();
    let mut files = Vec::new();
    let mut missing = Vec::new();
    for name in required {
        let p = base.join(name);
        if p.is_file() {
            if let Some(info) = file_info(&p, name, None) {
                files.push(info);
            }
        } else {
            missing.push(format!("missing onnx/{name}"));
        }
    }
    if has_tokenizer {
        if let Some(info) = file_info(&folder.join("tokenizer.json"), "tokenizer.json", None) {
            files.push(info);
        }
    } else {
        missing.push("missing tokenizer.json".into());
    }
    if verify {
        let sums = sha_sums(folder);
        if sums.is_empty() {
            for f in &mut files {
                f.verified = Some(f.bytes > 0);
            }
        } else {
            for f in &mut files {
                // SHA256SUMS paths may be relative to the model folder or its onnx/ subfolder.
                let expected = sums
                    .get(&f.name)
                    .or_else(|| sums.get(&format!("onnx/{}", f.name)));
                match expected {
                    Some(exp) => {
                        let target = if base.join(&f.name).is_file() {
                            base.join(&f.name)
                        } else {
                            folder.join(&f.name)
                        };
                        f.sha256 = sha256_cached(&target);
                        f.verified = Some(
                            f.sha256
                                .as_deref()
                                .is_some_and(|h| h.eq_ignore_ascii_case(exp)),
                        );
                    }
                    None => f.verified = None,
                }
            }
        }
    }
    let ready = missing.is_empty();
    Some(LocalModelDescriptor {
        id: format!("tts-{directory}"),
        name: directory,
        engine: LocalEngineKind::ChatterboxOnnx,
        roles: vec!["tts".into()],
        folder: Some(folder.to_string_lossy().into_owned()),
        files,
        capabilities: vec![
            "text-to-speech".into(),
            "english".into(),
            "default-voice".into(),
        ],
        context_length: None,
        sample_rate: Some(24_000),
        license: Some("MIT".into()),
        attribution: Some("ResembleAI Chatterbox Nano v2 ONNX (KitsuMate export)".into()),
        status: if ready {
            "ready".into()
        } else {
            "invalid".into()
        },
        detail: (!missing.is_empty()).then(|| missing.join("; ")),
    })
}

fn custom_descriptor(folder: &Path) -> Option<LocalModelDescriptor> {
    let text = std::fs::read_to_string(folder.join("slate-model.json")).ok()?;
    let v: Value = serde_json::from_str(&text).ok()?;
    let engine = match v.get("engine")?.as_str()? {
        "parakeetOnnx" | "parakeet_onnx" | "parakeet" => LocalEngineKind::ParakeetOnnx,
        "chatterboxOnnx" | "chatterbox_onnx" | "chatterbox" => LocalEngineKind::ChatterboxOnnx,
        "openAiLocal" | "openai_local" | "openai-local" => LocalEngineKind::OpenAiLocal,
        "ollama" => LocalEngineKind::Ollama,
        _ => return None,
    };
    let roles: Vec<String> = v
        .get("roles")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    let id = v
        .get("id")
        .and_then(Value::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| {
            folder
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default()
        });
    let name = v
        .get("name")
        .and_then(Value::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| id.clone());
    Some(LocalModelDescriptor {
        id,
        name,
        engine,
        roles,
        folder: Some(folder.to_string_lossy().into_owned()),
        files: Vec::new(),
        capabilities: v
            .get("capabilities")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default(),
        context_length: v
            .get("contextLength")
            .and_then(Value::as_u64)
            .map(|n| n as u32),
        sample_rate: v
            .get("sampleRate")
            .and_then(Value::as_u64)
            .map(|n| n as u32),
        license: v.get("license").and_then(Value::as_str).map(str::to_string),
        attribution: v
            .get("attribution")
            .and_then(Value::as_str)
            .map(str::to_string),
        status: v
            .get("status")
            .and_then(Value::as_str)
            .unwrap_or("ready")
            .to_string(),
        detail: v.get("detail").and_then(Value::as_str).map(str::to_string),
    })
}

fn scan_dir(root: &Path, depth: usize) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(root) else {
        return out;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            out.push(p.clone());
            if depth > 0 {
                out.extend(scan_dir(&p, depth - 1));
            }
        }
    }
    out
}

/// Scan modelRoot read-only. Returns catalog descriptors for Parakeet/Chatterbox/custom folders.
pub fn scan_model_root(
    configured_root: &str,
    verify: bool,
) -> (String, bool, Vec<LocalModelDescriptor>, Vec<String>) {
    let Some(root) = resolve_model_root(configured_root) else {
        return (
            configured_root.trim().to_string(),
            false,
            Vec::new(),
            vec![
                "No model folder configured. Set Settings → Models → Model folder (modelRoot)."
                    .into(),
            ],
        );
    };
    let root_str = root.to_string_lossy().into_owned();
    if !root.is_dir() {
        return (
            root_str.clone(),
            false,
            Vec::new(),
            vec![format!("Model folder does not exist: {root_str}")],
        );
    }
    let mut models = Vec::new();
    let mut errors = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();
    let mut push = |d: LocalModelDescriptor, seen: &mut std::collections::HashSet<String>| {
        if seen.insert(d.id.clone()) {
            models.push(d);
        }
    };
    // Known role folders + root-level custom descriptor folders.
    for sub in ["stt", "tts", "llm", "router", "tool", "vision"] {
        let dir = root.join(sub);
        if !dir.is_dir() {
            continue;
        }
        let candidates = std::iter::once(dir.clone()).chain(scan_dir(&dir, 1));
        for folder in candidates {
            if let Some(d) = custom_descriptor(&folder) {
                push(d, &mut seen_ids);
                continue;
            }
            if sub == "stt" {
                if let Some(d) = parakeet_descriptor(&folder, verify) {
                    push(d, &mut seen_ids);
                }
            } else if sub == "tts"
                && let Some(d) = chatterbox_descriptor(&folder, verify)
            {
                push(d, &mut seen_ids);
            }
        }
    }
    for folder in scan_dir(&root, 1) {
        if let Some(d) = custom_descriptor(&folder) {
            push(d, &mut seen_ids);
        }
    }
    if verify && root.join("MANIFEST.json").is_file() {
        match std::fs::read_to_string(root.join("MANIFEST.json"))
            .map_err(|e| format!("could not read MANIFEST.json: {e}"))
            .and_then(|text| {
                crate::services::model_manifest::parse_manifest(&text)
                    .map_err(|e| e.message().to_string())
            }) {
            Ok(entries) => {
                let expected: BTreeMap<String, String> = entries.into_iter().collect();
                for model in &mut models {
                    let Some(folder) = &model.folder else {
                        continue;
                    };
                    let Ok(rel_folder) = Path::new(folder).strip_prefix(&root) else {
                        continue;
                    };
                    let rel_folder = rel_folder.to_string_lossy().replace('\\', "/");
                    for file in &mut model.files {
                        let candidates = [
                            format!("{rel_folder}/{}", file.name),
                            format!("{rel_folder}/onnx/{}", file.name),
                        ];
                        if let Some(exp) = candidates.iter().find_map(|c| expected.get(c)) {
                            let path = if Path::new(folder).join("onnx").join(&file.name).is_file()
                            {
                                Path::new(folder).join("onnx").join(&file.name)
                            } else {
                                Path::new(folder).join(&file.name)
                            };
                            file.sha256 = sha256_cached(&path);
                            file.verified = Some(
                                file.sha256
                                    .as_deref()
                                    .is_some_and(|h| h.eq_ignore_ascii_case(exp)),
                            );
                        }
                    }
                }
            }
            Err(e) => errors.push(format!("MANIFEST.json: {e}")),
        }
    }
    if models.iter().all(|m| m.engine == LocalEngineKind::Ollama) {
        errors.push(format!(
            "No Parakeet Ultra ONNX (stt) or Chatterbox ONNX (tts) descriptor found under {root_str}"
        ));
    }
    (root_str, true, models, errors)
}

fn ollama_descriptors(models: &[ModelSummary]) -> Vec<LocalModelDescriptor> {
    models
        .iter()
        .map(|m| {
            let lower = m.name.to_ascii_lowercase();
            let mut roles = vec!["chat".to_string(), "tool".to_string()];
            if lower.contains("router") {
                roles = vec!["router".to_string(), "tool".to_string()];
            } else if lower.contains("vision") || lower.contains("vl") {
                roles.push("vision".to_string());
            }
            LocalModelDescriptor {
                id: format!("ollama:{}", m.name),
                name: m.name.clone(),
                engine: LocalEngineKind::Ollama,
                roles,
                folder: None,
                files: vec![LocalModelFileInfo {
                    name: m.name.clone(),
                    bytes: m.size_bytes,
                    sha256: None,
                    verified: None,
                }],
                capabilities: Vec::new(),
                context_length: None,
                sample_rate: None,
                license: None,
                attribution: Some("Ollama local store".into()),
                status: "ready".into(),
                detail: None,
            }
        })
        .collect()
}

/// Local OpenAI-compatible servers declared in `<modelRoot>/local-servers.json`:
/// `[{ "id": "lmstudio", "name": "LM Studio", "baseUrl": "http://127.0.0.1:1234/v1",
///    "roles": ["chat", "tool"], "capabilities": ["completion"] }]`.
/// Only loopback URLs are probed; `/models` discovery is read-only with a short timeout and a
/// configured `models` list is used as a fallback (marked unavailable) when the server is down.
async fn local_openai_descriptors(root: &Path) -> (Vec<LocalModelDescriptor>, Vec<String>) {
    let mut models = Vec::new();
    let mut errors = Vec::new();
    let config_path = root.join("local-servers.json");
    let Ok(text) = std::fs::read_to_string(&config_path) else {
        return (models, errors);
    };
    let parsed: Value = match serde_json::from_str(text.trim_start_matches('\u{feff}')) {
        Ok(v) => v,
        Err(e) => {
            errors.push(format!("local-servers.json is invalid JSON: {e}"));
            return (models, errors);
        }
    };
    let entries = parsed
        .as_array()
        .cloned()
        .or_else(|| parsed.get("servers").and_then(Value::as_array).cloned())
        .unwrap_or_default();
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(2))
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            errors.push(format!("could not create local HTTP client: {e}"));
            return (models, errors);
        }
    };
    for (idx, entry) in entries.iter().enumerate() {
        let Some(base_url) = entry.get("baseUrl").and_then(Value::as_str).map(str::trim) else {
            errors.push(format!(
                "local-servers.json entry #{idx} is missing baseUrl"
            ));
            continue;
        };
        let parsed_url = match url::Url::parse(base_url) {
            Ok(u) => u,
            Err(e) => {
                errors.push(format!(
                    "local-servers.json entry #{idx} has an invalid baseUrl: {e}"
                ));
                continue;
            }
        };
        if !matches!(parsed_url.scheme(), "http" | "https") {
            errors.push(format!(
                "local-servers.json entry `{base_url}` must use http:// or https:// on loopback"
            ));
            continue;
        }
        if !is_loopback(&parsed_url) {
            errors.push(format!(
                "local-servers.json entry `{base_url}` is not a loopback address; local adapters only accept 127.0.0.1/localhost/::1"
            ));
            continue;
        }
        let server_id = entry
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| format!("local-{idx}"));
        let server_name = entry
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| server_id.clone());
        let roles: Vec<String> = entry
            .get("roles")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect()
            })
            .filter(|r: &Vec<String>| !r.is_empty())
            .unwrap_or_else(|| vec!["chat".into(), "tool".into()]);
        let capabilities: Vec<String> = entry
            .get("capabilities")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect()
            })
            .filter(|c: &Vec<String>| !c.is_empty())
            .unwrap_or_else(|| vec!["completion".into()]);
        let configured: Vec<String> = entry
            .get("models")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
        let url = format!("{}/models", base_url.trim_end_matches('/'));
        let mut discovered: Vec<String> = Vec::new();
        let mut reachable = false;
        let mut detail: Option<String> = None;
        match client.get(&url).send().await {
            Ok(resp) if resp.status().is_success() => match resp.json::<Value>().await {
                Ok(v) => {
                    reachable = true;
                    if let Some(data) = v.get("data").and_then(Value::as_array) {
                        for item in data {
                            if let Some(id) = item.get("id").and_then(Value::as_str) {
                                discovered.push(id.to_string());
                            }
                        }
                    } else if let Some(data) = v.get("models").and_then(Value::as_array) {
                        for item in data {
                            if let Some(id) = item
                                .get("id")
                                .or_else(|| item.get("name"))
                                .and_then(Value::as_str)
                            {
                                discovered.push(id.to_string());
                            } else if let Some(id) = item.as_str() {
                                discovered.push(id.to_string());
                            }
                        }
                    }
                }
                Err(e) => detail = Some(format!("{url} returned invalid JSON: {e}")),
            },
            Ok(resp) => detail = Some(format!("{url} returned HTTP {}", resp.status())),
            Err(e) => detail = Some(format!("{url} is unreachable: {e}")),
        }
        let mut ids = discovered.clone();
        for id in configured {
            if !ids.iter().any(|x| x == &id) {
                ids.push(id);
            }
        }
        if ids.is_empty() {
            errors.push(format!(
                "local OpenAI-compatible server `{server_name}` ({base_url}) exposed no models{}",
                detail
                    .as_deref()
                    .map(|d| format!(": {d}"))
                    .unwrap_or_default()
            ));
            continue;
        }
        for model_id in ids {
            let live = reachable && discovered.iter().any(|x| x == &model_id);
            models.push(LocalModelDescriptor {
                id: format!("openai-local:{server_id}:{model_id}"),
                name: model_id.clone(),
                engine: LocalEngineKind::OpenAiLocal,
                roles: roles.clone(),
                folder: Some(base_url.to_string()),
                files: Vec::new(),
                capabilities: capabilities.clone(),
                context_length: None,
                sample_rate: None,
                license: None,
                attribution: Some(server_name.clone()),
                status: if live { "ready" } else { "unavailable" }.into(),
                detail: if live {
                    None
                } else {
                    detail.clone().or_else(|| {
                        Some("listed in local-servers.json; not returned by /models".into())
                    })
                },
            });
        }
    }
    (models, errors)
}

pub async fn build_catalog(state: &AppState, model_root: &str, verify: bool) -> ModelCatalog {
    let configured = model_root.to_string();
    let (root, exists, mut models, mut errors) =
        tokio::task::spawn_blocking(move || scan_model_root(&configured, verify))
            .await
            .unwrap_or_else(|e| {
                (
                    model_root.to_string(),
                    false,
                    Vec::new(),
                    vec![format!("catalog scan failed: {e}")],
                )
            });
    if exists && !root.trim().is_empty() {
        let scan_root = PathBuf::from(&root);
        let (local_models, local_errors) = local_openai_descriptors(&scan_root).await;
        models.extend(local_models);
        errors.extend(local_errors);
    }
    match state.ollama.list_models().await {
        Ok(list) => models.extend(ollama_descriptors(&list)),
        Err(e) => errors.push(format!("Ollama catalog unavailable: {}", e.message())),
    }
    ModelCatalog {
        model_root: root,
        root_exists: exists,
        models,
        errors,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scan_discovers_parakeet_chatterbox_and_custom_descriptors() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let stt = root.join("stt").join("parakeet-ultra");
        std::fs::create_dir_all(&stt).unwrap();
        for name in [
            "encoder-model.fp16.onnx",
            "decoder_joint-model.onnx",
            "vocab.txt",
            "config.json",
        ] {
            std::fs::write(stt.join(name), b"fixture").unwrap();
        }
        let tts = root.join("tts").join("chatterbox-nano-v2");
        std::fs::create_dir_all(tts.join("onnx")).unwrap();
        for name in [
            "speech_encoder.onnx",
            "embed_tokens.onnx",
            "language_model.onnx",
            "conditional_decoder.onnx",
            "conditional_decoder.onnx_data",
        ] {
            std::fs::write(tts.join("onnx").join(name), b"fixture").unwrap();
        }
        std::fs::write(tts.join("tokenizer.json"), b"{}").unwrap();
        let custom = root.join("llm").join("my-custom-model");
        std::fs::create_dir_all(&custom).unwrap();
        std::fs::write(
            custom.join("slate-model.json"),
            r#"{"id":"custom-llm","engine":"ollama","roles":["chat"],"capabilities":["completion"]}"#,
        )
        .unwrap();

        let (resolved, exists, models, errors) = scan_model_root(&root.to_string_lossy(), false);
        assert!(exists);
        assert!(errors.is_empty(), "{errors:?}");
        assert_eq!(resolved, root.to_string_lossy());
        let ids: Vec<&str> = models.iter().map(|m| m.id.as_str()).collect();
        assert!(ids.contains(&"stt-parakeet-ultra"), "{ids:?}");
        assert!(ids.contains(&"tts-chatterbox-nano-v2"), "{ids:?}");
        assert!(ids.contains(&"custom-llm"), "{ids:?}");
        assert!(
            models.iter().all(|m| m.status == "ready"),
            "{:?}",
            models
                .iter()
                .map(|m| (m.id.clone(), m.status.clone(), m.detail.clone()))
                .collect::<Vec<_>>()
        );
        let stt_desc = models
            .iter()
            .find(|m| m.id == "stt-parakeet-ultra")
            .unwrap();
        assert!(
            !stt_desc
                .detail
                .as_deref()
                .unwrap_or("")
                .contains("hardlink")
        );
    }

    #[tokio::test]
    async fn local_openai_adapter_rejects_non_loopback_and_surfaces_errors() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("local-servers.json"),
            r#"[{"id":"remote","baseUrl":"http://example.com/v1"}]"#,
        )
        .unwrap();
        let (models, errors) = local_openai_descriptors(dir.path()).await;
        assert!(models.is_empty());
        assert!(errors.iter().any(|e| e.contains("loopback")), "{errors:?}");
    }
}
