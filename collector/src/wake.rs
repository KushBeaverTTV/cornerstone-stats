//! Keeping graphics cards asleep.
//!
//! amdgpu, i915 and xe restart a card's runtime-suspend timer whenever a sysfs
//! read reaches the hardware (load, residency, temperature, clock, power).
//! Read every second, an idle card that could suspend never would, and a
//! laptop's GPU would burn watts all day. So a card that could suspend is read
//! in short bursts: a burst opens a window of half a second, then the card is
//! left alone for its autosuspend delay plus a margin, and callers repeat what
//! they read last. On amdgpu a card that drives a lit display cannot suspend
//! anyway and is read freely; on Intel's i915 and xe, hardware sysfs reads wake
//! a suspended card, so a suspended card is never touched. A negative
//! autosuspend_delay_ms means the kernel never suspends the device.

use crate::sys;
use std::collections::HashMap;
use std::path::Path;
use std::time::{Duration, Instant};

const BURST: Duration = Duration::from_millis(500);
const MARGIN: Duration = Duration::from_secs(1);
const RECHECK: Duration = Duration::from_secs(5);

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Power {
    /// Never suspends (or drives a display): read at will.
    Free,
    /// Awake but would suspend after this long untouched.
    Idleable(Duration),
    /// Suspended: reading would wake it.
    Asleep,
}

struct Card {
    power: Power,
    checked: Instant,
    burst: Option<Instant>,
}

#[derive(Default)]
pub struct Gate {
    cards: HashMap<String, Card>,
}

/// Whether a DRM card on this PCI device has a connector that is lit.
fn drives_display(device: &str) -> bool {
    for name in sys::list_dir(format!("{device}/drm")) {
        if !name.starts_with("card") {
            continue;
        }
        for entry in sys::list_dir(format!("{device}/drm/{name}")) {
            if entry.starts_with(&format!("{name}-"))
                && sys::read_text(format!("{device}/drm/{name}/{entry}/enabled")).as_deref() == Some("enabled")
            {
                return true;
            }
        }
    }
    false
}

fn driver_name(device: &str) -> Option<String> {
    sys::link_name(format!("{device}/driver"))
}

/// Whether the device is an Intel GPU (`i915` or `xe`), whose sysfs reads wake
/// a suspended card instead of failing harmlessly.
pub fn is_intel(device: &str) -> bool {
    matches!(driver_name(device).as_deref(), Some("i915") | Some("xe"))
}

pub fn power_of(device: &str) -> Power {
    if sys::read_text(format!("{device}/power/control")).as_deref() != Some("auto") {
        return Power::Free;
    }
    match sys::read_text(format!("{device}/power/runtime_status")).as_deref() {
        Some("suspended") | Some("suspending") => Power::Asleep,
        Some("active") | Some("resuming") => {
            // An Intel card sharing a display still suspends its render
            // blocks, and its reads wake it; only amdgpu's display-driving
            // card is known to be unable to suspend.
            if !is_intel(device) && drives_display(device) {
                return Power::Free;
            }
            match sys::read_text(format!("{device}/power/autosuspend_delay_ms")).and_then(|t| t.trim().parse::<i64>().ok()) {
                // A negative delay means the kernel never autosuspends it.
                Some(ms) if ms < 0 => Power::Free,
                Some(ms) => Power::Idleable(Duration::from_millis(ms as u64)),
                None => Power::Idleable(Duration::from_millis(5000)),
            }
        }
        _ => Power::Free,
    }
}

/// Decide a read at `now` for a card whose last burst opened at `burst`:
/// (may read, opens a new burst).
pub fn decide(burst: Option<Instant>, delay: Duration, now: Instant) -> (bool, bool) {
    match burst.map(|at| now.saturating_duration_since(at)) {
        Some(age) if age < BURST => (true, false),
        Some(age) if age < delay + MARGIN => (false, false),
        _ => (true, true),
    }
}

impl Gate {
    fn card(&mut self, device: &str, now: Instant) -> &mut Card {
        let card = self.cards.entry(device.to_string()).or_insert_with(|| Card {
            power: power_of(device),
            checked: now,
            burst: None,
        });
        // An Intel card's runtime state is read fresh every tick, so the
        // suspend check and the read window agree even if it changes mid-tick.
        if is_intel(device) || now.saturating_duration_since(card.checked) >= RECHECK {
            card.power = power_of(device);
            card.checked = now;
            if card.power == Power::Asleep {
                // A card that suspended forgets its old window, so waking up
                // opens a fresh one instead of waiting out the cooldown.
                card.burst = None;
            }
        }
        card
    }

