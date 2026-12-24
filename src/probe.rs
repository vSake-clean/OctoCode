//! Test stron i OpenCode. „Sprawdź karty” czyta tylko to, co most już wie. „Próbne pytanie” wysyła
//! jedną krótką wiadomość w nowym czacie i sprawdza, czy odpowiedź wróciła cała.

use crate::engine::{now_secs, RunHandle};
use crate::{desktop, util, web, OctoApp};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

/// Limit czasu jednego pytania; testy go skracają.
fn limit() -> Duration {
    Duration::from_secs(std::env::var("OCTOCODE_PROBE_SECS").ok().and_then(|s| s.parse().ok()).unwrap_or(60))
}

/// Wynik: ok | notab | noinput | limit | silent | partial | busy | error.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct Mark {
    state: String,
    ms: Option<u64>,
    at: i64,
    detail: String,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct Row {
    card: Option<Mark>,
    ask: Option<Mark>,
}

#[derive(Default)]
struct Inner {
    rows: BTreeMap<String, Row>,
    /// trwający test: silnik -> czy już pytany
    now: BTreeMap<String, bool>,
}

#[derive(Clone, Default)]
pub struct Probe {
    st: Arc<Mutex<Inner>>,
    halt: Arc<AtomicBool>,
}

fn file() -> PathBuf {
    util::state_path().join("site-test.json")
}

fn mark(state: &str, detail: impl Into<String>) -> Mark {
    Mark { state: state.into(), ms: None, at: now_secs(), detail: detail.into() }
}

fn names() -> impl Iterator<Item = (&'static str, &'static str)> {
    std::iter::once(("opencode", "OpenCode")).chain(web::SITES.iter().map(|s| (s.key, s.name)))
}

fn clip(s: &str, n: usize) -> String {
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if s.chars().count() > n { s.chars().take(n).collect::<String>() + "…" } else { s }
}

/// Opis błędu bez diagnostyki strony, którą dokleja rozszerzenie.
fn plain(e: &str) -> &str {
    e.split(" [diagnostyka").next().unwrap_or(e)
}

fn has(text: &str, words: &[&str]) -> bool {
    let t = text.to_lowercase();
    words.iter().any(|w| t.contains(w))
}

const LIMIT: [&str; 7] = ["limit", "quota", "too many requests", "too frequent", "429", "insufficient", "billing"];

/// Stan strony z opisu błędu. Komunikat o ciszy sam wymienia „limit” i „logowanie”, więc idzie pierwszy.
fn classify(e: &str) -> &'static str {
    let e = plain(e);
    if has(e, &["nie wykry", "brak odpowiedzi", "timeout", "timed out"]) {
        "silent"
    } else if has(e, &LIMIT) {
        "limit"
    } else if has(e, &["zalogow", "pola tekstowego", "pola do pisania", "unauthorized", "api key"]) {
        "noinput"
    } else {
        "error"
    }
}

/// Konkretna rada do wyniku. `home` to adres strony albo None dla OpenCode.
fn tip(m: &Mark, home: Option<&str>) -> String {
    let d = &m.detail;
    let with = |label: &str| if d.is_empty() { String::new() } else { format!(" {label} {d}") };
    match (m.state.as_str(), home) {
        ("ok", _) => String::new(),
        ("busy", _) => "Trwa tu inna praca, więc nic nie wysłano. Powtórz, gdy się skończy.".into(),
        ("notab", Some(h)) => format!("Otwórz {h} w Firefoksie i zaloguj się."),
        ("noinput", Some(h)) => format!("Zaloguj się na {h} albo zamknij okienko, które zasłania pole.{}", with("Strona pokazuje:")),
        ("limit", Some(_)) => "Skończył się limit wiadomości. Poczekaj na odnowienie albo wybierz inny silnik.".into(),
        ("partial", Some(h)) => format!("Odpowiedź przyszła ucięta albo inna.{} Przeładuj kartę {h} i spróbuj jeszcze raz.", with("Treść:")),
        ("silent", Some(h)) => format!("Przeładuj kartę {h}. Jeśli dalej milczy, odśwież rozszerzenie w about:debugging."),
        (_, Some(h)) => format!("Przeładuj kartę {h}, a potem odśwież rozszerzenie w about:debugging.{}", with("Błąd:")),
        ("limit", None) => format!("Skończył się limit modelu. Wybierz inny model OpenCode albo poczekaj.{}", with("Błąd:")),
        ("noinput", None) => "Zaloguj się w terminalu: opencode auth login".into(),
        ("silent", None) => "Model nie odpisał na czas. Wybierz inny model OpenCode.".into(),
        ("partial", None) => format!("Model odpisał coś innego.{} Spróbuj innego modelu.", with("Treść:")),
        (_, None) => format!("Sprawdź w terminalu: opencode models{}", with("· Błąd:")),
    }
}

