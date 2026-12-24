//! Drabina misji: ktore silniki i modele robia podstawe, a ktore koncza prace.
//! Kolejnosc to ustawienie domyslne i uzytkownik moze ja zmienic. Wlaczony przelacznik `ranked` poprawia ja
//! wynikami z prawdziwych misji (ranking.rs), poza silnikami, ktore uzytkownik wpisal sam pelna nazwa.

use crate::orchestra::EngineSpec;
use crate::ranking::{Score, Table};
use crate::web;
use serde::{Deserialize, Serialize};

pub const LEVELS: usize = 4;
pub const NAMES: [&str; LEVELS] = ["Podstawa", "Rozwój", "Trudne części", "Wykończenie"];
/// Poziom silnika, ktorego nie opisuje zadna regula.
pub const UNKNOWN: usize = 2;
/// Na ile silnikow jednego poziomu rozkladaja sie rownolegle zadania (reszta to zapas).
const SPREAD: usize = 3;

/// Ponizej tylu prob wynik nie zmienia nawet kolejnosci: silnik zostaje na swoim miejscu.
const MIN_ORDER: u32 = 5;
/// Miejsce silnika bez wynikow: dolna granica Wilsona dla 4 zaliczonych z 6. Kto wypada lepiej, idzie przed
/// niesprawdzonych, a kto gorzej, za nich.
const NEUTRAL: f64 = 0.3;
/// Zmiana poziomu wymaga co najmniej tylu prob i pewnosci 95%: w gore, gdy nawet ostrozna ocena daje 75%
/// (12 z 12 albo 19 z 20), w dol, gdy nawet najlepsza mozliwa daje najwyzej 50% (0 lub 1 z 8, 4 z 16).
const MIN_MOVE: u32 = 8;
const UP: f64 = 0.75;
const DOWN: f64 = 0.5;

/// Domyslne reguly poziomow. Pozycja to nazwa strony, pelna nazwa modelu albo slowo z nazwy modelu.
const DEFAULT: [&str; LEVELS] = [
    "free, nano, tiny, mini, lite, flash, flashx, haiku, small, air",
    "opencode, qwen, kimi, zai, plus, turbo",
    "deepseek, gemini, chatgpt, sonnet, coder, codex, large",
    "claude, opus, pro, ultra",
];
/// Modele, ktore nie pisza kodu.
const DEFAULT_SKIP: &str = "image, imagine, video, veo, audio, tts, live, realtime, translate, embedding, whisper, lyria, omni";

/// Ustawienia misji (state.json, pole "mission").
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Settings {
    /// reguly poziomow od podstawy do wykonczenia, po przecinku
    pub levels: Vec<String>,
    /// silniki i modele, ktorych misja nie uzywa
    pub skip: String,
    /// proby na zadanie
    pub tries: usize,
    /// limit czasu komendy sprawdzajacej (s)
    pub secs: u64,
    /// ukladaj silniki wedlug wynikow z misji
    pub ranked: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { levels: DEFAULT.iter().map(|s| s.to_string()).collect(), skip: DEFAULT_SKIP.into(), tries: 4, secs: 300, ranked: false }
    }
}

impl Settings {
    pub fn clamped(mut self) -> Self {
        self.levels.resize(LEVELS, String::new());
        self.tries = self.tries.clamp(1, 8);
        self.secs = self.secs.clamp(10, 1800);
        self
    }
}

fn items(s: &str) -> Vec<String> {
    s.split(',').map(|x| x.trim().to_lowercase()).filter(|x| !x.is_empty()).collect()
}

/// Miejsce silnika na liscie: (0 = pelna nazwa, 1 = slowo; pozycja). Nazwa strony oznacza tylko strone,
/// wiec "claude" nie obejmuje modeli OpenCode ze slowem claude w nazwie.
fn hit(rule: &str, spec: &EngineSpec) -> Option<(usize, usize)> {
    let name = spec.label().to_lowercase();
    let base = name.split('#').next().unwrap_or(&name).to_string();
    let list = items(rule);
    if let Some(i) = list.iter().position(|x| *x == name || *x == base) {
        return Some((0, i));
    }
    if matches!(spec, EngineSpec::Web(_)) {
        return None;
    }
    let words: Vec<&str> = base.split(|c: char| !c.is_alphanumeric()).collect();
    list.iter().position(|x| !web::is_web(x) && x != "opencode" && words.contains(&x.as_str())).map(|i| (1, i))
}