    pub fn asleep(&mut self, device: &str) -> bool {
        self.asleep_at(device, Instant::now())
    }

    pub fn asleep_at(&mut self, device: &str, now: Instant) -> bool {
        self.card(device, now).power == Power::Asleep
    }

    /// Whether the hardware of `device` (a canonical PCI path) may be read now.
    pub fn may_read(&mut self, device: &str) -> bool {
        self.may_read_at(device, Instant::now())
    }

    pub fn may_read_at(&mut self, device: &str, now: Instant) -> bool {
        let card = self.card(device, now);
        match card.power {
            Power::Free => true,
            Power::Asleep => false,
            Power::Idleable(delay) => {
                let (ok, opens) = decide(card.burst, delay, now);
                if opens {
                    card.burst = Some(now);
                }
                ok
            }
        }
    }
}

/// The canonical PCI device behind a sysfs path, when it is a graphics card
/// (it has a drm folder).
pub fn gpu_device_of(path: &Path) -> Option<String> {
    let dev = sys::canonical(path)?;
    let dev = dev.to_string_lossy().into_owned();
    sys::exists(format!("{dev}/drm")).then_some(dev)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake_driver_card(driver: &str, name: &str, control: &str, status: &str) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!("csc-pm-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let device = root.join("0000:3b:00.0");
        std::fs::create_dir_all(device.join("power")).unwrap();
        std::fs::create_dir_all(root.join(driver)).unwrap();
        std::os::unix::fs::symlink(root.join(driver), device.join("driver")).unwrap();
        std::fs::write(device.join("power/control"), format!("{control}\n")).unwrap();
        std::fs::write(device.join("power/runtime_status"), format!("{status}\n")).unwrap();
        std::fs::write(device.join("power/autosuspend_delay_ms"), "5000\n").unwrap();
        device
    }

    #[test]
    fn a_negative_autosuspend_delay_is_always_on() {
        for driver in ["amdgpu", "i915", "xe"] {
            let device = fake_driver_card(driver, &format!("neg-{driver}"), "auto", "active");
            let dev = device.to_string_lossy();
            assert_eq!(power_of(&dev), Power::Idleable(Duration::from_secs(5)));
            std::fs::write(device.join("power/autosuspend_delay_ms"), "-1\n").unwrap();
            assert_eq!(power_of(&dev), Power::Free);
            let _ = std::fs::remove_dir_all(device.parent().unwrap());
        }
    }

    #[test]
    fn intel_cards_are_not_touched_while_suspended_and_share_the_awake_window() {
        for driver in ["i915", "xe"] {
            let device = fake_driver_card(driver, &format!("intel-{driver}"), "auto", "active");
            let dev_owned = device.to_string_lossy().into_owned();
            let dev = dev_owned.as_str();
            let start = Instant::now();
            let mut gate = Gate::default();
            assert!(!gate.asleep_at(dev, start));
            // Opening a read window, then reusing it inside the 500 ms burst.
            assert!(gate.may_read_at(dev, start));
            assert!(gate.may_read_at(dev, start + Duration::from_millis(100)));
            // Cooldown: the autosuspend delay plus a margin.
            assert!(!gate.may_read_at(dev, start + Duration::from_secs(1)));
            // Suspended: never touched, and the old window is forgotten.
            std::fs::write(device.join("power/runtime_status"), "suspended\n").unwrap();
            assert!(gate.asleep_at(dev, start + Duration::from_secs(2)));
            assert!(!gate.may_read_at(dev, start + Duration::from_secs(2)));
            // Waking up opens a fresh window immediately instead of waiting out the old cooldown.
            std::fs::write(device.join("power/runtime_status"), "active\n").unwrap();
            assert!(!gate.asleep_at(dev, start + Duration::from_secs(3)));
            assert!(gate.may_read_at(dev, start + Duration::from_secs(3)));
            let _ = std::fs::remove_dir_all(device.parent().unwrap());
        }
    }

    #[test]
    fn bursts_then_rests() {
        let t0 = Instant::now();
        let delay = Duration::from_secs(5);
        assert_eq!(decide(None, delay, t0), (true, true));
        assert_eq!(decide(Some(t0), delay, t0 + Duration::from_millis(200)), (true, false));
        assert_eq!(decide(Some(t0), delay, t0 + Duration::from_secs(2)), (false, false));
        assert_eq!(decide(Some(t0), delay, t0 + Duration::from_secs(7)), (true, true));
    }
}
