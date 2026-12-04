//! Automatyczna zmiana modelu lub silnika: lancuch zapasowy, progi (bledy silnika, zapetlenie
//! na nieudanych narzedziach) i tekst przekazania kontekstu nastepnemu silnikowi.

use crate::orchestra::EngineSpec;
use std::collections::{HashMap, HashSet};

/// Ustawienia zmiany silnika.
#[derive(Clone, Debug, Default)]
pub struct Policy {
    pub enabled: bool,
    /// kolejne silniki do sprobowania (np. opencode/big-pickle -> qwen)
    pub chain: Vec<EngineSpec>,
    /// ile razy ponowic na tym samym silniku po przejsciowym bledzie
    pub retries: usize,
    /// tyle nieudanych narzedzi z rzedu oznacza, ze AI sie zapetla (0 = nie sprawdzaj)
    pub fail_streak: usize,
}

/// Bledy, ktorych ponawianie nic nie da (limit, brak dostepu, brak modelu): od razu nastepny silnik.
pub fn hopeless(err: &str) -> bool {
    let e = err.to_lowercase();
    [
        "usage limit",
        "free-limit",
        "freeusagelimit",
        "quota",
        "insufficient",
        "credit",
        "billing",
        "payment",
        "unauthorized",
        "forbidden",
        "api key",
        "model not found",
        "modelnotfound",
        "no such model",
        "unsupported model",
        "rate limit",
        "too many requests",
        "429",
        "osiagnieto limit",
        "brak rozszerzenia",
    ]
    .iter()
    .any(|k| e.contains(k))
}

/// Model bez wariantu (`provider/model#high` -> `provider/model`).
fn base(s: &EngineSpec) -> EngineSpec {
    match s {
        EngineSpec::Opencode(Some(m)) => EngineSpec::Opencode(Some(m.split('#').next().unwrap_or(m).to_string())),
        o => o.clone(),
    }
}

pub fn same(a: &EngineSpec, b: &EngineSpec) -> bool {
    base(a) == base(b)
}

/// Nastepny silnik z lancucha po `current` (z zawinieciem), z pominieciem juz probowanych w tej turze.
pub fn next(chain: &[EngineSpec], current: &EngineSpec, tried: &[EngineSpec]) -> Option<EngineSpec> {
    let start = chain.iter().position(|s| same(s, current)).map_or(0, |i| i + 1);
    chain[start.min(chain.len())..]
        .iter()
        .chain(chain[..start.min(chain.len())].iter())
        .find(|s| !same(s, current) && !tried.iter().any(|t| same(t, s)))
        .cloned()
}

/// Obserwacja narzedzi w trakcie tury: wykrywa zapetlenie (seria bledow albo ten sam blad 3 razy).
#[derive(Default, Debug)]
pub struct Watch {
    streak: usize,
    same: HashMap<String, usize>,
    counted: HashSet<String>,
    /// ostatnie bledy (narzedzi i silnika) do przekazania nastepnemu silnikowi
    pub errors: Vec<String>,
}

/// Chipy orkiestracji (nie sa narzedziami agenta).
const NOT_TOOLS: [&str; 5] = ["subagent", "ask", "planer", "recenzent", "fallback"];

fn tail(s: &str, n: usize) -> String {
    let s = s.trim();
    if s.chars().count() <= n {
        s.to_string()
    } else {
        format!("{}…", s.chars().take(n).collect::<String>())
    }
}

impl Watch {
    pub fn error(&mut self, e: &str) {
        self.push(tail(e, 240));
    }

    fn push(&mut self, line: String) {
        if self.errors.last() != Some(&line) {
            self.errors.push(line);
        }
        if self.errors.len() > 6 {
            self.errors.remove(0);
        }
    }

    /// Wynik narzedzia; `sig` = komenda / plik. Zwraca powod, gdy AI sie zapetla.
    pub fn tool(&mut self, id: &str, name: &str, status: &str, sig: &str, out: &str, limit: usize) -> Option<String> {
        if !matches!(status, "completed" | "error") || NOT_TOOLS.contains(&name) {
            return None;
        }
        // zdarzenia narzedzia przychodza wielokrotnie (postep) - liczymy tylko wynik koncowy
        if !id.is_empty() && !self.counted.insert(id.to_string()) {
            return None;
        }
        if status == "completed" {
            self.streak = 0;
            return None;
        }
        self.streak += 1;
        let first = out.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
        self.push(format!("{name} `{}`: {}", tail(sig, 120), tail(first, 160)));
        let n = self.same.entry(format!("{name}\u{1}{sig}\u{1}{first}")).or_default();
        *n += 1;
        if *n >= 3 {
            return Some(format!("ta sama komenda z tym samym bledem 3 razy ({name} `{}`)", tail(sig, 60)));
        }
        (limit > 0 && self.streak >= limit).then(|| format!("{} nieudanych narzedzi z rzedu", self.streak))
    }
}

/// Komenda / plik narzedzia (do porownywania powtorzen).
pub fn tool_sig(input: &serde_json::Value) -> String {
    for k in ["command", "filePath", "path", "pattern", "url"] {
        if let Some(s) = input.get(k).and_then(|v| v.as_str()) {
            return s.to_string();
        }
    }
    tail(&input.to_string(), 200)
}