impl Probe {
    pub fn load() -> Self {
        let p = Probe::default();
        let rows = std::fs::read_to_string(file()).ok().and_then(|t| serde_json::from_str(&t).ok());
        p.lock().rows = rows.unwrap_or_default();
        p
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.st.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn save(g: &Inner) {
        let tmp = file().with_extension("tmp");
        let _ = std::fs::create_dir_all(util::state_path());
        if serde_json::to_vec_pretty(&g.rows).is_ok_and(|v| std::fs::write(&tmp, v).is_ok()) {
            let _ = std::fs::rename(tmp, file());
        }
    }

    pub fn running(&self) -> bool {
        !self.lock().now.is_empty()
    }

    pub fn stop(&self) {
        self.halt.store(true, Ordering::SeqCst);
    }

    /// Stan kart z mostu. Nic nie wysyła i nie otwiera kart.
    pub fn cards(&self) {
        let b = web::bridge();
        let mut g = self.lock();
        for s in &web::SITES {
            let (state, note) = b.card(s.key);
            g.rows.entry(s.key.into()).or_default().card = Some(mark(state, note));
        }
        Self::save(&g);
    }

    /// Próbne pytanie do wybranych silników: po jednym naraz.
    pub fn ask(&self, keys: &[&str], model: &str) -> Result<(), String> {
        let list: Vec<String> = names().map(|(k, _)| k).filter(|k| keys.contains(k)).map(String::from).collect();
        if list.is_empty() {
            return Err("Zaznacz, co mam sprawdzić".into());
        }
        let mut g = self.lock();
        if !g.now.is_empty() {
            return Err("Test stron już trwa".into());
        }
        self.halt.store(false, Ordering::SeqCst);
        g.now = list.iter().map(|k| (k.clone(), false)).collect();
        let (me, model) = (self.clone(), model.to_string());
        thread::spawn(move || {
            for key in list {
                let halted = me.halt.load(Ordering::SeqCst);
                if !halted {
                    me.lock().now.insert(key.clone(), true);
                }
                let res = if halted { None } else { me.one(&key, &model) };
                let mut g = me.lock();
                if let Some(m) = res {
                    g.rows.entry(key.clone()).or_default().ask = Some(m);
                    Self::save(&g);
                }
                g.now.remove(&key);
            }
        });
        Ok(())
    }

    /// Jedno pytanie. None = przerwane, wtedy zostaje poprzedni wynik.
    fn one(&self, key: &str, model: &str) -> Option<Mark> {
        let b = web::bridge();
        let web = web::is_web(key);
        if web {
            if let Some(e) = b.error() {
                return Some(mark("error", e));
            }
            // bez rozszerzenia silnik sam otwierałby przeglądarkę
            if !b.connected() {
                return Some(mark("notab", ""));
            }
            if b.busy(key) {
                return Some(mark("busy", ""));
            }
            if let ("noinput", note) = b.card(key) {
                return Some(mark("noinput", note));
            }
        }
        // osobna karta w tle, więc rozmowy i karta użytkownika zostają nietknięte
        let chan = web.then(|| b.acquire(key, "sub"));
        let had_tab = chan.as_deref().is_some_and(|c| b.tab_alive(c));
        let engine = if web || model.trim().is_empty() { key } else { model }.to_string();
        // kod na końcu słowa pokazuje, że odpowiedź jest cała i dotyczy tego pytania
        let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.subsec_nanos()) % 9000 + 1000;
        let word = format!("OK{nonce}KONIEC");
        let text = format!("To test połączenia. Odpowiedz jednym słowem, bez niczego więcej: {word}");
        let (h, (tx, rx)) = (RunHandle::default(), channel());
        let start = Instant::now();
        {
            let (h, chan) = (h.clone(), chan.clone());
            thread::spawn(move || tx.send(desktop::plugin_ask(&engine, chan.as_deref(), text, &h)));
        }
        let mut cut = "";
        let reply = loop {
            match rx.recv_timeout(Duration::from_millis(150)) {
                Ok(r) => break r,
                Err(RecvTimeoutError::Disconnected) => break Err("silnik przerwał pracę".into()),
                Err(RecvTimeoutError::Timeout) => {}
            }
            if !cut.is_empty() {
                continue;
            }
            cut = if self.halt.load(Ordering::SeqCst) {
                "stop"
            } else if web && b.limited_since(key, start) {
                "limit"
            } else if chan.as_deref().and_then(|c| b.no_input_for(c)).is_some_and(|d| d > limit() / 3) {
                "noinput"
            } else if start.elapsed() >= limit() {
                "silent"
            } else {
                ""
            };
            if !cut.is_empty() {
                h.stop();
            }
        };
        let ms = start.elapsed().as_millis() as u64;
        let done = match (cut, reply) {
            ("stop", _) => None,
            ("silent", _) if chan.as_deref().is_some_and(|c| !b.tab_alive(c)) => Some(mark("notab", "")),
            ("noinput", _) => Some(mark("noinput", b.card(key).1)),
            ("limit" | "silent", _) => Some(mark(cut, "")),
            (_, Ok(t)) => {
                let bare: String = t.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
                let state = if bare.to_uppercase().contains(&word) {
                    "ok"
                } else if t.trim().is_empty() {
                    "silent"
                } else if has(&t, &LIMIT) {
                    "limit"
                } else {
                    "partial"
                };
                Some(Mark { ms: Some(ms), ..mark(state, if state == "partial" { clip(&t, 80) } else { String::new() }) })
            }
            (_, Err(e)) => Some(mark(classify(&e), clip(plain(&e), 160))),
        };
        if let Some(c) = &chan {
            // kartę otwartą na czas testu zamykamy, chyba że trzeba się w niej zalogować
            b.free(c, !had_tab && done.as_ref().is_none_or(|m| m.state != "noinput"));
        }
        done
    }

