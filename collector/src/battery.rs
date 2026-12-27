//! The laptop battery, the charger, and wireless devices' batteries
//! (power_supply entries whose scope is Device).

use crate::json::{bounded, Json};
use crate::sys;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// Reading `capacity`/`status` of a Bluetooth HID battery makes the kernel send
/// a GET_REPORT to the device on every read. Devices like Apple's Magic Mouse
/// answer slowly or not at all, and a per-second polling loop can make them
/// drop the connection. Device batteries are therefore read at most once per
/// this duration; system batteries are unaffected.
const DEVICE_BATTERY_TTL: Duration = Duration::from_secs(600);

/// How long to wait before retrying a device whose last read failed, so a
/// transient failure is not held for the full TTL.
const DEVICE_BATTERY_RETRY: Duration = Duration::from_secs(30);

const PERIPHERAL_LIMIT: usize = 256;

#[derive(Debug, Default, Clone, PartialEq)]
pub struct Peripheral {
    pub name: String,
    pub percent: Option<f64>,
    pub status: String,
}

#[derive(Debug, Default, Clone, PartialEq)]
pub struct Battery {
    pub present: bool,
    pub percent: Option<f64>,
    pub status: String,
    pub ac_online: Option<bool>,
    pub watts: Option<f64>,
    pub time_to_empty: Option<f64>,
    pub time_to_full: Option<f64>,
    pub energy_now: Option<f64>,
    pub energy_full: Option<f64>,
    pub energy_design: Option<f64>,
    pub health: Option<f64>,
    pub cycles: Option<u64>,
    pub voltage: Option<f64>,
    pub model: String,
    pub technology: String,
    pub peripherals: Vec<Peripheral>,
}

fn level_percent(level: &str) -> Option<f64> {
    match level {
        "Full" => Some(100.0),
        "High" => Some(80.0),
        "Normal" => Some(50.0),
        "Low" => Some(20.0),
        "Critical" => Some(5.0),
        _ => None,
    }
}

/// One cached device battery: `value` is the last successful record (kept
/// across transient failures), timestamps come from a monotonic clock so
/// wall-clock jumps cannot skew the refresh schedule.
struct DeviceBattery {
    value: Option<Peripheral>,
    last_ok: Instant,
    last_attempt: Instant,
}

/// Reads the power supplies under `/sys/class/power_supply`, keeping the
/// peripheral battery cache between reads (see DEVICE_BATTERY_TTL).
pub struct Reader {
    cache: HashMap<String, DeviceBattery>,
}

impl Reader {
    pub fn new() -> Self {
        Reader { cache: HashMap::new() }
    }

    /// Read every power supply under `base` (normally /sys/class/power_supply).
    /// None when there is neither a battery nor a device battery.
    pub fn read(&mut self, base: &Path) -> Option<Battery> {
        self.read_at(base, Instant::now())
    }

