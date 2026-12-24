//! Drabina misji: ktore silniki i modele robia podstawe, a ktore koncza prace.
//! Kolejnosc to ustawienie domyslne (nie zmierzony ranking) i uzytkownik moze ja zmienic.

use crate::orchestra::EngineSpec;
use crate::web;
use serde::{Deserialize, Serialize};

pub const LEVELS: usize = 4;
pub const NAMES: [&str; LEVELS] = ["Podstawa", "Rozwój", "Trudne części", "Wykończenie"];
/// Poziom silnika, ktorego nie opisuje zadna regula.
pub const UNKNOWN: usize = 2;
/// Na ile silnikow jednego poziomu rozkladaja sie rownolegle zadania (reszta to zapas).
const SPREAD: usize = 3;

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
}

impl Default for Settings {
    fn default() -> Self {
        Settings { levels: DEFAULT.iter().map(|s| s.to_string()).collect(), skip: DEFAULT_SKIP.into(), tries: 4, secs: 300 }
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

/// Poziom silnika (1..=4) i kolejnosc w poziomie: najpierw pelna nazwa, potem najnizszy poziom
/// z pasujacym slowem, a bez dopasowania poziom drugi.
fn place(set: &Settings, spec: &EngineSpec) -> (usize, usize) {
    let hits: Vec<(usize, usize, usize)> =
        set.levels.iter().take(LEVELS).enumerate().filter_map(|(l, r)| hit(r, spec).map(|(kind, i)| (kind, l + 1, i))).collect();
    hits.into_iter().min().map_or((UNKNOWN, usize::MAX), |(_, l, i)| (l, i))
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Ladder {
    pub levels: [Vec<EngineSpec>; LEVELS],
}

impl Ladder {
    /// Rozklada wykryte silniki na poziomy.
    pub fn build(set: &Settings, found: &[EngineSpec]) -> Self {
        let mut all: Vec<(usize, usize, usize, EngineSpec)> = Vec::new();
        for (n, s) in found.iter().enumerate() {
            if hit(&set.skip, s).is_none() && !all.iter().any(|x| x.3 == *s) {
                let (l, i) = place(set, s);
                all.push((l, i, n, s.clone()));
            }
        }
        all.sort_by_key(|x| (x.0, x.1, x.2));
        let mut out = Ladder::default();
        for (l, _, _, s) in all {
            out.levels[l - 1].push(s);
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
        let l = Ladder::build(&s, &specs(&["a/x-free", "qwen", "kimi"]));
        assert_eq!(l.labels(), vec![vec![], vec!["kimi"], vec![], vec!["a/x-free"]]);
        let c = Settings { levels: vec![], tries: 0, secs: 1, ..s }.clamped();
        assert_eq!((c.levels.len(), c.tries, c.secs), (4, 1, 10));
    }

    #[test]
    fn picks_same_level_then_higher_then_lower() {
        let l = Ladder::build(&Settings::default(), &specs(&["a/one-free", "a/two-free", "a/big-pro"]));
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
        let one = Ladder::build(&Settings::default(), &specs(&["qwen"]));
        assert_eq!(one.pick(3, &[], &["qwen".into()], none).unwrap(), (2, EngineSpec::Web("qwen".into())));
    }
}