    /// Dane dla okna. Stan OpenCode wynika z listy modeli, którą podało CLI.
    pub fn view(&self, models: usize) -> Value {
        let b = web::bridge();
        let g = self.lock();
        let note = match b.error() {
            Some(e) => e,
            None if !b.connected() => "Rozszerzenie Firefoksa się nie zgłasza. Otwórz Firefoksa, a jeśli już działa, wczytaj dodatek ponownie w about:debugging.".into(),
            None => String::new(),
        };
        let rows: Vec<Value> = names()
            .map(|(key, name)| {
                let mut r = g.rows.get(key).cloned().unwrap_or_default();
                let home = web::site(key).map(|s| b.home_url(s));
                if home.is_none() {
                    r.card = Some(Mark { at: 0, ..mark(if models > 0 { "ok" } else { "error" }, "") });
                }
                let show = |m: Option<Mark>| m.map(|m| json!({"state": m.state, "ms": m.ms, "at": m.at, "tip": tip(&m, home.as_deref())}));
                json!({"key": key, "name": name, "now": g.now.get(key).map(|on| if *on { "running" } else { "queued" }), "card": show(r.card), "ask": show(r.ask)})
            })
            .collect();
        json!({"note": note, "running": !g.now.is_empty(), "stopping": !g.now.is_empty() && self.halt.load(Ordering::SeqCst), "rows": rows})
    }
}