    pub fn read_at(&mut self, base: &Path, now: Instant) -> Option<Battery> {
        let mut b = Battery::default();
        let mut main: Option<PathBuf> = None;
        let mut device_entries: Vec<String> = Vec::new();
        for name in sys::list_dir(base) {
            let dir = base.join(&name);
            let get = |f: &str| sys::read_text(dir.join(f)).filter(|s| !s.is_empty());
            let kind = get("type").unwrap_or_default();
            match kind.as_str() {
                "Mains" | "USB" => {
                    if let Some(online) = get("online") {
                        let on = online == "1";
                        b.ac_online = Some(b.ac_online.unwrap_or(false) || on);
                    }
                }
                "Battery" => {
                    let has_energy = dir.join("energy_full").exists() || dir.join("charge_full").exists();
                    let is_device = get("scope").as_deref() == Some("Device")
                        || name.starts_with("hid")
                        || name.starts_with("wacom")
                        || (!name.starts_with("BAT") && !has_energy);
                    if is_device {
                        // An absent battery, such as an unpaired stylus's on a
                        // touchscreen, is skipped: reading its capacity or status
                        // would query the device, and a touchscreen may answer
                        // with an error the kernel logs each time. Reading
                        // `present` does not query it.
                        if get("present").as_deref() == Some("0") {
                            continue;
                        }
                        device_entries.push(name.clone());
                    } else if main.is_none() && get("present").as_deref() != Some("0") {
                        main = Some(dir.clone());
                    }
                }
                _ => {}
            }
        }
        b.peripherals = self.peripherals(base, &device_entries, now);
    if let Some(dir) = main {
        let num = |f: &str| sys::read_f64(dir.join(f));
        let text = |f: &str| sys::read_text(dir.join(f)).unwrap_or_default();
        let volts = num("voltage_now").map(|v| v / 1e6);
        let design_volts = num("voltage_min_design").map(|v| v / 1e6).or(volts);
        // Energy in Wh, from energy_* (µWh) or charge_* (µAh) times voltage.
        let wh = |e: &str, c: &str, v: Option<f64>| num(e).map(|x| x / 1e6).or_else(|| Some(num(c)? / 1e6 * v?));
        b.present = true;
        b.energy_now = wh("energy_now", "charge_now", volts);
        b.energy_full = wh("energy_full", "charge_full", design_volts);
        b.energy_design = wh("energy_full_design", "charge_full_design", design_volts);
        b.percent = num("capacity").or_else(|| Some(b.energy_now? / b.energy_full? * 100.0)).map(|p| p.clamp(0.0, 100.0));
        b.status = text("status");
        b.watts = num("power_now")
            .map(|w| w / 1e6)
            .or_else(|| Some(num("current_now")? / 1e6 * volts?))
            .map(f64::abs)
            .filter(|w| *w > 0.0);
        b.voltage = volts;
        b.cycles = sys::read_u64(dir.join("cycle_count")).filter(|c| *c > 0);
        b.model = text("model_name");
        b.technology = text("technology");
        b.health = match (b.energy_full, b.energy_design) {
            (Some(f), Some(d)) if d > 0.0 => Some((f / d * 100.0).min(150.0)),
            _ => None,
        };
        if let Some(w) = b.watts {
            if b.status == "Discharging" {
                b.time_to_empty = b.energy_now.map(|e| e / w * 60.0);
            } else if b.status == "Charging" {
                b.time_to_full = match (b.energy_full, b.energy_now) {
                    (Some(f), Some(n)) if f > n => Some((f - n) / w * 60.0),
                    _ => None,
                };
            }
        }
    }
    if !b.present && b.peripherals.is_empty() {
        return None;
    }
    Some(b)
    }
}

impl Reader {
    /// Peripheral batteries for `entries`, each read at most once per
    /// DEVICE_BATTERY_TTL. A failed read keeps the last value and retries after
    /// DEVICE_BATTERY_RETRY. The cache follows the live device list.
    fn peripherals(&mut self, base: &Path, entries: &[String], now: Instant) -> Vec<Peripheral> {
        self.cache.retain(|entry, _| entries.iter().any(|live| live == entry));
        let mut out = Vec::new();
        for entry in entries {
            let stale = match self.cache.get(entry) {
                None => true,
                Some(device) => {
                    let failed = device.value.is_none() || device.last_attempt > device.last_ok;
                    let wait = if failed { DEVICE_BATTERY_RETRY } else { DEVICE_BATTERY_TTL };
                    now.duration_since(device.last_attempt) >= wait
                }
            };
            if stale {
                let dir = base.join(entry);
                let get = |f: &str| sys::read_text(dir.join(f)).filter(|s| !s.is_empty());
                let record = get("capacity").and_then(|v| v.parse::<f64>().ok()).or_else(|| get("capacity_level").as_deref().and_then(level_percent)).map(|percent| Peripheral {
                    name: get("model_name").unwrap_or_else(|| entry.clone()),
                    percent: Some(percent),
                    status: get("status").unwrap_or_default(),
                });
                let device = self.cache.entry(entry.clone()).or_insert_with(|| DeviceBattery {
                    value: None,
                    last_ok: now,
                    last_attempt: now,
                });
                device.last_attempt = now;
                if let Some(value) = record {
                    device.last_ok = now;
                    device.value = Some(value);
                }
            }
            if out.len() >= PERIPHERAL_LIMIT {
                continue;
            }
            if let Some(value) = self.cache.get(entry).and_then(|device| device.value.as_ref()) {
                out.push(value.clone());
            }
        }
        out
    }
}

