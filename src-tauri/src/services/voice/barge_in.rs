//! Hands-free barge-in detection for the voice session actor.
//!
//! The detector watches 16 kHz capture frames while Slate is generating/speaking. It combines:
//! - an adaptive threshold from a rolling low percentile of recent frame energy (so steady room
//!   noise / speaker echo raises the floor instead of repeatedly triggering),
//! - a sustained attack (several consecutive above-threshold frames, rejecting clicks/keyboard
//!   taps),
//! - for audible-playback windows, a half-duplex **echo probe**: playback is paused briefly and
//!   detection only commits if the microphone still contains sustained speech after the echo tail
//!   has decayed. A false alarm resumes playback and raises an echo guard so Slate's own voice does
//!   not keep pausing/interrupting.
//!
//! It is deliberately a pure state machine (no audio devices/timers) so echo/noise behavior and
//! probe timing are unit-testable.

use std::collections::VecDeque;

/// 30 ms at 16 kHz (matches the capture frame size).
pub const DETECTOR_FRAMES_PER_SECOND: u32 = 33;
const WARMUP_FRAMES: u32 = 15; // ~450 ms: calibrate the room floor before arming.
const NOISE_WINDOW_FRAMES: usize = 120; // ~3.6 s rolling floor.
const RECENT_FRAMES: usize = 8;
const PRE_ROLL_FRAMES: usize = 2; // ~60 ms before the attack.
const ATTACK_FRAMES: u32 = 3; // ~90 ms sustained above threshold.
const PROBE_TAIL_FRAMES: u32 = 2; // ~60 ms after pausing playback for echo tail decay.
const PROBE_VERIFY_FRAMES: u32 = 5; // ~150 ms verification window after the tail.
const PROBE_REQUIRED_VOICED: u32 = 3; // ~90 ms sustained speech inside the verify window.
const ECHO_COOLDOWN_FRAMES: u32 = 12; // ~360 ms after a false alarm before probing again.
const REARM_QUIET_FRAMES: u32 = 8; // ~240 ms below threshold before another barge-in.