/// Poziom silnika (1..=4), kolejnosc w poziomie i czy uzytkownik sam wpisal tu jego pelna nazwe. Najpierw
/// pelna nazwa, potem najnizszy poziom z pasujacym slowem, a bez dopasowania poziom drugi.
fn place(set: &Settings, spec: &EngineSpec) -> (usize, usize, bool) {
    let hits: Vec<(usize, usize, usize)> =
        set.levels.iter().take(LEVELS).enumerate().filter_map(|(l, r)| hit(r, spec).map(|(kind, i)| (kind, l + 1, i))).collect();
    hits.into_iter().min().map_or((UNKNOWN, usize::MAX, false), |(kind, l, i)| (l, i, kind == 0 && !items(DEFAULT[l - 1]).contains(&items(&set.levels[l - 1])[i])))
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Ladder {
    pub levels: [Vec<EngineSpec>; LEVELS],
    /// silniki przesuniete przez wyniki: (nazwa, dlaczego)
    pub moved: Vec<(String, String)>,
}

impl Ladder {
    /// Rozklada wykryte silniki na poziomy, a przy wlaczonym `ranked` poprawia uklad wynikami.
    pub fn build(set: &Settings, found: &[EngineSpec], results: &Table) -> Self {
        let mut all: Vec<(usize, usize, usize, bool, EngineSpec)> = Vec::new();
        for (n, s) in found.iter().enumerate() {
            if hit(&set.skip, s).is_none() && !all.iter().any(|x| x.4 == *s) {
                let (l, i, own) = place(set, s);
                all.push((l, i, n, own, s.clone()));
            }
        }
        all.sort_by_key(|x| (x.0, x.1, x.2));
        let mut out = Ladder::default();
        if !set.ranked {
            for (l, _, _, _, s) in all {
                out.levels[l - 1].push(s);
            }
            return out;
        }
        let score = |name: &str, level: usize, min: u32| results.get(name).and_then(|t| t.get(&level)).filter(|s| s.tries() >= min).copied();
        let text = |s: &Score| format!("{} z {} prób zaliczonych", s.passed(), s.tries());
        // (silnik, na stale, ocena, poziom wyjsciowy, wyniki)
        let mut rows: [Vec<(EngineSpec, bool, f64, usize, Option<Score>)>; LEVELS] = Default::default();
        // najpierw silniki ze swojego poziomu, potem przeniesione
        let mut moved = Vec::new();
        for (l, _, _, own, s) in all {
            let name = s.label();
            let base = score(&name, l, MIN_MOVE).filter(|_| !own);
            // wyzej wypadl wyraznie zle: wraca na swoj poziom
            let failed_above = || score(&name, l + 1, MIN_MOVE).is_some_and(|s| s.bounds().1 <= DOWN);
            let to = match base.map(|b| b.bounds()) {
                Some((low, _)) if low >= UP && l < LEVELS && !failed_above() => l + 1,
                Some((_, high)) if high <= DOWN && l > 1 => l - 1,
                _ => l,
            };
            let here = score(&name, to, MIN_ORDER).or_else(|| score(&name, l, MIN_ORDER));
            let row = (s, own, here.map_or(NEUTRAL, |s| s.bounds().0), l, here);
            if to == l {
                rows[l - 1].push(row);
            } else {
                let way = if to > l { "wyżej" } else { "niżej" };
                out.moved.push((name, format!("poziom {way} niż „{}”, bo tam {}", NAMES[l - 1], text(&base.unwrap_or_default()))));
                moved.push((to, row));
            }
        }
        for (to, row) in moved {
            rows[to - 1].push(row);
        }
        for (l, list) in rows.into_iter().enumerate() {
            let before: Vec<String> = list.iter().map(|r| r.0.label()).collect();
            // silniki wpisane przez uzytkownika trzymaja miejsce, reszta uklada sie wedlug oceny
            let mut free: Vec<_> = list.iter().filter(|r| !r.1).cloned().collect();
            free.sort_by(|a, b| b.2.total_cmp(&a.2));
            let mut free = free.into_iter();
            let sorted: Vec<_> = list.into_iter().filter_map(|r| if r.1 { Some(r) } else { free.next() }).collect();
            for (at, (s, _, _, from, here)) in sorted.into_iter().enumerate() {
                let (name, was) = (s.label(), before.iter().position(|n| *n == s.label()).unwrap_or(at));
                if let Some(x) = here.filter(|_| was != at && from == l + 1) {
                    out.moved.push((name, format!("{} na liście, bo {}", if at < was { "wyżej" } else { "niżej" }, text(&x))));
                }
                out.levels[l].push(s);
            }
        }
        out
    }

    fn alive(&self, level: usize, down: &[String]) -> Vec<&EngineSpec> {
        self.levels[level - 1].iter().filter(|s| !down.contains(&s.label())).collect()
    }

    /// Silnik dla poziomu: ten poziom, potem wyzsze, na koncu nizsze. `tried` = silniki, ktorym to
    /// zadanie juz sie nie udalo (uzywane dopiero, gdy nie ma innego); `busy` = ile zadan ma teraz silnik.
    pub fn pick(&self, level: usize, down: &[String], tried: &[String], busy: impl Fn(&str) -> usize) -> Option<(usize, EngineSpec)> {
        let level = level.clamp(1, LEVELS);
        let get = |l: usize, fresh: bool| {
            let mut v = self.alive(l, down);
            v.retain(|s| !fresh || !tried.contains(&s.label()));
            v.truncate(SPREAD);
            v.into_iter().min_by_key(|s| busy(&s.label())).map(|s| (l, s.clone()))
        };
        // wyzej probowany juz mocny silnik jest lepszy niz swiezy slabszy
        (level..=LEVELS)
            .find_map(|l| get(l, true))
            .or_else(|| (level..=LEVELS).rev().find_map(|l| get(l, false)))
            .or_else(|| (1..level).rev().find_map(|l| get(l, true).or_else(|| get(l, false))))
    }

    /// Najblizszy wyzszy poziom, na ktorym cos jest; bez niego ten sam.
    pub fn above(&self, level: usize, down: &[String]) -> usize {
        (level + 1..=LEVELS).find(|&l| !self.alive(l, down).is_empty()).unwrap_or(level)
    }

    /// Silniki, ktore zadanie misji moze wezwac na pomoc, od najmocniejszych.
    pub fn crew(&self) -> Vec<(usize, String)> {
        (1..=LEVELS).rev().flat_map(|l| self.levels[l - 1].iter().take(SPREAD).map(move |s| (l, s.label()))).collect()
    }

    pub fn is_empty(&self) -> bool {
        self.levels.iter().all(Vec::is_empty)
    }

    pub fn labels(&self) -> Vec<Vec<String>> {
        self.levels.iter().map(|l| l.iter().map(EngineSpec::label).collect()).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn specs(v: &[&str]) -> Vec<EngineSpec> {
        v.iter().map(|s| EngineSpec::parse(s).unwrap()).collect()
    }

    #[test]
    fn default_ladder_places_found_engines_and_unknown_ones() {
        let l = Ladder::build(
            &Settings::default(),
            &specs(&["a/x-pro-free", "a/x-pro", "a/dziwny", "b/y-sonnet", "a/x-image", "claude", "qwen", "gemini", "b/claude-haiku", "a/gemini-9"]),
            &Table::new(),
        );
        assert_eq!(
            l.labels(),
            vec![vec!["a/x-pro-free", "b/claude-haiku"], vec!["qwen", "a/dziwny", "a/gemini-9"], vec!["gemini", "b/y-sonnet"], vec!["claude", "a/x-pro"]],
            "tanie slowo wygrywa, 'mini' to nie 'gemini', nieznane na drugim, obrazki pominiete"
        );
    }

    #[test]
    fn user_rules_with_full_name_beat_words() {
        let mut s = Settings::default();
        s.levels[3].push_str(", a/x-free");
        s.skip = "qwen".into();
        let l = Ladder::build(&s, &specs(&["a/x-free", "qwen", "kimi"]), &Table::new());
        assert_eq!(l.labels(), vec![vec![], vec!["kimi"], vec![], vec!["a/x-free"]]);
        let c = Settings { levels: vec![], tries: 0, secs: 1, ..s }.clamped();
        assert_eq!((c.levels.len(), c.tries, c.secs), (4, 1, 10));
    }

    #[test]
    fn picks_same_level_then_higher_then_lower() {
        let l = Ladder::build(&Settings::default(), &specs(&["a/one-free", "a/two-free", "a/big-pro"]), &Table::new());
        let none = |_: &str| 0;
        let pick = |lv, down: &[&str], tried: &[&str]| {
            let v = |x: &[&str]| x.iter().map(|s| s.to_string()).collect::<Vec<_>>();
            l.pick(lv, &v(down), &v(tried), none).map(|(l, s)| (l, s.label()))
        };
        assert_eq!(pick(1, &[], &[]), Some((1, "a/one-free".into())));
        assert_eq!(pick(1, &["a/one-free"], &[]), Some((1, "a/two-free".into())), "limit: inny z tego samego poziomu");
        assert_eq!(pick(1, &["a/one-free", "a/two-free"], &[]), Some((4, "a/big-pro".into())), "albo nastepny poziom");
        assert_eq!(pick(4, &["a/big-pro"], &[]), Some((1, "a/one-free".into())), "gdy brak mocnych, zostaje slabszy");
        assert_eq!(pick(4, &["a/big-pro", "a/one-free", "a/two-free"], &[]), None);
        assert_eq!(l.pick(1, &[], &[], |s| (s == "a/one-free") as usize).unwrap().1.label(), "a/two-free", "rownolegle na roznych");
        assert_eq!((l.above(1, &[]), l.above(4, &[]), l.above(1, &["a/big-pro".into()])), (4, 4, 1));
        // jeden silnik: probowany, ale jedyny
        let one = Ladder::build(&Settings::default(), &specs(&["qwen"]), &Table::new());
        assert_eq!(one.pick(3, &[], &["qwen".into()], none).unwrap(), (2, EngineSpec::Web("qwen".into())));
    }

    fn results(v: &[(&str, usize, u32, u32)]) -> Table {
        let mut t = Table::new();
        for (e, l, ok, bad) in v {
            t.entry(e.to_string()).or_default().insert(*l, Score { first: *ok, failed: *bad, ..Default::default() });
        }
        t
    }

    #[test]
    fn results_reorder_only_with_enough_evidence() {
        let mut set = Settings::default();
        let found = specs(&["opencode", "qwen", "kimi", "zai"]);
        let order = |set: &Settings, r: &[(&str, usize, u32, u32)]| {
            let l = Ladder::build(set, &found, &results(r));
            (l.labels(), l.moved)
        };
        let usual = vec![vec![], vec!["opencode", "qwen", "kimi", "zai"], vec![], vec![]];
        assert_eq!(order(&set, &[("zai", 2, 60, 0)]).0, usual, "wylaczone: bez zmian");
        set.ranked = true;
        assert_eq!(order(&set, &[("zai", 2, 4, 0), ("opencode", 2, 0, 4)]), (usual.iter().map(|v| v.iter().map(|s| s.to_string()).collect()).collect(), vec![]), "za mala proba nic nie zmienia");
        let (l, why) = order(&set, &[("kimi", 2, 9, 2), ("opencode", 2, 3, 6)]);
        assert_eq!(l[1], ["kimi", "qwen", "zai", "opencode"], "sprawdzony dobry przed nieznanymi, slaby za nimi");
        assert_eq!(why, [("kimi".to_string(), "wyżej na liście, bo 9 z 11 prób zaliczonych".to_string()), ("opencode".into(), "niżej na liście, bo 3 z 9 prób zaliczonych".into())]);
    }

    #[test]
    fn results_move_one_level_and_user_rules_win() {
        let mut set = Settings { ranked: true, ..Default::default() };
        let found = specs(&["a/x-free", "a/y-free", "qwen", "kimi", "claude"]);
        let go = |set: &Settings, r: &[(&str, usize, u32, u32)]| Ladder::build(set, &found, &results(r));
        let l = go(&set, &[("a/x-free", 1, 12, 0), ("kimi", 2, 1, 7), ("a/y-free", 1, 11, 0)]);
        assert_eq!(l.labels(), vec![vec!["a/y-free", "kimi"], vec!["a/x-free", "qwen"], vec![], vec!["claude"]]);
        assert_eq!(l.moved, [("a/x-free".to_string(), "poziom wyżej niż „Podstawa”, bo tam 12 z 12 prób zaliczonych".to_string()), ("kimi".into(), "poziom niżej niż „Rozwój”, bo tam 1 z 8 prób zaliczonych".into())]);
        // wyzej sobie nie radzi: wraca, i nigdy nie idzie o dwa poziomy
        assert_eq!(go(&set, &[("a/x-free", 1, 40, 0), ("a/x-free", 2, 0, 8)]).labels()[0], ["a/x-free", "a/y-free"]);
        assert_eq!(go(&set, &[("a/x-free", 1, 40, 0), ("a/x-free", 2, 40, 0)]).labels()[1], ["a/x-free", "qwen", "kimi"]);
        assert_eq!(go(&set, &[("claude", 4, 40, 0), ("a/y-free", 1, 0, 40)]).labels()[3], ["claude"], "skrajne poziomy zostaja");
        // pelna nazwa wpisana przez uzytkownika i lista pominietych maja pierwszenstwo
        set.levels[0] = format!("a/x-free, {}", set.levels[0]);
        set.skip.push_str(", qwen");
        let l = go(&set, &[("a/x-free", 1, 0, 40), ("a/y-free", 1, 7, 1), ("qwen", 2, 40, 0)]);
        assert_eq!(l.labels(), vec![vec!["a/x-free", "a/y-free"], vec!["kimi"], vec![], vec!["claude"]]);
        assert!(l.moved.is_empty());
    }
}