/// Wiadomosc przekazania dla nastepnego silnika.
pub fn handoff(from: &str, reason: &str, errors: &[String]) -> String {
    let mut s = format!("[PRZEKAZANIE OD OCTOCODE] Poprzedni silnik ({from}) nie poradzil sobie: {reason}.\n");
    if !errors.is_empty() {
        s.push_str("Ostatnie bledy:\n");
        for e in errors {
            s.push_str(&format!("- {e}\n"));
        }
    }
    s.push_str("Przejmij zadanie: sprawdz stan (pliki, wyniki), nie powtarzaj tego, co nie dzialalo, i dokoncz prace.");
    s
}

/// Skrot rozmowy dla silnika innego rodzaju (nie zna historii): od konca, w limicie znakow.
pub fn transcript(msgs: &[(bool, String)], budget: usize) -> String {
    let mut out: Vec<String> = Vec::new();
    let mut used = 0;
    for (user, text) in msgs.iter().rev() {
        let t = text.trim();
        if t.is_empty() {
            continue;
        }
        let line = format!("{}: {}", if *user { "Uzytkownik" } else { "Asystent" }, tail(t, 1500));
        if used + line.len() > budget && !out.is_empty() {
            break;
        }
        used += line.len();
        out.push(line);
    }
    out.reverse();
    out.join("\n\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn oc(m: &str) -> EngineSpec {
        EngineSpec::Opencode(Some(m.into()))
    }

    #[test]
    fn hopeless_errors_skip_retries() {
        assert!(hopeless("Free usage limit reached. Connect a provider or subscribe"));
        assert!(hopeless("429 Too Many Requests"));
        assert!(hopeless("ProviderModelNotFoundError: model not found"));
        assert!(!hopeless("socket hang up"));
        assert!(!hopeless("timeout"));
    }

    #[test]
    fn chain_moves_forward_wraps_and_skips_tried() {
        let chain = vec![oc("opencode/a"), oc("opencode/b"), EngineSpec::Web("qwen".into())];
        // wariant nie przeszkadza w odnalezieniu sie w lancuchu
        assert_eq!(next(&chain, &oc("opencode/a#high"), &[]), Some(oc("opencode/b")));
        assert_eq!(next(&chain, &EngineSpec::Web("qwen".into()), &[]), Some(oc("opencode/a")));
        // spoza lancucha: od poczatku
        assert_eq!(next(&chain, &oc("opencode/x"), &[]), Some(oc("opencode/a")));
        // zawiniecie z pominieciem juz probowanych w tej turze
        let tried = vec![oc("opencode/b"), EngineSpec::Web("qwen".into())];
        assert_eq!(next(&chain, &EngineSpec::Web("qwen".into()), &tried), Some(oc("opencode/a")));
        let all = vec![oc("opencode/a"), oc("opencode/b"), EngineSpec::Web("qwen".into())];
        assert_eq!(next(&chain, &oc("opencode/a"), &all), None);
        assert_eq!(next(&[], &oc("opencode/a"), &[]), None);
    }

    #[test]
    fn watch_detects_streaks_and_repeats() {
        let mut w = Watch::default();
        // postep i wynik tego samego wywolania licza sie raz; sukces zeruje serie
        assert_eq!(w.tool("1", "bash", "running", "make", "", 3), None);
        assert_eq!(w.tool("1", "bash", "error", "make", "blad 1", 3), None);
        assert_eq!(w.tool("1", "bash", "error", "make", "blad 1", 3), None);
        assert_eq!(w.tool("2", "bash", "completed", "ls", "a", 3), None);
        assert_eq!(w.tool("3", "bash", "error", "cargo build", "e1", 3), None);
        assert_eq!(w.tool("4", "read", "error", "x.rs", "brak", 3), None);
        assert_eq!(w.tool("5", "subagent", "error", "", "", 3), None, "chipy orkiestracji sie nie licza");
        assert_eq!(w.tool("6", "edit", "error", "y.rs", "nie pasuje", 3).as_deref(), Some("3 nieudanych narzedzi z rzedu"));
        // ten sam blad tej samej komendy 3 razy, mimo sukcesow pomiedzy
        let mut w = Watch::default();
        for i in 0..2 {
            assert_eq!(w.tool(&format!("e{i}"), "bash", "error", "npm test", "FAIL x", 0), None);
            w.tool(&format!("ok{i}"), "bash", "completed", "ls", "", 0);
        }
        let r = w.tool("e2", "bash", "error", "npm test", "FAIL x", 0).unwrap();
        assert!(r.contains("3 razy") && r.contains("npm test"), "{r}");
        assert_eq!(w.errors.len(), 1, "powtorzony blad zapisany raz: {:?}", w.errors);
    }

    #[test]
    fn handoff_and_transcript() {
        let h = handoff("opencode/a", "3 nieudanych narzedzi z rzedu", &["bash `make`: blad".into()]);
        assert!(h.contains("opencode/a") && h.contains("- bash `make`: blad") && h.contains("Przejmij zadanie"));
        let msgs = vec![(true, "zrob A".to_string()), (false, "robie A".into()), (true, "".into()), (false, "x".repeat(5000))];
        let t = transcript(&msgs, 1520);
        assert!(t.starts_with("Asystent: xxx") && !t.contains("zrob A"), "od konca, w limicie");
        let t = transcript(&msgs, 10_000);
        assert!(t.starts_with("Uzytkownik: zrob A\n\nAsystent: robie A"), "{t}");
    }
}
