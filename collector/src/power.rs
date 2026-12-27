//! Power readings: RAPL energy counters, a power supply that reports its
//! output, and zenpower's core rails.

use crate::json::Json;
use crate::sys::{self, Probe};
use std::time::Instant;

struct Zone {
    kind: String,
    /// Long-term power limit (RAPL PL1), in watts, when the kernel exposes it.
    limit_w: Option<f64>,
    energy: Probe,
    range: u64,
    last: Option<(u64, Instant)>,
    watts: Option<f64>,
}

impl Zone {
    fn sample(&mut self) {
        let now = Instant::now();
        let Some(uj) = self.energy.u64() else {
            self.watts = None;
            return;
        };
        if let Some((prev, at)) = self.last {
            let dt = now.duration_since(at).as_secs_f64();
            if dt > 0.05 {
                let delta = if uj >= prev { uj - prev } else { uj + self.range.saturating_sub(prev) };
                self.watts = Some(delta as f64 / 1e6 / dt);
            }
        }
        self.last = Some((uj, now));
    }
}

pub struct Power {
    zones: Vec<Zone>,
    pub rapl_hint: bool,
    psu: Option<Probe>,
    /// The whole machine's draw as an Apple silicon SMC measures it.
    system: Option<Probe>,
    zen: Vec<Probe>,
}

impl Power {
    pub fn new() -> Self {
        let mut zones = Vec::new();
        let mut hint = false;
        for name in sys::list_dir("/sys/class/powercap") {
            if !name.starts_with("intel-rapl:") {
                continue;
            }
            let dir = format!("/sys/class/powercap/{name}");
            let kind = sys::read_text(format!("{dir}/name")).unwrap_or_default();
            let kind = if kind.starts_with("package") { "package".to_string() } else { kind };
            let path = format!("{dir}/energy_uj");
            if std::fs::File::open(&path).is_err() {
                hint = true;
                continue;
            }
            let limit_w = sys::read_f64(format!("{dir}/constraint_0_power_limit_uw")).map(|v| v / 1e6).filter(|v| *v > 0.0);
            zones.push(Zone {
                kind,
                limit_w,
                energy: Probe::new(path),
                range: sys::read_u64(format!("{dir}/max_energy_range_uj")).unwrap_or(u64::MAX / 2),
                last: None,
                watts: None,
            });
        }
        let mut psu = None;
        let mut zen = Vec::new();
        for hw in sys::list_dir("/sys/class/hwmon") {
            let dir = format!("/sys/class/hwmon/{hw}");
            let name = sys::read_text(format!("{dir}/name")).unwrap_or_default();
            if name.contains("psu") && psu.is_none() && sys::exists(format!("{dir}/power1_input")) {
                psu = Some(Probe::new(format!("{dir}/power1_input")));
            }
            if name == "zenpower" {
                for f in ["power1_input", "power2_input"] {
                    if sys::exists(format!("{dir}/{f}")) {
                        zen.push(Probe::new(format!("{dir}/{f}")));
                    }
                }
            }
        }
        let rapl_hint = hint && zones.is_empty();
        let system = find_system("/sys/class/hwmon").map(Probe::new);
        Power { zones, rapl_hint, psu, system, zen }
    }

    pub fn sample(&mut self) {
        for z in &mut self.zones {
            z.sample();
        }
    }

    fn zone(&self, kind: &str) -> Option<f64> {
        let mut sum = None;
        for z in self.zones.iter().filter(|z| z.kind == kind) {
            if let Some(w) = z.watts {
                *sum.get_or_insert(0.0) += w;
            }
        }
        sum
    }

    /// The processor package's reported power limit (RAPL PL1), in watts.
    pub fn package_limit(&self) -> Option<f64> {
        let mut sum = None;
        for z in self.zones.iter().filter(|z| z.kind == "package") {
            if let Some(w) = z.limit_w {
                *sum.get_or_insert(0.0) += w;
            }
        }
        sum
    }

    /// The processor package: RAPL, else zenpower's core + SoC rails.
    pub fn package(&mut self) -> Option<f64> {
        if let Some(w) = self.zone("package") {
            return Some(w);
        }
        if self.zen.is_empty() {
            return None;
        }
        let mut sum = 0.0;
        for p in &mut self.zen {
            sum += p.f64()? / 1e6;
        }
        Some(sum)
    }

    pub fn write(&mut self, j: &mut Json) {
        let psu = self.psu.as_mut().and_then(|p| p.f64()).map(|v| v / 1e6);
        let system = self.system.as_mut().and_then(|p| p.f64()).map(|v| v / 1e6);
        j.obj("power");
        j.obj("rapl");
        for kind in ["package", "core", "uncore", "dram", "psys"] {
            j.opt(kind, self.zone(kind), 1);
        }
        j.end_obj();
        j.opt("psu", psu, 1);
        j.opt("system", system, 1);
        j.bool("raplHint", self.rapl_hint);
        j.end_obj();
    }
}

/// The whole machine's draw as an Apple silicon SMC measures it: the
/// macsmc_hwmon chip's power input labelled "Total System Power".
fn find_system(root: &str) -> Option<String> {
    for hw in sys::list_dir(root) {
        let path = format!("{root}/{hw}");
        if sys::read_text(format!("{path}/name")).as_deref() != Some("macsmc_hwmon") {
            continue;
        }
        let total = sys::list_dir(&path).into_iter().find(|e| {
            e.starts_with("power")
                && e.ends_with("_input")
                && sys::read_text(format!("{path}/{}_label", &e[..e.len() - 6]))
                    .is_some_and(|l| l.eq_ignore_ascii_case("total system power"))
        });
        if let Some(entry) = total {
            return Some(format!("{path}/{entry}"));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_smc_reports_the_whole_machine() {
        let dir = std::env::temp_dir().join(format!("csc-smc-power-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let chip = dir.join("hwmon3");
        std::fs::create_dir_all(&chip).unwrap();
        std::fs::write(chip.join("name"), "macsmc_hwmon\n").unwrap();
        for (key, label) in [("power1", "AC Input Power"), ("power2", "Total System Power")] {
            std::fs::write(chip.join(format!("{key}_label")), label).unwrap();
            std::fs::write(chip.join(format!("{key}_input")), "8200000\n").unwrap();
        }
        let root = dir.to_string_lossy().to_string();
        assert_eq!(find_system(&root), Some(format!("{root}/hwmon3/power2_input")));
        std::fs::write(chip.join("name"), "other\n").unwrap();
        assert_eq!(find_system(&root), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