fn label(state: &str) -> &'static str {
    match state {
        "ok" => "działa",
        "notab" => "brak karty",
        "noinput" => "niezalogowany lub brak pola",
        "limit" => "limit",
        "silent" => "nie odpowiada",
        "partial" => "odpowiedź niepełna",
        "busy" => "zajęta",
        _ => "błąd",
    }
}

impl OctoApp {
    pub(crate) fn probe_cards(&mut self) {
        if self.models.is_empty() {
            self.refresh_sessions();
        }
        self.probe.cards();
    }

    /// /test-stron [wyslij [tak] | stop]
    pub(crate) fn probe_cmd(&mut self, arg: &str) {
        let arg = arg.to_lowercase();
        self.probe_cards();
        let v = self.probe.view(self.models.len());
        let rows = v["rows"].as_array().cloned().unwrap_or_default();
        let ready: Vec<&str> = rows.iter().filter(|r| r["card"]["state"] == "ok").filter_map(|r| r["key"].as_str()).collect();
        let msg = match arg.split_whitespace().collect::<Vec<_>>().as_slice() {
            [] => {
                let part = |r: &Value| {
                    let ask = r["ask"]["state"].as_str().map(|s| format!(" (pytanie: {})", label(s))).unwrap_or_default();
                    let card = r["card"]["state"].as_str().unwrap_or("");
                    format!("{}: {}{ask}", r["name"].as_str().unwrap_or(""), if card == "ok" { "gotowe" } else { label(card) })
                };
                format!("{} · próbne pytanie: /test-stron wyslij", rows.iter().map(part).collect::<Vec<_>>().join(" · "))
            }
            ["stop"] => {
                self.probe.stop();
                "przerywam test stron".into()
            }
            ["wyslij" | "wyślij"] if ready.is_empty() => "żaden silnik nie jest gotowy: otwórz strony w Firefoksie".into(),
            ["wyslij" | "wyślij"] => format!("to zużyje po jednej wiadomości z limitu konta: {}. Potwierdź: /test-stron wyslij tak", ready.join(", ")),
            ["wyslij" | "wyślij", "tak"] => match self.probe.ask(&ready, &self.cur().model) {
                Ok(()) => "wysyłam próbne pytanie, wyniki pokaże /test-stron".into(),
                Err(e) => e,
            },
            _ => "użycie: /test-stron [wyslij|stop]".into(),
        };
        self.say(msg);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_become_states_with_advice() {
        for (e, state) in [
            ("Nie wykryłem odpowiedzi Qwen (120 s). Sprawdź, czy wiadomość poszła i czy strona nie czeka na coś (logowanie, limit). [diagnostyka qwen: limit]", "silent"),
            ("DeepSeek: strona prosi o zalogowanie (https://chat.deepseek.com). Zaloguj się w tej karcie", "noinput"),
            ("Nie znaleziono pola tekstowego Kimi albo wiadomość nie chciała się wysłać (zalogowany?) [diagnostyka kimi v1.15: /, 429]", "noinput"),
            ("Z.ai: limit wiadomosci (za czesto) - za duzo prob.", "limit"),
            ("Free usage limit reached", "limit"),
            ("Qwen: blad rozszerzenia: TypeError", "error"),
        ] {
            assert_eq!(classify(e), state, "{e}");
        }
        let home = Some("https://chat.qwen.ai/");
        for s in ["notab", "noinput", "silent", "partial", "error"] {
            assert!(tip(&mark(s, ""), home).contains("https://chat.qwen.ai/"), "{s}");
        }
        assert!(tip(&mark("noinput", "Zaloguj"), home).contains("Strona pokazuje: Zaloguj"));
        assert!(tip(&mark("ok", ""), home).is_empty());
        assert!(tip(&mark("noinput", ""), None).contains("opencode auth login"));
        assert!(!plain("a [diagnostyka b]").contains("diagnostyka"));
    }
}
