//! Wyniki silnikow w misjach (wyniki.json obok ustawien, tylko lokalnie). Kazda proba sprawdzona przez program
//! to jeden zapis: zaliczona albo nieudana. Prob bez sprawdzenia nie ma w zapisie, wiec nie podnosza oceny.

use crate::ladder;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Mutex;

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Score {
    /// zadania zaliczone za pierwszym razem i po poprawkach
    pub first: u32,
    pub fixed: u32,
    pub failed: u32,
    /// silnik nie odpowiedzial albo skonczyl sie limit; nie mowi nic o jakosci pracy
    pub crashes: u32,
    /// laczny czas prob zaliczonych i nieudanych
    pub secs: u64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Mark {
    First,
    Fixed,
    Failed,
    Crash,
}

impl Score {
    pub fn passed(&self) -> u32 {
        self.first + self.fixed
    }
    pub fn tries(&self) -> u32 {
        self.passed() + self.failed
    }
    /// Przedzial Wilsona (95%) dla odsetka zaliczonych prob: ostrozna ocena od dolu i od gory.
    /// Przy malej probie jest szeroki, np. 1 z 1 daje 21-100%, a 40 z 40 daje 91-100%.
    pub fn bounds(&self) -> (f64, f64) {
        let n = f64::from(self.tries());
        if n == 0.0 {
            return (0.0, 1.0);
        }
        let (p, z2) = (f64::from(self.passed()) / n, 1.96f64 * 1.96);
        let mid = p + z2 / (2.0 * n);
        let half = (z2 * (p * (1.0 - p) / n + z2 / (4.0 * n * n))).sqrt();
        ((mid - half) / (1.0 + z2 / n), (mid + half) / (1.0 + z2 / n))
    }
}

/// silnik -> poziom -> wyniki
pub type Table = BTreeMap<String, BTreeMap<usize, Score>>;

#[derive(Default)]
pub struct Board {
    file: Option<PathBuf>,
    table: Mutex<Table>,
}

impl Board {
    pub fn open(file: PathBuf) -> Self {
        let table = Mutex::new(Self::read(&file));
        Board { file: Some(file), table }
    }

    fn read(file: &PathBuf) -> Table {
        std::fs::read(file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    pub fn table(&self) -> Table {
        self.table.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn change(&self, f: impl FnOnce(&mut Table)) {
        let mut t = self.table.lock().unwrap_or_else(|e| e.into_inner());
        // drugie okno programu moglo cos dopisac
        if let Some(p) = self.file.as_ref().filter(|p| p.exists()) {
            *t = Self::read(p);
        }
        f(&mut t);
        if let Some(p) = &self.file {
            let tmp = p.with_extension(format!("{}.tmp", std::process::id()));
            let _ = p.parent().map(std::fs::create_dir_all);
            if serde_json::to_vec(&*t).is_ok_and(|b| std::fs::write(&tmp, b).is_ok()) {
                let _ = std::fs::rename(&tmp, p);
            }
        }
    }

    pub fn add(&self, engine: &str, level: usize, mark: Mark, secs: u64) {
        self.change(|t| {
            let s = t.entry(engine.into()).or_default().entry(level).or_default();
            match mark {
                Mark::First => s.first += 1,
                Mark::Fixed => s.fixed += 1,
                Mark::Failed => s.failed += 1,
                Mark::Crash => s.crashes += 1,
            }
            if mark != Mark::Crash {
                s.secs += secs;
            }
        });
    }

    pub fn clear(&self) {
        self.change(|t| t.clear());
    }

    /// Wiersze tabeli dla okna: poziomami, w poziomie od najlepszej ostroznej oceny.
    pub fn rows(&self) -> Vec<Value> {
        let t = self.table();
        let mut v: Vec<(usize, i64, &String, &Score)> = t.iter().flat_map(|(e, l)| l.iter().map(move |(l, s)| (*l, (s.bounds().0 * 100.0).round() as i64, e, s))).collect();
        v.sort_by_key(|x| (x.0, -x.1, x.2));
        v.into_iter()
            .map(|(l, low, e, s)| {
                json!({"engine": e, "level": ladder::NAMES[l.clamp(1, ladder::LEVELS) - 1], "first": s.first, "fixed": s.fixed, "failed": s.failed, "crashes": s.crashes,
                    "secs": s.secs.checked_div(u64::from(s.tries())), "score": (s.tries() > 0).then_some(low)})
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn small_samples_get_careful_scores_and_survive_restart() {
        let s = |p, f| Score { first: p, failed: f, ..Default::default() }.bounds();
        let near = |(a, b): (f64, f64), (x, y): (f64, f64)| assert!((a - x).abs() < 0.005 && (b - y).abs() < 0.005, "{a} {b}");
        near(s(1, 0), (0.207, 1.0));
        near(s(8, 2), (0.490, 0.943));
        near(s(40, 0), (0.912, 1.0));
        assert_eq!(s(0, 0), (0.0, 1.0));
        let f = std::env::temp_dir().join(format!("octo-wyniki-{}/wyniki.json", std::process::id()));
        let b = Board::open(f.clone());
        b.add("qwen", 2, Mark::First, 10);
        b.add("qwen", 2, Mark::Failed, 30);
        b.add("qwen", 2, Mark::Crash, 500);
        b.add("a/m-free", 1, Mark::Fixed, 5);
        let b = Board::open(f.clone());
        assert_eq!(b.rows()[1], json!({"engine": "qwen", "level": "Rozwój", "first": 1, "fixed": 0, "failed": 1, "crashes": 1, "secs": 20, "score": 9}));
        assert_eq!(b.rows()[0]["engine"], "a/m-free");
        b.clear();
        assert!(Board::open(f.clone()).table().is_empty());
        std::fs::write(&f, "{zle").unwrap();
        assert!(Board::open(f.clone()).table().is_empty());
        std::fs::remove_dir_all(f.parent().unwrap()).unwrap();
    }
}