#[derive(Debug, Clone, PartialEq)]
pub enum BargeEvent {
    None,
    /// Playback is audible: pause it and verify whether the sound persists without Slate's voice.
    ProbeStart {
        audio: Vec<Vec<f32>>,
    },
    /// Probe still running; keep collecting frames.
    ProbeContinue,
    /// Persistent speech confirmed during the paused probe: commit barge-in.
    ProbeConfirmed,
    /// The sound disappeared with playback paused: it was Slate's echo. Resume playback.
    ProbeFalseAlarm,
    /// Barge-in confirmed immediately (no audible playback to probe, e.g. LLM/TTS generation).
    Confirmed {
        audio: Vec<Vec<f32>>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Phase {
    Idle,
    Probe,
}

pub struct BargeInDetector {
    base_threshold: f32,
    noise_ring: VecDeque<f32>,
    recent: VecDeque<Vec<f32>>,
    candidate: Vec<Vec<f32>>,
    attack_frames: u32,
    warmup_frames: u32,
    phase: Phase,
    probe_frames_paused: u32,
    probe_voiced_after_tail: u32,
    probe_consecutive_voiced: u32,
    probe_peak_rms: f32,
    armed: bool,
    quiet_frames: u32,
    cooldown_frames: u32,
    echo_guard: f32,
}

impl BargeInDetector {
    pub fn new(base_threshold: f32) -> Self {
        Self {
            base_threshold: base_threshold.clamp(0.002, 0.2),
            noise_ring: VecDeque::with_capacity(NOISE_WINDOW_FRAMES),
            recent: VecDeque::with_capacity(RECENT_FRAMES),
            candidate: Vec::new(),
            attack_frames: 0,
            warmup_frames: WARMUP_FRAMES,
            phase: Phase::Idle,
            probe_frames_paused: 0,
            probe_voiced_after_tail: 0,
            probe_consecutive_voiced: 0,
            probe_peak_rms: 0.0,
            armed: true,
            quiet_frames: 0,
            cooldown_frames: 0,
            echo_guard: 0.0,
        }
    }

    pub fn is_probing(&self) -> bool {
        self.phase == Phase::Probe
    }

    /// Full reset (mode change / cancel): forget partial candidates and any probe, keep the
    /// learned room/echo floor.
    pub fn reset(&mut self) {
        self.phase = Phase::Idle;
        self.candidate.clear();
        self.recent.clear();
        self.attack_frames = 0;
        self.probe_frames_paused = 0;
        self.probe_voiced_after_tail = 0;
        self.probe_consecutive_voiced = 0;
        self.probe_peak_rms = 0.0;
        self.cooldown_frames = 0;
        self.armed = true;
        self.quiet_frames = 0;
    }

    fn noise_floor(&self) -> f32 {
        if self.noise_ring.is_empty() {
            return 0.0;
        }
        let mut values: Vec<f32> = self.noise_ring.iter().copied().collect();
        values.sort_by(|a, b| a.total_cmp(b));
        let idx = ((values.len() - 1) as f32 * 0.15).round() as usize;
        values[idx.min(values.len() - 1)]
    }

    fn threshold(&self) -> f32 {
        let base = self.base_threshold.max(0.004);
        let floor = self.noise_floor();
        base.max(floor * 2.5).max(self.echo_guard * 2.0)
    }

    fn observe_level(&mut self, rms: f32) {
        if self.noise_ring.len() == NOISE_WINDOW_FRAMES {
            self.noise_ring.pop_front();
        }
        self.noise_ring.push_back(rms);
    }

    fn remember_recent(&mut self, frame: &[f32]) {
        if self.recent.len() == RECENT_FRAMES {
            self.recent.pop_front();
        }
        self.recent.push_back(frame.to_vec());
    }

    /// Feed one captured 16 kHz frame. `echo_risk` is true only while Slate's playback is actually
    /// audible through the output device (queue non-empty and output device available).
    pub fn on_frame(&mut self, samples: &[f32], echo_risk: bool) -> BargeEvent {
        let rms = crate::services::voice::stt::rms(samples);
        if self.phase == Phase::Probe {
            self.probe_frames_paused = self.probe_frames_paused.saturating_add(1);
            let threshold = self.threshold();
            if self.probe_frames_paused > PROBE_TAIL_FRAMES {
                self.probe_peak_rms = self.probe_peak_rms.max(rms);
                if rms >= threshold {
                    self.probe_voiced_after_tail = self.probe_voiced_after_tail.saturating_add(1);
                    self.probe_consecutive_voiced = self.probe_consecutive_voiced.saturating_add(1);
                } else {
                    self.probe_consecutive_voiced = 0;
                }
                if self.probe_consecutive_voiced >= PROBE_REQUIRED_VOICED {
                    self.phase = Phase::Idle;
                    self.armed = false;
                    self.quiet_frames = 0;
                    self.candidate.clear();
                    self.recent.clear();
                    self.attack_frames = 0;
                    self.cooldown_frames = 0;
                    return BargeEvent::ProbeConfirmed;
                }
                let verified = self.probe_frames_paused.saturating_sub(PROBE_TAIL_FRAMES);
                if verified >= PROBE_VERIFY_FRAMES {
                    // The sound stopped (or was only brief) once playback paused: echo/transient.
                    self.phase = Phase::Idle;
                    self.echo_guard = self.echo_guard.max(self.probe_peak_rms);
                    self.cooldown_frames = ECHO_COOLDOWN_FRAMES;
                    self.attack_frames = 0;
                    self.candidate.clear();
                    return BargeEvent::ProbeFalseAlarm;
                }
            }
            return BargeEvent::ProbeContinue;
        }

        self.observe_level(rms);
        if self.warmup_frames > 0 {
            self.warmup_frames -= 1;
            self.remember_recent(samples);
            return BargeEvent::None;
        }
        if !echo_risk {
            // Playback is not audible: drop any echo guard quickly so the user can interrupt a
            // generation window even right after Slate stopped speaking.
            self.echo_guard *= 0.85;
        }
        if self.cooldown_frames > 0 {
            self.cooldown_frames -= 1;
            self.remember_recent(samples);
            return BargeEvent::None;
        }
        let threshold = self.threshold();
        if !self.armed {
            if rms < threshold * 0.8 {
                self.quiet_frames = self.quiet_frames.saturating_add(1);
                if self.quiet_frames >= REARM_QUIET_FRAMES {
                    self.armed = true;
                    self.quiet_frames = 0;
                }
            } else {
                self.quiet_frames = 0;
            }
            self.remember_recent(samples);
            return BargeEvent::None;
        }
        if rms >= threshold {
            if self.candidate.is_empty() {
                let skip = self.recent.len().saturating_sub(PRE_ROLL_FRAMES);
                for old in self.recent.iter().skip(skip) {
                    self.candidate.push(old.clone());
                }
            }
            self.candidate.push(samples.to_vec());
            self.attack_frames = self.attack_frames.saturating_add(1);
            self.remember_recent(samples);
            if self.attack_frames >= ATTACK_FRAMES {
                let audio = std::mem::take(&mut self.candidate);
                self.attack_frames = 0;
                self.armed = false;
                self.quiet_frames = 0;
                if echo_risk {
                    self.phase = Phase::Probe;
                    self.probe_frames_paused = 0;
                    self.probe_voiced_after_tail = 0;
                    self.probe_consecutive_voiced = 0;
                    self.probe_peak_rms = 0.0;
                    return BargeEvent::ProbeStart { audio };
                }
                return BargeEvent::Confirmed { audio };
            }
        } else {
            self.attack_frames = 0;
            self.candidate.clear();
            self.remember_recent(samples);
        }
        BargeEvent::None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::voice::stt::SAMPLE_RATE_16K;
    use std::f32::consts::PI;

    fn tone(freq: f32, amp: f32, frame: usize) -> Vec<f32> {
        let n = 480usize;
        (0..n)
            .map(|i| {
                let t = (frame * n + i) as f32 / SAMPLE_RATE_16K as f32;
                (2.0 * PI * freq * t).sin() * amp
            })
            .collect()
    }

    fn quiet(frames: usize, det: &mut BargeInDetector) {
        for i in 0..frames {
            let ev = det.on_frame(&tone(200.0, 0.001, i), false);
            assert_eq!(ev, BargeEvent::None);
        }
    }

    #[test]
    fn sustained_speech_without_playback_confirms_and_keeps_pre_roll() {
        let mut det = BargeInDetector::new(0.02);
        quiet(20, &mut det);
        let mut confirmed = None;
        for i in 0..4 {
            let ev = det.on_frame(&tone(300.0, 0.12, i), false);
            if let BargeEvent::Confirmed { audio } = ev {
                confirmed = Some(audio);
                break;
            }
        }
        let audio = confirmed.expect("speech onset must confirm");
        assert!(audio.len() >= 3, "pre-roll + attack frames captured");
        assert!(!det.is_probing());
    }

    #[test]
    fn short_transient_and_steady_noise_do_not_trigger() {
        let mut det = BargeInDetector::new(0.02);
        quiet(20, &mut det);
        // Two-frame click below attack duration.
        let _ = det.on_frame(&tone(300.0, 0.2, 0), false);
        let _ = det.on_frame(&tone(300.0, 0.2, 1), false);
        assert_eq!(
            det.on_frame(&tone(200.0, 0.001, 2), false),
            BargeEvent::None
        );
        // Steady loud room noise from the start: warmup calibrates the floor and it never fires.
        let mut noisy = BargeInDetector::new(0.02);
        for i in 0..180 {
            assert_eq!(
                noisy.on_frame(&tone(120.0, 0.06, i), false),
                BargeEvent::None,
                "steady noise must not trigger at frame {i}"
            );
        }
    }

    #[test]
    fn echo_probe_rejects_slate_voice_and_confirms_real_speech() {
        let mut det = BargeInDetector::new(0.02);
        quiet(20, &mut det);
        // Playback audible: loud mic signal starts a probe, not an immediate interruption.
        let mut probe_started = false;
        for i in 0..3 {
            match det.on_frame(&tone(300.0, 0.15, i), true) {
                BargeEvent::ProbeStart { .. } => probe_started = true,
                BargeEvent::None => {}
                other => panic!("unexpected {other:?}"),
            }
        }
        assert!(probe_started, "echo-risk onset must probe first");
        // Echo disappears once playback is paused -> false alarm, no barge-in.
        let mut false_alarm = false;
        let mut confirmed = false;
        for i in 0..8 {
            let amp = if i < 2 { 0.12 } else { 0.002 };
            match det.on_frame(&tone(300.0, amp, 10 + i), true) {
                BargeEvent::ProbeFalseAlarm => false_alarm = true,
                BargeEvent::ProbeConfirmed => confirmed = true,
                BargeEvent::ProbeContinue | BargeEvent::None => {}
                other => panic!("unexpected {other:?}"),
            }
        }
        assert!(false_alarm && !confirmed, "echo tail must not confirm");
        // Immediate retry at the same echo level stays suppressed by the echo guard/cooldown.
        for i in 0..20 {
            assert_eq!(
                det.on_frame(&tone(300.0, 0.15, 30 + i), true),
                BargeEvent::None
            );
        }
        // Real user speech during playback: persists after the pause -> confirmed.
        let mut det2 = BargeInDetector::new(0.02);
        quiet(20, &mut det2);
        let mut started = false;
        for i in 0..3 {
            if let BargeEvent::ProbeStart { .. } = det2.on_frame(&tone(300.0, 0.2, i), true) {
                started = true;
            }
        }
        assert!(started);
        let mut confirmed2 = false;
        for i in 0..8 {
            match det2.on_frame(&tone(300.0, 0.2, 10 + i), true) {
                BargeEvent::ProbeConfirmed => {
                    confirmed2 = true;
                    break;
                }
                BargeEvent::ProbeContinue => {}
                other => panic!("unexpected {other:?}"),
            }
        }
        assert!(confirmed2, "persistent speech during probe must interrupt");
    }
}