pub fn write(j: &mut Json, battery: &Option<Battery>) {
    let Some(b) = battery else {
        j.null("battery");
        return;
    };
    j.obj("battery");
    j.bool("present", b.present);
    j.opt("percent", b.percent, 0);
    if b.present {
        j.str("status", bounded(&b.status, 20));
    } else {
        j.null("status");
    }
    match b.ac_online {
        Some(v) => j.bool("acOnline", v),
        None => j.null("acOnline"),
    }
    j.opt("watts", b.watts, 1);
    j.opt("timeToEmpty", b.time_to_empty, 0);
    j.opt("timeToFull", b.time_to_full, 0);
    j.opt("energyNow", b.energy_now, 1);
    j.opt("energyFull", b.energy_full, 1);
    j.opt("energyDesign", b.energy_design, 1);
    j.opt("health", b.health, 0);
    j.opt_uint("cycles", b.cycles);
    j.opt("voltage", b.voltage, 2);
    j.opt_str("model", (!b.model.is_empty()).then(|| bounded(&b.model, 60)));
    j.opt_str("technology", (!b.technology.is_empty()).then(|| bounded(&b.technology, 20)));
    j.arr("peripherals");
    for p in &b.peripherals {
        j.begin_obj();
        j.str("name", bounded(&p.name, 60));
        j.opt("percent", p.percent, 0);
        j.str("status", bounded(&p.status, 20));
        j.end_obj();
    }
    j.end_arr();
    j.end_obj();
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn supply(base: &Path, name: &str, files: &[(&str, &str)]) {
        let dir = base.join(name);
        fs::create_dir_all(&dir).unwrap();
        for (f, v) in files {
            fs::write(dir.join(f), format!("{v}\n")).unwrap();
        }
    }

    #[test]
    fn laptop_battery_from_a_fake_sysfs() {
        let base = std::env::temp_dir().join(format!("csc-bat-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        supply(&base, "AC", &[("type", "Mains"), ("online", "0")]);
        supply(&base, "BAT0", &[
            ("type", "Battery"), ("present", "1"), ("status", "Discharging"), ("capacity", "50"),
            ("energy_now", "30000000"), ("energy_full", "60000000"), ("energy_full_design", "80000000"),
            ("power_now", "15000000"), ("voltage_now", "12000000"), ("cycle_count", "120"),
            ("model_name", "5B10W51867"), ("technology", "Li-poly"),
        ]);
        supply(&base, "hidpp_battery_0", &[("type", "Battery"), ("scope", "Device"), ("model_name", "MX Master 3"), ("capacity_level", "High"), ("status", "Discharging")]);
        let b = Reader::new().read(&base).unwrap();
        assert!(b.present);
        assert_eq!(b.percent, Some(50.0));
        assert_eq!(b.ac_online, Some(false));
        assert_eq!(b.watts, Some(15.0));
        assert_eq!(b.time_to_empty, Some(120.0));
        assert_eq!(b.health, Some(75.0));
        assert_eq!(b.cycles, Some(120));
        assert_eq!(b.peripherals, vec![Peripheral { name: "MX Master 3".into(), percent: Some(80.0), status: "Discharging".into() }]);
        let mut j = Json::new();
        j.begin_obj();
        write(&mut j, &Some(b));
        j.end_obj();
        let v: serde_json::Value = serde_json::from_str(&j.out).unwrap();
        assert_eq!(v["battery"]["energyFull"], 60);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn charge_counters_and_desktops() {
        let base = std::env::temp_dir().join(format!("csc-bat2-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        supply(&base, "BAT1", &[
            ("type", "Battery"), ("status", "Charging"), ("charge_now", "2000000"), ("charge_full", "4000000"),
            ("charge_full_design", "4000000"), ("current_now", "1000000"), ("voltage_now", "10000000"), ("voltage_min_design", "10000000"),
        ]);
        let b = Reader::new().read(&base).unwrap();
        assert_eq!(b.energy_now, Some(20.0));
        assert_eq!(b.percent, Some(50.0));
        assert_eq!(b.time_to_full, Some(120.0));
        let empty = base.join("none");
        fs::create_dir_all(&empty).unwrap();
        assert_eq!(Reader::new().read(&empty), None);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn an_absent_peripheral_battery_is_never_read() {
        let base = std::env::temp_dir().join(format!("csc-bat-absent-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        supply(&base, "hid-0018:04F3:2F5E.0002-battery-11", &[("type", "Battery"), ("scope", "Device"), ("present", "0"), ("capacity", "50")]);
        supply(&base, "hid-mouse-battery", &[("type", "Battery"), ("scope", "Device"), ("present", "1"), ("capacity", "80"), ("model_name", "Magic Mouse")]);
        let b = Reader::new().read(&base).unwrap();
        assert!(!b.present);
        assert_eq!(b.peripherals.len(), 1);
        assert_eq!(b.peripherals[0].name, "Magic Mouse");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn a_device_battery_is_read_once_per_ttl() {
        let base = std::env::temp_dir().join(format!("csc-bat-ttl-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        supply(&base, "hid-mouse-battery", &[("type", "Battery"), ("scope", "Device"), ("present", "1"), ("capacity", "80"), ("model_name", "Magic Mouse")]);
        let mut reader = Reader::new();
        let start = Instant::now();
        let first = reader.read_at(&base, start).unwrap();
        assert_eq!(first.peripherals[0].percent, Some(80.0));
        fs::write(base.join("hid-mouse-battery/capacity"), "79\n").unwrap();
        assert_eq!(reader.read_at(&base, start + Duration::from_secs(599)).unwrap().peripherals[0].percent, Some(80.0));
        assert_eq!(reader.read_at(&base, start + DEVICE_BATTERY_TTL).unwrap().peripherals[0].percent, Some(79.0));
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn a_failed_read_keeps_the_last_value_and_is_retried_sooner() {
        let base = std::env::temp_dir().join(format!("csc-bat-retry-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        supply(&base, "hid-mouse-battery", &[("type", "Battery"), ("scope", "Device"), ("present", "1"), ("capacity", "50")]);
        let mut reader = Reader::new();
        let start = Instant::now();
        assert_eq!(reader.read_at(&base, start).unwrap().peripherals[0].percent, Some(50.0));
        fs::remove_file(base.join("hid-mouse-battery/capacity")).unwrap();
        assert_eq!(reader.read_at(&base, start + DEVICE_BATTERY_TTL).unwrap().peripherals[0].percent, Some(50.0));
        fs::write(base.join("hid-mouse-battery/capacity"), "40\n").unwrap();
        let soon = start + DEVICE_BATTERY_TTL + DEVICE_BATTERY_RETRY;
        assert_eq!(reader.read_at(&base, soon - Duration::from_secs(1)).unwrap().peripherals[0].percent, Some(50.0));
        assert_eq!(reader.read_at(&base, soon).unwrap().peripherals[0].percent, Some(40.0));
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn devices_follow_the_live_list() {
        let base = std::env::temp_dir().join(format!("csc-bat-live-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        supply(&base, "hid-a-battery", &[("type", "Battery"), ("scope", "Device"), ("present", "1"), ("capacity", "10")]);
        supply(&base, "hid-b-battery", &[("type", "Battery"), ("scope", "Device"), ("present", "1"), ("capacity", "20")]);
        let mut reader = Reader::new();
        let now = Instant::now();
        reader.read_at(&base, now);
        assert!(reader.cache.contains_key("hid-a-battery"));
        fs::remove_dir_all(base.join("hid-a-battery")).unwrap();
        let b = reader.read_at(&base, now).unwrap();
        assert!(!reader.cache.contains_key("hid-a-battery"));
        assert_eq!(b.peripherals[0].percent, Some(20.0));
        let _ = fs::remove_dir_all(&base);
    }
}
