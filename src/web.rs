//! Silniki web: czaty AI w przegladarce (DeepSeek, Qwen, Z.ai, ChatGPT, Kimi), bez API i tokenow.
//!
//! OctoCode wystawia lokalny most HTTP (127.0.0.1:8767). Rozszerzenie Firefoksa
//! (OctoCode Web Agent, katalog extension/) pyta go o wiadomosci (/poll), wpisuje je w czat
//! strony i odsyla odpowiedzi (/reply). Komendy z blokow ```bash wykonuje OctoCode (poza agentem
//! `plan` - tam komendy sa tylko pokazywane). Wynik wraca do czatu jako [WYNIK].
//!
//! Zabezpieczenie zamiast tokena: most przyjmuje wylacznie POST-y z naglowkiem
//! Origin rozszerzenia (moz-extension://...). Zadna strona www nie moze go podrobic.

use crate::engine::{Engine, RunHandle};
use crate::memory;
use crate::orchestra::{self, Deleg, EngineSpec};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::mpsc::Sender;
#[cfg(test)]
use std::sync::mpsc::channel;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

/// W testach inny port - prawdziwe rozszerzenie Firefoksa odpytuje 8767 i podbieralo by zadania.
const PORT: u16 = if cfg!(test) { 18767 } else { 8767 };

/// Port mostu: OCTOCODE_PORT pozwala uruchomic druga instancje (np. do testow UI) bez zabierania
/// portu, ktory odpytuje rozszerzenie.
fn port() -> u16 {
    std::env::var("OCTOCODE_PORT").ok().and_then(|p| p.parse().ok()).filter(|_| !cfg!(test)).unwrap_or(PORT)
}
/// Po tylu znakach ruchu w czacie (wiadomosci + odpowiedzi) wysylamy prompt agenta jeszcze raz -
/// strony obcinaja poczatek dlugiej rozmowy i model zapomina instrukcje.
pub const REPRIME_CHARS: usize = 40_000;
const CMD_TIMEOUT: Duration = Duration::from_secs(60);
const MAX_OUT: usize = 8000;

// ============================== STRONY ==============================

/// Strona czatu obslugiwana przez rozszerzenie (adapter w extension/content/sites/<key>.js).
pub struct Site {
    /// klucz silnika i strony w kanalach ("qwen" -> kanaly "qwen:main", "qwen:c1"...)
    pub key: &'static str,
    pub name: &'static str,
    /// krotki znacznik w panelu bocznym
    pub tag: &'static str,
    /// adres nowego czatu
    pub home: &'static str,
    /// poczatki adresow zapisanych czatow (tylko na takie rozszerzenie moze wrocic)
    chat_prefixes: &'static [&'static str],
    /// domeny tej samej aplikacji (logowanie jest osobne dla kazdej, np. kimi.com i kimi.ai)
    origins: &'static [&'static str],
}

pub const SITES: [Site; 7] = [
    Site {
        key: "deepseek",
        name: "DeepSeek",
        tag: "ds",
        home: "https://chat.deepseek.com/",
        chat_prefixes: &["https://chat.deepseek.com/a/chat/s/"],
        origins: &["https://chat.deepseek.com"],
    },
    Site {
        key: "qwen",
        name: "Qwen",
        tag: "qwen",
        home: "https://chat.qwen.ai/",
        chat_prefixes: &["https://chat.qwen.ai/c/"],
        origins: &["https://chat.qwen.ai"],
    },
    Site {
        key: "zai",
        name: "Z.ai",
        tag: "z.ai",
        home: "https://chat.z.ai/",
        chat_prefixes: &["https://chat.z.ai/c/"],
        origins: &["https://chat.z.ai"],
    },
    Site {
        key: "chatgpt",
        name: "ChatGPT",
        tag: "gpt",
        home: "https://chatgpt.com/",
        chat_prefixes: &["https://chatgpt.com/c/", "https://chatgpt.com/g/"],
        origins: &["https://chatgpt.com"],
    },
    Site {
        key: "claude", name: "Claude", tag: "cl",
        home: "https://claude.ai/new",
        chat_prefixes: &["https://claude.ai/chat/"], origins: &["https://claude.ai"],
    },
    Site {
        key: "gemini", name: "Gemini", tag: "gem",
        home: "https://gemini.google.com/app",
        chat_prefixes: &["https://gemini.google.com/app/"], origins: &["https://gemini.google.com"],
    },
    Site {
        key: "kimi",
        name: "Kimi",
        tag: "kimi",
        home: "https://www.kimi.com/",
        chat_prefixes: &[
            "https://www.kimi.com/chat/",
            "https://kimi.com/chat/",
            "https://www.kimi.ai/chat/",
            "https://kimi.ai/chat/",
        ],
        origins: &["https://www.kimi.com", "https://kimi.com", "https://www.kimi.ai", "https://kimi.ai"],
    },
];

/// Strona o danym kluczu (= nazwie silnika).
pub fn site(key: &str) -> Option<&'static Site> {
    SITES.iter().find(|s| s.key == key)
}

/// Czy silnik to czat w przegladarce.
pub fn is_web(engine: &str) -> bool {
    site(engine).is_some()
}

/// Strona kanalu "<site>:<nazwa>".
pub fn chan_site(chan: &str) -> &str {
    chan.split_once(':').map_or("deepseek", |(s, _)| s)
}

/// Nazwa kanalu bez strony ("main", "c1", "sub2").
fn chan_name(chan: &str) -> &str {
    chan.split_once(':').map_or(chan, |(_, n)| n)
}

// ============================== MOST (HTTP) ==============================

#[derive(Clone)]
struct Job {
    id: u64,
    text: String,
    new_chat: bool,
    /// adres czatu strony, na ktory rozszerzenie ma przejsc przed wyslaniem (kontynuacja rozmowy)
    goto: Option<String>,
    /// zalaczniki do wgrania do czatu: [{name, mime, b64}]
    files: Vec<Value>,
    /// myslenie na stronie (DeepThink itp.): None = jak ustawione na stronie
    thinking: Option<bool>,
    /// nic nie wysylaj, tylko odczytaj jeszcze raz ostatnia odpowiedz (poprzednia byla urwana)
    reread: bool,
}

#[derive(Clone, Default)]
struct Reply {
    text: String,
    done: bool,
    error: Option<String>,
    /// adres strony, z ktorej przyszla odpowiedz
    url: Option<String>,
    rev: u64,
}

/// Kanaly "<site>:<nazwa>": nazwa "main" (pierwsza rozmowa na stronie), "c1".."c50" (kolejne
/// rozmowy prowadzone naraz) i "sub1".."sub50" (karty subagentow). Kazda karta odpytuje most
/// jako jeden kanal i dostaje tylko jego zadania.
#[derive(Default)]
struct State {
    next_id: u64,
    pending: HashMap<String, Job>,
    inflight: HashMap<String, Job>,
    replies: HashMap<u64, Reply>,
    last_id: HashMap<String, u64>,
    cancelled: HashSet<u64>,
    last_poll: HashMap<String, Instant>,
    /// kiedy ostatnio poprosilismy rozszerzenie o otwarcie karty dla kanalu
    spawned: HashMap<String, Instant>,
    /// karty subagentow do zamkniecia (zamknie je rozszerzenie przy najblizszym /poll)
    release: HashSet<String>,
    /// pacing zadan subagentow osobno dla kazdej strony (np. DeepSeek "Messages too frequent"):
    /// odstep miedzy kolejnymi zadaniami; rozszerzenie zglasza limit (/ratelimit), odstep rosnie
    gap_ms: HashMap<String, u64>,
    last_dispatch: HashMap<String, Instant>,
    /// pierwszy kontakt z rozszerzeniem (karty "main" otwieramy dopiero, gdy wiadomo, ze ich nie ma)
    first_contact: Option<Instant>,
    /// kanaly przydzielone rozmowom i subagentom (zeby dwie prace nie dzielily jednej karty)
    in_use: HashSet<String>,
    /// domena, pod ktora uzytkownik korzysta ze strony (site -> "https://www.kimi.ai"); nowe karty
    /// otwieramy pod nia, bo logowanie jest osobne dla kazdej domeny
    origins: HashMap<String, String>,
    /// ostatni /tabs z tla rozszerzenia (Firefox z rozszerzeniem dziala, nawet bez kart czatow)
    error: Option<String>,
    ext_seen: Option<Instant>,
    /// karty otwarte, ale bez pola do pisania (logowanie, okienko): kanal -> (od kiedy, ostatni ping)
    no_input: HashMap<String, (Instant, Instant)>,
    /// co karta bez pola pokazuje zamiast niego (opis z rozszerzenia)
    notes: HashMap<String, String>,
    /// kiedy karta ostatnio zglosila, ze strona pracuje (dlugie myslenie bez tekstu)
    working: HashMap<String, Instant>,
    /// karty z polem do pisania: kanal -> ostatni kontakt
    ready: HashMap<String, Instant>,
    /// kiedy strona ostatnio zglosila limit (udana odpowiedz to kasuje)
    limited: HashMap<String, Instant>,
    /// ile prac (rozmow, subagentow, pytan) trwa teraz na stronie
    runs: HashMap<&'static str, usize>,
}

/// Praca na stronie; liczy sie do konca zakresu, takze miedzy krokami agenta.
struct Working(Arc<Bridge>, &'static str);

impl Drop for Working {
    fn drop(&mut self) {
        if let Some(n) = self.0.lock().runs.get_mut(self.1) {
            *n -= 1;
        }
    }
}

/// Po tylu sekundach od pierwszego kontaktu wiadomo, ze karty, ktore mialy sie odezwac, juz to
/// zrobily (karty ponawiaja /poll co 3 s, zajete wysylaja /ping co 10 s).
const SETTLE: Duration = if cfg!(test) { Duration::from_secs(1) } else { Duration::from_secs(12) };

/// Plik z zapamietanymi domenami stron.
fn origins_file() -> PathBuf {
    crate::util::state_path().join("sites.json")
}

/// Domena z adresu ("https://www.kimi.ai/chat/1" -> "https://www.kimi.ai").
fn origin_of(url: &str) -> Option<String> {
    let (scheme, rest) = url.split_once("://")?;
    let host = rest.split(['/', '?', '#']).next()?;
    (!host.is_empty()).then(|| format!("{scheme}://{host}"))
}

#[derive(Default)]
pub struct Bridge {
    st: Mutex<State>,
    cv: Condvar,
}

static BRIDGE: OnceLock<Arc<Bridge>> = OnceLock::new();

/// Zwraca globalny most; przy pierwszym wywolaniu startuje serwer.
pub fn bridge() -> Arc<Bridge> {
    BRIDGE
        .get_or_init(|| {
            let b = Arc::new(Bridge::default());
            if !cfg!(test) {
                if let Ok(t) = std::fs::read_to_string(origins_file()) {
                    let m: HashMap<String, String> = serde_json::from_str(&t).unwrap_or_default();
                    b.lock().origins = m
                        .into_iter()
                        .filter(|(k, o)| site(k).is_some_and(|s| s.origins.contains(&o.as_str())))
                        .collect();
                }
            }
            let bb = b.clone();
            thread::spawn(move || serve(bb));
            b
        })
        .clone()
}

/// Podstawowy odstep miedzy zadaniami subagentow wydawanymi kartom (w testach krotki).
const BASE_GAP_MS: u64 = if cfg!(test) { 20 } else { 2500 };
const MAX_GAP_MS: u64 = 30_000;

/// Numer nazwy kanalu "c<N>" / "sub<N>" (1..=MAX_AGENTS, bez zer wiodacych).
fn chan_num(c: &str, prefix: &str) -> Option<usize> {
    let n = c.strip_prefix(prefix)?;
    if n.is_empty() || n.len() > 2 || n.starts_with('0') || !n.chars().all(|ch| ch.is_ascii_digit()) {
        return None;
    }
    n.parse::<usize>().ok().filter(|n| (1..=MAX_AGENTS).contains(n))
}

/// Dozwolone nazwy kanalow (bez strony).
fn valid_name(n: &str) -> bool {
    n == "main" || chan_num(n, "c").is_some() || chan_num(n, "sub").is_some()
}

/// Pelny kanal "<site>:<nazwa>" ze znana strona i poprawna nazwa.
fn valid_chan(c: &str) -> bool {
    c.split_once(':').map_or(false, |(s, n)| site(s).is_some() && valid_name(n))
}

/// Kanal z zapytania rozszerzenia. Stare rozszerzenie (v0.10) wysyla same nazwy - to DeepSeek;
/// cokolwiek niepoprawnego to "deepseek:main".
fn norm_chan(c: Option<&str>) -> String {
    match c {
        Some(c) if valid_chan(c) => c.to_string(),
        Some(n) if valid_name(n) => format!("deepseek:{n}"),
        _ => "deepseek:main".to_string(),
    }
}

impl Bridge {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.st.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Rozszerzenie zyje (heartbeat z karty).
    fn touch(&self, chan: &str) {
        let mut g = self.lock();
        g.last_poll.insert(chan.to_string(), Instant::now());
        g.first_contact.get_or_insert_with(Instant::now);
    }

    /// Czy rozszerzenie odpytywalo most / wyslalo ping w ostatnich 30 s (z dowolnej strony).
    pub fn error(&self) -> Option<String> { self.lock().error.clone() }

    pub fn connected(&self) -> bool {
        let g = self.lock();
        g.ext_seen.is_some_and(|t| t.elapsed() < Duration::from_secs(30))
            || g.last_poll.values().any(|t| t.elapsed() < Duration::from_secs(30))
    }

    /// Adres nowego czatu strony pod domena, ktorej uzywa uzytkownik.
    pub fn home_url(&self, s: &Site) -> String {
        if s.origins.len() == 1 { return s.home.to_owned(); }
        self.lock().origins.get(s.key).map_or_else(|| s.home.to_string(), |o| format!("{o}/"))
    }

    /// Zapamietuje domene strony (karta uzytkownika albo udana odpowiedz).
    fn learn_origin(&self, chan: &str, url_or_origin: &str) {
        let Some(s) = site(chan_site(chan)) else { return };
        let Some(o) = origin_of(url_or_origin) else { return };
        if !s.origins.contains(&o.as_str()) {
            return;
        }
        let mut g = self.lock();
        if g.origins.get(s.key) == Some(&o) {
            return;
        }
        g.origins.insert(s.key.to_string(), o);
        if !cfg!(test) {
            let _ = std::fs::create_dir_all(crate::util::state_path());
            let _ = std::fs::write(origins_file(), serde_json::to_string_pretty(&g.origins).unwrap_or_default());
        }
    }

    /// Adresy dla kart, o ktore prosimy rozszerzenie.
    fn spawn_urls(&self, chans: &[String]) -> Value {
        let m: serde_json::Map<String, Value> = chans
            .iter()
            .filter_map(|c| site(chan_site(c)).map(|s| (c.clone(), Value::String(self.home_url(s)))))
            .collect();
        Value::Object(m)
    }

    /// Karta kanalu jest otwarta, ale nie ma pola do pisania (ping z content scriptu).
    fn waiting_input(&self, chan: &str) {
        let now = Instant::now();
        self.lock().no_input.entry(chan.to_string()).or_insert((now, now)).1 = now;
    }

    /// Strona wlasnie generuje: karta zglosila to w ostatnich 25 s.
    fn page_working(&self, chan: &str) -> bool {
        self.lock().working.get(chan).is_some_and(|t| t.elapsed() < Duration::from_secs(25))
    }

    /// Co wiadomo o kartach strony bez wysylania czegokolwiek: stan i to, co strona pokazuje zamiast pola.
    pub fn card(&self, site: &str) -> (&'static str, String) {
        let g = self.lock();
        let here = |c: &str| chan_site(c) == site;
        if g.limited.get(site).is_some_and(|t| t.elapsed() < Duration::from_secs(15 * 60)) {
            return ("limit", String::new());
        }
        if g.ready.iter().any(|(c, t)| here(c) && t.elapsed() < Duration::from_secs(30)) {
            return ("ok", String::new());
        }
        match g.no_input.iter().find(|(c, (_, last))| here(c) && last.elapsed() < Duration::from_secs(15)) {
            Some((c, _)) => ("noinput", g.notes.get(c).map(|n| shown_instead(n)).unwrap_or_default()),
            None => ("notab", String::new()),
        }
    }

    /// Na stronie trwa praca (rozmowa, subagent, misja albo plugin).
    pub fn busy(&self, site: &str) -> bool {
        self.lock().runs.get(site).is_some_and(|n| *n > 0)
    }

    /// Strona zglosila limit po chwili `t`.
    pub fn limited_since(&self, site: &str, t: Instant) -> bool {
        self.lock().limited.get(site).is_some_and(|l| *l >= t)
    }

    /// Karta kanalu odzywala sie w ostatnich 30 s.
    pub fn tab_alive(&self, chan: &str) -> bool {
        self.lock().last_poll.get(chan).is_some_and(|t| t.elapsed() < Duration::from_secs(30))
    }

    /// Od jak dawna karta kanalu czeka na pole do pisania (gdy wciaz sie zglasza).
    pub fn no_input_for(&self, chan: &str) -> Option<Duration> {
        let g = self.lock();
        let (first, last) = g.no_input.get(chan)?;
        (last.elapsed() < Duration::from_secs(15)).then(|| first.elapsed())
    }

    /// Czy jest zywa karta danej strony.
    pub fn site_connected(&self, site: &str) -> bool {
        self.lock()
            .last_poll
            .iter()
            .any(|(c, t)| chan_site(c) == site && t.elapsed() < Duration::from_secs(30))
    }

    fn submit(
        &self,
        chan: &str,
        text: String,
        new_chat: bool,
        goto: Option<String>,
        files: Vec<Value>,
        thinking: Option<bool>,
    ) -> u64 {
        let mut g = self.lock();
        g.next_id += 1;
        let id = g.next_id;
        if let Some(old) = g.last_id.insert(chan.to_string(), id) {
            g.replies.remove(&old);
        }
        // karta tego kanalu nie zyje (zamknieta/nigdy nie otwarta): pozwol od razu poprosic o nowa
        if g.last_poll.get(chan).map_or(true, |t| t.elapsed() > Duration::from_secs(30)) {
            g.spawned.remove(chan);
        }
        g.release.remove(chan);
        g.pending.insert(chan.to_string(), Job { id, text, new_chat, goto, files, thinking, reread: false });
        g.inflight.remove(chan);
        self.cv.notify_all();
        id
    }

    /// Prosi karte o ponowny odczyt ostatniej odpowiedzi (bez wysylania niczego na strone).
    fn submit_reread(&self, chan: &str) -> u64 {
        let mut g = self.lock();
        g.next_id += 1;
        let id = g.next_id;
        if let Some(old) = g.last_id.insert(chan.to_string(), id) {
            g.replies.remove(&old);
        }
        g.pending.insert(
            chan.to_string(),
            Job { id, text: String::new(), new_chat: false, goto: None, files: Vec::new(), thinking: None, reread: true },
        );
        g.inflight.remove(chan);
        self.cv.notify_all();
        id
    }

    fn cancel(&self, id: u64) {
        let mut g = self.lock();
        g.cancelled.insert(id);
        g.pending.retain(|_, j| j.id != id);
        g.inflight.retain(|_, j| j.id != id);
        self.cv.notify_all();
    }

    /// Czeka do 300 ms na nowa wersje odpowiedzi na zadanie `id`.
    fn wait_reply(&self, id: u64, seen: u64) -> Option<Reply> {
        let deadline = Instant::now() + Duration::from_millis(300);
        let mut g = self.lock();
        loop {
            if let Some(r) = g.replies.get(&id) {
                if r.rev != seen {
                    return Some(r.clone());
                }
            }
            let now = Instant::now();
            if now >= deadline {
                return None;
            }
            g = self
                .cv
                .wait_timeout(g, deadline - now)
                .unwrap_or_else(|e| e.into_inner())
                .0;
        }
    }

    /// Strona zglosila limit wiadomosci ("Messages too frequent" itp.): zwolnij tempo subagentow na niej.
    fn rate_limited(&self, chan: &str) {
        let mut g = self.lock();
        let site = chan_site(chan).to_string();
        let cur = g.gap_ms.get(&site).copied().unwrap_or(BASE_GAP_MS);
        g.gap_ms.insert(site.clone(), (cur * 2).min(MAX_GAP_MS));
        g.limited.insert(site.clone(), Instant::now());
        g.last_dispatch.insert(site, Instant::now());
        self.cv.notify_all();
    }

    fn gap(&self, g: &State, site: &str) -> u64 {
        g.gap_ms.get(site).copied().unwrap_or(BASE_GAP_MS)
    }

    /// Przydziela wolny kanal na stronie `site`: rozmowie ("c") najpierw "main", potem "c1".."c50";
    /// subagentowi ("sub") "sub1".."sub50". Gdy wszystko zajete - ostatni numer (wspoldzielony).
    pub fn acquire(&self, site: &str, kind: &str) -> String {
        let mut g = self.lock();
        let site = if self::site(site).is_some() { site } else { "deepseek" };
        let prefix = if kind == "sub" { "sub" } else { "c" };
        let mut names: Vec<String> = Vec::new();
        if prefix == "c" {
            names.push(format!("{site}:main"));
        }
        names.extend((1..=MAX_AGENTS).map(|n| format!("{site}:{prefix}{n}")));
        let name = names
            .iter()
            .find(|n| !g.in_use.contains(*n))
            .cloned()
            .unwrap_or_else(|| names.last().unwrap().clone());
        g.in_use.insert(name.clone());
        name
    }

    /// Zwalnia kanal; `close` = zamknij tez jego karte (nigdy karty "main").
    pub fn free(&self, chan: &str, close: bool) {
        let mut g = self.lock();
        g.in_use.remove(chan);
        if close && chan_name(chan) != "main" {
            g.release.insert(chan.to_string());
        }
        self.cv.notify_all();
    }

    /// Long-poll karty (kanalu): czeka do 20 s na zadanie. Zwraca tez kanaly, ktore maja zadanie,
    /// ale nie maja zywej karty (rozszerzenie otworzy ja pod adresem strony z nazwy kanalu).
    fn poll(&self, chan: &str) -> (Option<Job>, Vec<String>, bool) {
        let deadline = Instant::now() + Duration::from_secs(20);
        let site = chan_site(chan).to_string();
        let is_sub = chan_name(chan).starts_with("sub");
        let mut g = self.lock();
        g.first_contact.get_or_insert_with(Instant::now);
        // karta pyta o zadania, wiec ma juz pole do pisania
        g.no_input.remove(chan);
        g.ready.insert(chan.to_string(), Instant::now());
        loop {
            g.last_poll.insert(chan.to_string(), Instant::now());
            if g.pending.contains_key(chan) {
                let gap = Duration::from_millis(self.gap(&g, &site));
                let wait = if is_sub {
                    g.last_dispatch.get(&site).map_or(Duration::ZERO, |t| gap.saturating_sub(t.elapsed()))
                } else {
                    Duration::ZERO
                };
                if wait.is_zero() {
                    let j = g.pending.remove(chan).unwrap();
                    g.inflight.insert(chan.to_string(), j.clone());
                    if is_sub {
                        g.last_dispatch.insert(site.clone(), Instant::now());
                    }
                    return (Some(j), Vec::new(), false);
                }
                // poczekaj na swoja kolej (nie dluzej niz do konca long-polla)
                let until = deadline.min(Instant::now() + wait);
                let now = Instant::now();
                if now < until {
                    g = self.cv.wait_timeout(g, until - now).unwrap_or_else(|e| e.into_inner()).0;
                    continue;
                }
            }
            if g.release.remove(chan) {
                g.last_poll.remove(chan);
                g.ready.remove(chan);
                g.spawned.remove(chan);
                return (None, Vec::new(), true);
            }
            let (stale, later) = Self::take_stale(&mut g, chan);
            if !stale.is_empty() {
                return (None, stale, false);
            }
            let now = Instant::now();
            if now >= deadline {
                return (None, Vec::new(), false);
            }
            let until = later.map_or(deadline, |t| t.min(deadline));
            g = self
                .cv
                .wait_timeout(g, until.saturating_duration_since(now).max(Duration::from_millis(50)))
                .unwrap_or_else(|e| e.into_inner())
                .0;
        }
    }

    /// Kanaly z zadaniem, ale bez zywej karty (rozszerzenie otworzy dla nich karty). Karta "main"
    /// moze byc otwarta przez uzytkownika i zaraz sie odezwac, wiec prosimy o nia dopiero po SETTLE
    /// od pierwszego kontaktu - wtedy drugi wynik mowi, kiedy sprawdzic ponownie.
    fn take_stale(g: &mut State, exclude: &str) -> (Vec<String>, Option<Instant>) {
        let settle_at = g.first_contact.map(|t| t + SETTLE);
        let settled = settle_at.is_some_and(|t| Instant::now() >= t);
        let mut later = None;
        let mut stale = Vec::new();
        for c in g.pending.keys() {
            let alive = g.last_poll.get(c).is_some_and(|t| t.elapsed() < Duration::from_secs(30));
            let asked = g.spawned.get(c).is_some_and(|t| t.elapsed() < Duration::from_secs(120));
            if c == exclude || alive || asked {
                continue;
            }
            if chan_name(c) == "main" && !settled {
                later = settle_at;
                continue;
            }
            stale.push(c.clone());
        }
        for c in &stale {
            g.spawned.insert(c.clone(), Instant::now());
        }
        (stale, later)
    }

    /// Long-poll tla rozszerzenia (/tabs): czeka do 20 s na kanaly, ktore potrzebuja karty. Dzieki
    /// temu karty otwieraja sie takze wtedy, gdy w Firefoksie nie ma zadnej karty czatu.
    fn tabs(&self) -> Vec<String> {
        let deadline = Instant::now() + Duration::from_secs(20);
        let mut g = self.lock();
        g.first_contact.get_or_insert_with(Instant::now);
        loop {
            g.ext_seen = Some(Instant::now());
            let (stale, later) = Self::take_stale(&mut g, "");
            if !stale.is_empty() {
                return stale;
            }
            let now = Instant::now();
            if now >= deadline {
                return Vec::new();
            }
            let until = later.map_or(deadline, |t| t.min(deadline));
            g = self
                .cv
                .wait_timeout(g, until.saturating_duration_since(now).max(Duration::from_millis(50)))
                .unwrap_or_else(|e| e.into_inner())
                .0;
        }
    }

    /// Rozszerzenie musi przeladowac strone (nowy czat) - oddaj zadanie bez flagi new_chat.
    fn requeue(&self, id: u64) {
        let mut g = self.lock();
        let chan = g.inflight.iter().find(|(_, j)| j.id == id).map(|(c, _)| c.clone());
        if let Some(c) = chan {
            if let Some(mut j) = g.inflight.remove(&c) {
                j.new_chat = false;
                j.goto = None;
                g.pending.insert(c, j);
            }
        }
        self.cv.notify_all();
    }

    /// Zapisuje (czesciowa) odpowiedz. Zwraca true, gdy zadanie anulowano.
    fn post_reply(
        &self,
        chan: &str,
        id: u64,
        text: String,
        done: bool,
        error: Option<String>,
        url: Option<String>,
    ) -> bool {
        let mut g = self.lock();
        if g.cancelled.contains(&id) || g.replies.get(&id).is_some_and(|r| r.done) || g.inflight.get(chan).is_none_or(|j| j.id != id) {
            return true;
        }
        let site = chan_site(chan).to_string();
        let gap = self.gap(&g, &site);
        if done && error.is_none() {
            g.limited.remove(&site);
        }
        if done && error.is_none() && gap > BASE_GAP_MS {
            g.gap_ms.insert(site, (gap * 9 / 10).max(BASE_GAP_MS));
        }
        let rev = g.replies.get(&id).map_or(0, |r| r.rev) + 1;
        let text = clean_reply(&text);
        g.replies.insert(id, Reply { text, done, error, url, rev });
        self.cv.notify_all();
        false
    }
}

/// Z opisu karty bez pola zostaje tylko to, co mowi uzytkownikowi: okna strony i sprawdzanie przegladarki.
fn shown_instead(note: &str) -> String {
    note.split("; ")
        .filter_map(|p| p.strip_prefix("okno: ").or_else(|| p.starts_with("strona sprawdza").then_some(p)))
        .collect::<Vec<_>>()
        .join("; ")
}

fn serve(b: Arc<Bridge>) {
    let port = port();
    let l = match TcpListener::bind(("127.0.0.1", port)) {
        Ok(l) => l,
        Err(e) => {
            b.lock().error = Some(format!("Most Firefoksa 127.0.0.1:{port} jest niedostępny ({e})"));
            eprintln!("[web] nie moge otworzyc 127.0.0.1:{port}: {e}");
            return;
        }
    };
    for s in l.incoming().flatten() {
        let b = b.clone();
        thread::spawn(move || handle(b, s));
    }
}

fn respond(w: &mut impl Write, code: u16, body: &str, origin: &str) {
    let reason = match code {
        200 => "OK",
        204 => "No Content",
        403 => "Forbidden",
        404 => "Not Found",
        _ => "Error",
    };
    let cors = if origin.is_empty() {
        String::new()
    } else {
        format!(
            "Access-Control-Allow-Origin: {origin}\r\nAccess-Control-Allow-Headers: Content-Type\r\n\
             Access-Control-Allow-Methods: POST, OPTIONS\r\nAccess-Control-Allow-Private-Network: true\r\n"
        )
    };
    let msg = format!(
        "HTTP/1.1 {code} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n{cors}Connection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = w.write_all(msg.as_bytes());
}

fn handle(b: Arc<Bridge>, stream: TcpStream) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let w = match stream.try_clone() {
        Ok(w) => w,
        Err(_) => return,
    };
    handle_http(b, stream, w);
}

fn handle_http(b: Arc<Bridge>, stream: impl Read, mut w: impl Write) {
    let mut r = BufReader::new(stream);
    let mut line = String::new();
    if r.read_line(&mut line).unwrap_or(0) == 0 {
        return;
    }
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let path = parts.next().unwrap_or("").to_string();
    let mut len = 0usize;
    let mut origin = String::new();
    loop {
        let mut h = String::new();
        if r.read_line(&mut h).unwrap_or(0) == 0 {
            return;
        }
        let h = h.trim_end();
        if h.is_empty() {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            let v = v.trim();
            match k.to_ascii_lowercase().as_str() {
                "content-length" => len = v.parse().unwrap_or(0),
                "origin" => origin = v.to_string(),
                _ => {}
            }
        }
    }
    let ok_origin =
        origin.starts_with("moz-extension://") || origin.starts_with("chrome-extension://");
    if !ok_origin {
        eprintln!("[web] odrzucono zadanie, origin={origin:?}");
        respond(&mut w, 403, r#"{"error":"forbidden"}"#, "");
        return;
    }
    if method == "OPTIONS" {
        respond(&mut w, 204, "", &origin);
        return;
    }
    if method != "POST" || len > 4_000_000 {
        respond(&mut w, 403, r#"{"error":"forbidden"}"#, &origin);
        return;
    }
    let mut body = vec![0u8; len];
    if r.read_exact(&mut body).is_err() {
        return;
    }
    let v: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
    let id = v.get("id").and_then(|x| x.as_u64()).unwrap_or(0);
    // kanal wstawia rozszerzenie (po karcie, z ktorej przyszlo zapytanie)
    let chan = norm_chan(v.get("chan").and_then(|x| x.as_str()));
    let out = match path.as_str() {
        "/poll" => {
            // karta otwarta przez uzytkownika (nie przez rozszerzenie) pokazuje, pod jaka domena jest zalogowany
            if v.get("own").and_then(|x| x.as_bool()) == Some(false) {
                if let Some(o) = v.get("origin").and_then(|x| x.as_str()) {
                    b.learn_origin(&chan, o);
                }
            }
            let (job, spawn, close) = b.poll(&chan);
            let urls = b.spawn_urls(&spawn);
            match job {
                Some(j) => json!({"job": {"id": j.id, "text": j.text, "new_chat": j.new_chat,
                                           "goto": j.goto, "files": j.files, "site": chan_site(&chan),
                                           "thinking": j.thinking, "reread": j.reread}, "spawn": spawn, "urls": urls}),
                None => json!({"job": null, "spawn": spawn, "urls": urls, "close": close}),
            }
        }
        "/tabs" => {
            let spawn = b.tabs();
            json!({"spawn": spawn, "urls": b.spawn_urls(&spawn)})
        }
        "/ping" => {
            b.touch(&chan);
            if v.get("working").and_then(|x| x.as_bool()) == Some(true) {
                b.lock().working.insert(chan.clone(), Instant::now());
            }
            if v.get("wait").and_then(|x| x.as_str()) == Some("input") {
                b.waiting_input(&chan);
                b.lock().ready.remove(&chan);
                if let Some(n) = v.get("note").and_then(|x| x.as_str()) {
                    b.lock().notes.insert(chan.clone(), n.chars().take(400).collect());
                }
            } else {
                b.lock().ready.insert(chan.clone(), Instant::now());
            }
            json!({"ok": true})
        }
        "/ratelimit" => {
            b.rate_limited(&chan);
            json!({"ok": true})
        }
        "/requeue" => {
            b.requeue(id);
            json!({"ok": true})
        }
        "/reply" => {
            let text = v.get("text").and_then(|x| x.as_str()).unwrap_or("").to_string();
            let done = v.get("done").and_then(|x| x.as_bool()).unwrap_or(false);
            let err = v.get("error").and_then(|x| x.as_str()).map(|s| s.to_string());
            let url = v.get("url").and_then(|x| x.as_str()).map(|s| s.to_string());
            // udana odpowiedz: ta domena dziala (zalogowany albo czat bez logowania)
            if done && err.is_none() {
                if let Some(u) = &url {
                    b.learn_origin(&chan, u);
                }
            }
            json!({"cancel": b.post_reply(&chan, id, text, done, err, url)})
        }
        _ => {
            respond(&mut w, 404, r#"{"error":"not found"}"#, &origin);
            return;
        }
    };
    respond(&mut w, 200, &out.to_string(), &origin);
}

// ============================== PROMPTY ==============================

/// Silniki opisywane agentowi, gdy rozmowa nie podala wlasnej listy: opencode i wszystkie strony.
fn all_engines() -> Vec<String> {
    std::iter::once("opencode".to_string()).chain(SITES.iter().map(|s| s.key.to_string())).collect()
}

fn protocol(cwd: &str, sub: bool, d: &Deleg, own: &str) -> String {
    let todo = if sub { "" } else { crate::todo::WEB_HELP };
    let calls = !sub || d.crew();
    let engines = if d.engines.is_empty() { all_engines() } else { d.engines.clone() };
    let seers: Vec<String> = if calls { engines.iter().filter(|e| crate::shots::sees(e)).cloned().collect() } else { Vec::new() };
    let shots = crate::shots::help(Some(crate::shots::sees(own)), calls) + &crate::pulpit::help(Some(crate::shots::sees(own)), &seers);
    let delegate = if !calls {
        String::new()
    } else {
        let default = d.default.as_ref().map_or_else(|| own.to_string(), |s| s.label());
        format!("{}\n", orchestra::deleg_help(&engines, &default).trim_end())
    };
    format!(
        "Jestes agentem programistycznym w aplikacji OctoCode. Srodowisko uzytkownika: Linux, katalog roboczy: {cwd}.\n\n\
PROTOKOL NARZEDZI:\n\
- Polecenia terminala zapisuj w blokach ```bash. Tylko bloki ```bash sa traktowane jako polecenia; przyklady kodu, ktorych nie chcesz uruchamiac, dawaj jako ```text lub w innym jezyku.\n\
- Gdy polecenia sa wykonywane, po bloku bash ZATRZYMAJ SIE i czekaj. Wynik wroci w nastepnej wiadomosci zaczynajacej sie od [WYNIK].\n\
- Kazda komenda ma limit 60 s, potem jest zabijana (dostaniesz wynik z czescia wyjscia i znacznikiem [TIMEOUT]). Procesy dlugo dzialajace (serwery, petle, watch, tail -f, ping) uruchamiaj w tle: nohup komenda > log.txt 2>&1 &  i sprawdzaj log osobna komenda, albo ogranicz je przez `timeout 10 komenda`.\n\
- Katalog roboczy zachowuje sie miedzy komendami (cd dziala). Pliki tworz przez heredoc (cat > plik <<'EOF' ... EOF). Nie uzywaj polecen interaktywnych (vim, nano, less) ani wymagajacych potwierdzenia (uzywaj -y). Sciezki ze spacjami zawsze bierz w cudzyslow (\"/tmp/moj katalog/plik\").\n\
- Dlugosc komendy nie jest ograniczona - nawet bardzo dlugie pliki wpisuj jednym heredocem. Jesli tresc zawiera potrojne backticki (```), otocz caly blok bash czterema: ````bash ... ````.\n\
- Gdy zadanie jest skonczone, podsumuj je krotko BEZ bloku bash.\n\
{shots}\
{todo}\
{delegate}\
- Odpowiadaj w jezyku uzytkownika."
    )
}

const BUILD_MODE: &str = "TRYB BUILD: polecenia z blokow ```bash sa wykonywane automatycznie. Realizuj zadanie do konca samodzielnie: czytaj, edytuj, uruchamiaj, testuj. Przed komendami destrukcyjnymi (rm -rf, git reset --hard, force push) najpierw zapytaj o zgode.";

const PLAN_MODE: &str = "TRYB PLAN: tylko analizujesz i planujesz. Polecenia z blokow ```bash NIE sa wykonywane - OctoCode jedynie pokazuje je uzytkownikowi, wiec nie oczekuj wiadomosci [WYNIK] i nie zgaduj wynikow. Zaproponuj plan krok po kroku i wypisz komendy, ktore uruchomilbys w trybie build.";

/// Usuwa front-matter YAML (--- ... ---) z poczatku pliku agenta.
fn strip_frontmatter(s: &str) -> &str {
    let t = s.trim_start();
    if let Some(rest) = t.strip_prefix("---") {
        if let Some(end) = rest.find("\n---") {
            let after = &rest[end + 4..];
            return after.trim_start_matches(|c| c != '\n').trim_start();
        }
    }
    s
}

/// Buduje prompt agenta. Prompt nyx jest czytany z pliku dopiero tu, w czasie dzialania,
/// i trafia wylacznie do czatu na stronie - nigdy do interfejsu ani logow.
fn build_prompt(agent: &str, cwd: &str, sub: bool, d: &Deleg, own: &str) -> Result<String, String> {
    let mode = match agent {
        "plan" => PLAN_MODE.to_string(),
        "build" => BUILD_MODE.to_string(),
        _ => {
            let home = std::env::var("HOME").map_err(|_| "brak $HOME".to_string())?;
            let p = PathBuf::from(home).join(".config/opencode/agents/nyx.md");
            let raw = std::fs::read_to_string(&p)
                .map_err(|_| "nie moge wczytac promptu agenta nyx".to_string())?;
            format!(
                "{}\n\nPolecenia z blokow ```bash sa wykonywane automatycznie.",
                strip_frontmatter(&raw)
            )
        }
    };
    let extra = if d.extra.web.is_empty() { String::new() } else { format!("\n\n{}", d.extra.web) };
    // subagent czyta pamiec projektu, ale nie dostaje zasad zapisu
    let mem = memory::prompt(d.extra.memory.as_deref(), d.memory.as_ref().filter(|_| !sub), agent == "plan");
    let mem = if mem.is_empty() { mem } else { format!("\n\n{mem}") };
    Ok(format!("{}\n\n{}{extra}{mem}", protocol(cwd, sub, d, own), mode))
}

// ============================== PARSOWANIE / WYKONANIE ==============================

/// Wyciaga zawartosc zamknietych blokow ```bash/sh/shell/zsh.
/// Usuwa niewidoczne znaki, ktore strony (np. Qwen) wstawiaja w tekst jako znak wodny, i zamienia
/// nietypowe spacje na zwykle. Inaczej `touch\u{2063} plik` albo `cd\u{a0}katalog` w bloku bash
/// zostaje jedna nazwa polecenia ("nie znaleziono polecenia"). Zostawia ZWJ i VS16 w emoji.
pub(crate) fn clean_reply(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    for (i, &c) in chars.iter().enumerate() {
        let emoji = |k: Option<&char>| k.is_some_and(|&p| p as u32 >= 0x2190 && !p.is_ascii() && !p.is_alphanumeric());
        match c {
            '\u{00A0}' | '\u{2000}'..='\u{200A}' | '\u{202F}' | '\u{205F}' | '\u{3000}' => out.push(' '),
            // ZWJ i VS16 tylko miedzy znakami emoji
            '\u{200D}' | '\u{FE0F}' if emoji(i.checked_sub(1).and_then(|j| chars.get(j))) => out.push(c),
            '\u{00AD}' | '\u{180E}' | '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{206F}'
            | '\u{FE00}'..='\u{FE0F}' | '\u{FEFF}' | '\u{E0000}'..='\u{E007F}' | '\u{E0100}'..='\u{E01EF}' => {}
            _ => out.push(c),
        }
    }
    out
}

fn bash_blocks(text: &str) -> Vec<String> {
    blocks_of(text, &["bash", "sh", "shell", "zsh"])
}

/// Odpowiedz wyglada na polecenie zapisane w zlym formacie: <bash>...</bash> albo konczacy ja blok bez
/// jezyka, ktory zaczyna sie od znanego programu. Takiego tekstu nie uruchamiamy, tylko prosimy o poprawke.
fn malformed_command(text: &str) -> bool {
    if crate::dsml::leftover(text) {
        return true;
    }
    let low = text.to_lowercase();
    if ["bash", "sh", "shell"].iter().any(|t| low.contains(&format!("<{t}>")) && low.contains(&format!("</{t}>"))) {
        return true;
    }
    // wywolanie narzedzia w XML, ktorego OctoCode nie zna: liczy sie tylko na koncu odpowiedzi
    if ["</invoke>", "</tool_call>", "</function_calls>", "</tool_calls>"].iter().any(|t| low.trim_end().ends_with(t)) {
        return true;
    }
    const FIRST: [&str; 27] = [
        "cat", "ls", "cd", "grep", "rg", "find", "sed", "awk", "mkdir", "printf", "echo", "git", "npm", "npx", "cargo", "python3",
        "python", "node", "tee", "touch", "cp", "mv", "head", "tail", "test", "chmod", "make",
    ];
    text.trim_end().ends_with("```")
        && fenced_blocks(text).last().is_some_and(|(info, body)| {
            info.is_empty() && body.split_whitespace().next().is_some_and(|w| FIRST.contains(&w))
        })
}

fn blocks_of(text: &str, langs: &[&str]) -> Vec<String> {
    fenced_blocks(text)
        .into_iter()
        .filter(|(info, _)| langs.contains(&info.to_lowercase().as_str()))
        .map(|(_, body)| body)
        .collect()
}

/// Zamkniete bloki kodu najwyzszego poziomu: (naglowek po ```, tresc). Wewnetrzne ```jezyk
/// (np. markdown wpisywany heredocem) nie zamykaja zewnetrznego bloku.
pub(crate) fn fenced_blocks(text: &str) -> Vec<(String, String)> {
    fences(text).into_iter().filter(|f| f.closed && !f.body.trim().is_empty()).map(|f| (f.info, f.body)).collect()
}

/// Blok kodu z polozeniem: wiersze `from..to` razem z plotkami. Niezamkniety siega konca tekstu.
pub(crate) struct Fence {
    pub info: String,
    pub body: String,
    pub from: usize,
    pub to: usize,
    pub closed: bool,
}

pub(crate) fn fences(text: &str) -> Vec<Fence> {
    // (naglowek, dlugosc plotka, glebokosc wewnetrznych blokow ```jezyk, tresc)
    let mut out = Vec::new();
    let mut cur: Option<(String, usize, usize, String)> = None;
    let (mut from, mut end) = (0, 0);
    for (at, line) in text.lines().enumerate() {
        end = at + 1;
        let t = line.trim_start();
        let ticks = t.chars().take_while(|&c| c == '`').count();
        let rest = t[ticks..].trim();
        let is_fence = ticks >= 3;
        match cur.as_mut() {
            None => {
                if is_fence {
                    from = at;
                    cur = Some((rest.to_string(), ticks, 0, String::new()));
                }
            }
            Some((info, n, depth, body)) => {
                if is_fence && rest.is_empty() && ticks >= *n {
                    if *depth > 0 {
                        // koniec wewnetrznego bloku (np. markdown wpisywany do pliku)
                        *depth -= 1;
                    } else {
                        out.push(Fence { info: std::mem::take(info), body: body.trim_end().to_string(), from, to: end, closed: true });
                        cur = None;
                        continue;
                    }
                } else if is_fence && !rest.is_empty() && *n == 3 {
                    // wewnetrzny otwierajacy ```jezyk - nie zamyka zewnetrznego bloku
                    *depth += 1;
                }
                body.push_str(line);
                body.push('\n');
            }
        }
    }
    if let Some((info, _, _, body)) = cur {
        out.push(Fence { info, body, from, to: end, closed: false });
    }
    out
}

/// Komenda urwana w polowie (np. odpowiedz odczytana, zanim strona skonczyla ja pisac):
/// niezamkniety cudzyslow, nawias, heredoc albo if/for bez konca. Sprawdza `bash -n`.
fn incomplete_cmd(cmd: &str) -> bool {
    let out = Command::new("bash")
        .args(["-n", "-c", cmd])
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output();
    let Ok(out) = out else { return false };
    let err = String::from_utf8_lossy(&out.stderr);
    // `cat > plik <<` albo `ls >`: urwane na przekierowaniu
    err.contains("unexpected token `newline'") || err.contains("unexpected EOF") || err.contains("unexpected end of file") || err.contains("delimited by end-of-file")
}

/// Pierwsze slowo komendy to sciezka, ktorej nie da sie uruchomic: katalog albo poczatek istniejacej nazwy
/// (`/home/v` zamiast `/home/vsake/...`). Tak wyglada komenda odczytana, zanim strona skonczyla ja pisac,
/// choc jej skladnia jest poprawna.
fn cut_path(cmd: &str, cwd: &Path) -> bool {
    let lines: Vec<&str> = cmd.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')).collect();
    let (Some(first), Some(last)) = (lines.first(), lines.last()) else { return false };
    [first, last].iter().any(|line| {
        let w = line.split_whitespace().next().unwrap_or("").trim_matches(|c| c == '"' || c == '\'');
        if !(w.starts_with('/') || w.starts_with("./") || w.starts_with("~/")) {
            return false;
        }
        let p = match w.strip_prefix("~/") {
            Some(rest) => std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default().join(rest),
            None => cwd.join(w),
        };
        if p.is_dir() {
            return true;
        }
        if p.exists() || w.ends_with('/') {
            return false;
        }
        let (Some(dir), Some(name)) = (p.parent(), p.file_name().and_then(|n| n.to_str())) else { return false };
        std::fs::read_dir(dir).is_ok_and(|list| {
            list.flatten().any(|e| e.file_name().to_str().is_some_and(|n| n.len() > name.len() && n.starts_with(name)))
        })
    })
}

/// Model nie zamknal bloku i dopisal do komendy rozumowanie albo opis: jest w niej znacznik myslenia,
/// a skladnia sie nie zgadza. (Poprawny skrypt, ktory tylko zawiera taki tekst, przechodzi.)
fn mixed_with_thoughts(cmd: &str) -> bool {
    if !["<think>", "</think>", "<thinking>", "</thinking>"].iter().any(|t| cmd.contains(t)) {
        return false;
    }
    Command::new("bash")
        .args(["-n", "-c", cmd])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| !s.success())
}

/// Ile razy prosic karte o ponowny odczyt, gdy komenda wyglada na urwana (kazdy odczyt czeka,
/// az tekst na stronie przestanie sie zmieniac).
const MAX_REREADS: usize = if cfg!(test) { 2 } else { 8 };

/// Ile razy w jednej turze prosic model o poprawny zapis polecenia.
const MAX_REMINDERS: usize = 2;

/// Wynik polecenia, ktorego uzytkownik nie puscil albo ktore przerwal.
pub(crate) const REFUSED: &str = "odrzucone przez uzytkownika";
pub(crate) const SKIPPED: &str = "\n[POMINIETO przez uzytkownika - komenda zabita]";

pub(crate) fn kill_group(pid: u32) {
    let _ = Command::new("kill")
        .args(["-KILL", "--", &format!("-{pid}")])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

/// Wykonuje komende w `bash -c`; zachowuje katalog roboczy miedzy wywolaniami.
#[cfg(test)]
fn run_cmd(cmd: &str, cwd: &mut PathBuf, cancel: &AtomicBool, skip: &AtomicBool, on_out: &mut dyn FnMut(String)) -> (i32, String) {
    run_cmd_inner(cmd,cwd,cancel,skip,&AtomicBool::new(false),"octocode-agent-test",on_out)
}

fn run_cmd_inner(
    cmd: &str,
    cwd: &mut PathBuf,
    cancel: &AtomicBool,
    skip: &AtomicBool,
    local: &AtomicBool,
    who: &str,
    on_out: &mut dyn FnMut(String),
) -> (i32, String) {
    skip.store(false, Ordering::SeqCst);
    let script = format!("exec 2>&1\n{cmd}\n__rc=$?\necho \"__CWD__$PWD\"\nexit $__rc");
    let mut c = Command::new("bash");
    c.arg("-c")
        .arg(script)
        .current_dir(&*cwd)
        .env("PWD", &*cwd)
        // podpis przy kursorze sterowania pulpitem
        .env("OCTO_AGENT", who)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        c.process_group(0);
    }
    // polskie znaki w komendach i wynikach: bez ustawionego jezyka bash dziala w "C"
    if std::env::var_os("LANG").map_or(true, |v| v.is_empty()) && std::env::var_os("LC_ALL").is_none() {
        c.env("LANG", "C.UTF-8");
    }
    let _alive = crate::engine::Alive::start();
    let mut child = match c.spawn() {
        Ok(c) => c,
        Err(e) => return (127, format!("nie udalo sie uruchomic bash: {e}")),
    };
    let mut pipe = child.stdout.take().expect("stdout");
    let (btx, brx) = std::sync::mpsc::sync_channel::<Vec<u8>>(64);
    thread::spawn(move || {
        let mut buf = [0u8; 4096];
        while let Ok(n) = pipe.read(&mut buf) {
            if n == 0 || btx.send(buf[..n].to_vec()).is_err() {
                break;
            }
        }
    });

    let start = Instant::now();
    let mut out: Vec<u8> = Vec::new();
    let mut rc = -1;
    let mut note = "";
    let mut emitted = (0usize, Instant::now());
    loop {
        for ch in brx.try_iter().take(128) {
            if out.len() < 2_000_000 {
                out.extend(ch);
            }
        }
        // wyjscie na zzywo (ostatnie ~4000 znakow) co 500 ms, gdy cos przybylo
        if out.len() != emitted.0 && emitted.1.elapsed() > Duration::from_millis(500) {
            let s = String::from_utf8_lossy(&out);
            let chars: Vec<char> = s.chars().collect();
            let from = chars.len().saturating_sub(4000);
            on_out(chars[from..].iter().collect());
            emitted = (out.len(), Instant::now());
        }
        match child.try_wait() {
            Ok(Some(st)) => {
                rc = st.code().unwrap_or(-1);
                thread::sleep(Duration::from_millis(100));
                for ch in brx.try_iter().take(128) {
                    if out.len() < 2_000_000 {
                        out.extend(ch);
                    }
                }
                break;
            }
            Ok(None) => {}
            Err(_) => break,
        }
        let cancelled = cancel.load(Ordering::SeqCst);
        let skipped = skip.load(Ordering::SeqCst) || local.load(Ordering::SeqCst);
        if cancelled || skipped || start.elapsed() > CMD_TIMEOUT {
            kill_group(child.id());
            let _ = child.wait();
            thread::sleep(Duration::from_millis(100));
            for ch in brx.try_iter().take(128) {
                if out.len() < 2_000_000 {
                    out.extend(ch);
                }
            }
            if cancelled {
                rc = 124;
                note = "\n[PRZERWANO]";
            } else if skipped {
                rc = 130;
                note = SKIPPED;
            } else {
                rc = 124;
                note = "\n[TIMEOUT po 60s - komenda zabita. Dlugo dzialajace procesy uruchamiaj w tle: nohup ... > log 2>&1 &]";
            }
            break;
        }
        thread::sleep(Duration::from_millis(50));
    }

    let s = String::from_utf8_lossy(&out).to_string();
    let mut lines: Vec<&str> = s.lines().collect();
    if let Some(i) = lines.iter().rposition(|l| l.starts_with("__CWD__")) {
        let dir = PathBuf::from(&lines[i][7..]);
        if dir.is_dir() {
            *cwd = dir;
        }
        lines.remove(i);
    }
    let mut text = lines.join("\n").trim().to_string();
    text.push_str(note);
    if text.chars().count() > MAX_OUT {
        let head: String = text.chars().take(MAX_OUT / 2).collect();
        let tail: Vec<char> = text.chars().rev().take(MAX_OUT / 2).collect();
        let tail: String = tail.into_iter().rev().collect();
        text = format!("{head}\n...[ucieto]...\n{tail}");
    }
    (rc, text)
}

// ============================== PETLA AGENTA ==============================

#[derive(Default, Clone)]
pub struct DsRequest {
    pub text: String,
    pub agent: String,
    pub cwd: PathBuf,
    /// pierwsza wiadomosc rozmowy: rozszerzenie otwiera nowy czat na stronie
    pub new_chat: bool,
    /// dolacz prompt agenta (pierwsza wiadomosc, zmiana agenta albo ponowne przypomnienie)
    pub send_prompt: bool,
    /// to ponowne przypomnienie tego samego agenta (rozmowa urosla), nie zmiana trybu
    pub reprime: bool,
    /// ruch w czacie od ostatniego pelnego promptu (znaki)
    pub since_prime: usize,
    /// adres zapisanego czatu, do ktorego rozszerzenie ma wrocic (tylko pierwszy krok)
    pub chat_url: Option<String>,
    /// build/nyx: kazda komenda czeka na zatwierdzenie uzytkownika
    pub approve: bool,
    /// tylko odpowiedz tekstowa (np. /compact): komendy z odpowiedzi nigdy nie sa uruchamiane
    pub dry: bool,
    /// kanal karty "<site>:<nazwa>" (niepoprawny = "deepseek:main"); strona kanalu to silnik
    pub chan: String,
    /// myslenie na stronie (DeepThink itp.) dla pierwszego kroku: None = bez zmian
    pub thinking: Option<bool>,
    /// sam tekst, bez promptu agenta i przypomnienia (pytanie o druga opinie)
    pub plain: bool,
    /// przedrostek id czesci tekstu i chipow (kolejny przebieg w tej samej odpowiedzi)
    pub id_prefix: String,
    /// delegacja: domyslny silnik subagentow, opisywane silniki, wezel drzewa zadan
    pub deleg: Deleg,
    /// to subagent: nie moze zlecac kolejnych subagentow
    pub sub: bool,
    /// zalaczniki do wgrania do czatu (tylko pierwszy krok): [{name, mime, b64}]
    pub files: Vec<Value>,
    /// ile subagentow moze dzialac naraz (0 = domyslnie 3)
    pub max_agents: usize,
}

impl DsRequest {
    fn chan(&self) -> String {
        norm_chan(Some(&self.chan))
    }
    /// Podpis agenta przy kursorze pulpitu: octocode-agent-deepseek, octocode-subagent-deepseek-1.
    fn who(&self) -> String {
        let chan = self.chan();
        let (site, name) = chan.split_once(':').unwrap_or((&chan, ""));
        if !self.sub {
            return format!("octocode-agent-{site}");
        }
        let n: String = name.chars().filter(char::is_ascii_digit).collect();
        format!("octocode-subagent-{site}-{}", if n.is_empty() { "1" } else { &n })
    }
}

pub(crate) static COMMAND_ID: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

/// Jak `await_approval`, ale tylko jedna komenda naraz (subagenci dziela jeden przycisk).
pub(crate) fn await_approval_locked(h: &RunHandle, cmd: &str, dir: &std::path::Path, announce: impl FnOnce()) -> Option<bool> {
    let cancel = &h.cancel;
    let _g = loop {
        if cancel.load(Ordering::SeqCst) {
            return None;
        }
        match h.gate.try_lock() {
            Ok(g) => break g,
            Err(std::sync::TryLockError::Poisoned(e)) => break e.into_inner(),
            Err(_) => thread::sleep(Duration::from_millis(100)),
        }
    };
    h.approval.store(0, Ordering::SeqCst);
    let _hold = crate::pulpit::Hold::new();
    *h.waiting.lock().unwrap() = Some((COMMAND_ID.fetch_add(1, Ordering::Relaxed), cmd.to_owned(), dir.display().to_string()));
    announce();
    let result = await_approval(&h.approval, cancel);
    h.waiting.lock().unwrap().take();
    result
}

/// Czeka na decyzje uzytkownika. Some(true) = uruchom, Some(false) = odrzuc, None = anulowano.
fn await_approval(approval: &AtomicU8, cancel: &AtomicBool) -> Option<bool> {
    loop {
        if cancel.load(Ordering::SeqCst) {
            return None;
        }
        match approval.swap(0, Ordering::SeqCst) {
            1 => return Some(true),
            2 => return Some(false),
            _ => thread::sleep(Duration::from_millis(100)),
        }
    }
}

/// Adres zapisanego czatu na danej stronie - nic poza tym rozszerzenie nie dostanie do otwarcia.
pub fn valid_chat_url_of(site_key: &str, u: &str) -> bool {
    let Some(s) = site(site_key) else { return false };
    let rest = match s.chat_prefixes.iter().find_map(|p| u.strip_prefix(p)) {
        Some(r) => r,
        None => return false,
    };
    // strony "nowego czatu" (np. qwen /c/new-chat) to nie zapisane rozmowy
    !rest.is_empty()
        && !rest.starts_with("new-")
        && !rest.starts_with("guest")
        && u.len() < 200
        && u.chars().all(|c| c.is_ascii_alphanumeric() || "/:.-_?=&%".contains(c))
}

#[allow(dead_code)] // testy mostu; aplikacja uzywa orchestra::spawn_turn
pub fn spawn_run(req: DsRequest, tx: Sender<Engine>) -> RunHandle {
    let handle = RunHandle::default();
    let h = handle.clone();
    thread::spawn(move || {
        let mut since = req.since_prime;
        let (code, _) = run(req, &tx, &h, &mut since);
        let _ = tx.send(Engine::DsTraffic(since));
        let _ = tx.send(Engine::Done(code));
    });
    handle
}

static LAST_OPEN: Mutex<Option<HashMap<String, Instant>>> = Mutex::new(None);

fn open_browser(home: String) {
    if cfg!(test) || std::env::var_os("OCTOCODE_NO_BROWSER").is_some() {
        return; // testy nie moga otwierac prawdziwej przegladarki
    }
    // nie otwieraj kolejnej karty tej strony, jesli niedawno juz otwierano (np. Firefox sie jeszcze laduje)
    {
        let mut l = LAST_OPEN.lock().unwrap_or_else(|e| e.into_inner());
        let m = l.get_or_insert_with(HashMap::new);
        if m.get(&home).map_or(false, |t| t.elapsed() < Duration::from_secs(120)) {
            return;
        }
        m.insert(home.clone(), Instant::now());
    }
    for bin in ["firefox-esr", "firefox"] {
        if let Ok(mut child) = Command::new(bin)
            .arg(&home)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            thread::spawn(move || {
                let _ = child.wait();
            });
            return;
        }
    }
}

const MODE_HEAD: &str = "[ZMIANA TRYBU: od teraz obowiazuja ponizsze instrukcje, wczesniejsze przestaja obowiazywac]\n\n";
const REPRIME_HEAD: &str = "[PRZYPOMNIENIE: ponizej te same instrukcje co na poczatku rozmowy - nadal obowiazuja w calosci]\n\n";

/// Krotkie przypomnienie dolaczane do kazdej wiadomosci uzytkownika (poza tymi z pelnym promptem).
fn reminder(agent: &str) -> String {
    format!("[Przypomnienie: obowiazuja instrukcje agenta '{agent}' i protokol narzedzi (polecenia w ```bash, wyniki w [WYNIK]) podane na poczatku rozmowy.]")
}

/// Maksymalna liczba subagentow dzialajacych naraz (kazdy to osobna karta) i w jednym zleceniu.
pub const MAX_AGENTS: usize = 50;
/// Ile kart subagentow zostaje otwartych miedzy zleceniami (reszta jest zamykana).
const KEEP_TABS: usize = 3;

/// Czy po zwolnieniu kanalu subagenta zamknac jego karte (pierwsze KEEP_TABS zostaja otwarte).
pub(crate) fn closes_after(chan: &str) -> bool {
    chan_num(chan_name(chan), "sub").map_or(true, |n| n > KEEP_TABS)
}

/// Petla agenta na stronie: wiadomosc, odpowiedz, komendy ```bash, delegacje, wynik z powrotem.
/// Zwraca kod i koncowy tekst ostatniej odpowiedzi.
pub(crate) fn run(req: DsRequest, tx: &Sender<Engine>, h: &RunHandle, since: &mut usize) -> (i32, String) {
    let who = req.who();
    let (cancel, skip) = (&*h.cancel, &*h.skip);
    let b = bridge();
    let chan = req.chan();
    let site = site(chan_site(&chan)).unwrap_or(&SITES[0]);
    *b.lock().runs.entry(site.key).or_default() += 1;
    let _working = Working(b.clone(), site.key);
    let px = req.id_prefix.clone();
    // zapis pamieci projektu: tylko glowny agent, nigdy subagent ani odpowiedz bez narzedzi
    let mem = req.deleg.memory.clone().filter(|_| !req.sub && !req.dry && !req.plain);

    if !cfg!(test) {
        if let Some(err) = b.error() {
            let _ = tx.send(Engine::Error(err));
            return (1, String::new());
        }
    }
    let mut outgoing = if req.plain {
        req.text.clone()
    } else if req.send_prompt {
        match build_prompt(&req.agent, &req.cwd.to_string_lossy(), req.sub, &req.deleg, site.key) {
            Ok(p) => {
                *since = 0;
                let head = if req.new_chat {
                    ""
                } else if req.reprime {
                    REPRIME_HEAD
                } else {
                    MODE_HEAD
                };
                format!("{head}{p}\n\n[ZADANIE UZYTKOWNIKA]\n{}", req.text)
            }
            Err(e) => {
                let _ = tx.send(Engine::Error(e));
                return (1, String::new());
            }
        }
    } else {
        format!("{}\n\n{}", req.text, reminder(&req.agent))
    };

    // Rozszerzenie musi byc polaczone; jesli nie - otworz strone w Firefoksie.
    if !b.connected() {
        let home = b.home_url(site);
        let _ = tx.send(Engine::Status(format!("czekam na rozszerzenie (otwieram {home})...")));
        open_browser(home);
        let start = Instant::now();
        while !b.connected() {
            if cancel.load(Ordering::SeqCst) {
                return (0, String::new());
            }
            if start.elapsed() > Duration::from_secs(60) {
                let _ = tx.send(Engine::Error(format!(
                    "Rozszerzenie OctoCode Web Agent nie odpowiada. Zainstaluj je (extension/build.sh) i otworz {} w Firefoksie.",
                    b.home_url(site)
                )));
                return (1, String::new());
            }
            thread::sleep(Duration::from_millis(300));
        }
    }
    if !b.site_connected(site.key) {
        // rozszerzenie dziala na innej stronie - otworzy karte tej strony samo (spawn z /poll)
        let _ = tx.send(Engine::Status(format!("czekam na karte {}...", site.name)));
    }

    let mut cwd = req.cwd.clone();
    let mut new_chat = req.new_chat;
    let mut goto = req.chat_url.clone().filter(|u| valid_chat_url_of(site.key, u));
    let mut last_url = String::new();
    let mut files = req.files.clone();
    // zdjecia z polecen agenta; gdy strona ich nie przyjmie, ta sama wiadomosc idzie bez nich
    let mut shots: Vec<PathBuf> = Vec::new();
    let mut rounds = 0usize;
    let mut thinking = req.thinking;
    let mut last_text = String::new();
    let mut reminders = 0usize;
    for step in 0usize.. {
        let _ = tx.send(Engine::StepStart);
        let mut with_shots = false;
        if !shots.is_empty() && crate::shots::sees(site.key) {
            let up = crate::shots::uploads(&shots);
            with_shots = !up.is_empty();
            files.extend(up);
        }
        shots.clear();
        let mut id = b.submit(&chan, outgoing.clone(), new_chat, goto.take(), std::mem::take(&mut files), thinking.take());
        new_chat = false;
        let mut rereads = 0usize;
        let mut broken = false;

        let mut seen = 0u64;
        let mut last_act = Instant::now();
        let mut warned = false;
        let final_text;
        loop {
            if cancel.load(Ordering::SeqCst) {
                b.cancel(id);
                return (0, last_text);
            }
            match b.wait_reply(id, seen) {
                Some(mut r) => {
                    // DeepSeek potrafi zapisac polecenia wlasnymi znacznikami DSML zamiast blokow ```bash
                    r.text = crate::dsml::to_fences(&r.text);
                    seen = r.rev;
                    last_act = Instant::now();
                    if let Some(e) = r.error {
                        b.cancel(id);
                        if std::mem::take(&mut with_shots) && r.text.trim().is_empty() {
                            let _ = tx.send(Engine::Status(format!("{} nie przyjal zdjecia, wysylam sam opis", site.name)));
                            outgoing.push_str("\n[OCTOCODE] Strona nie przyjela zdjecia, masz tylko opis powyzej.\n");
                            id = b.submit(&chan, outgoing.clone(), false, None, Vec::new(), None);
                            seen = 0;
                            continue;
                        }
                        let _ = tx.send(Engine::Error(e));
                        return (1, last_text);
                    }
                    if let Some(u) = &r.url {
                        if *u != last_url && valid_chat_url_of(site.key, u) {
                            last_url = u.clone();
                            let _ = tx.send(Engine::DsChatUrl(u.clone()));
                        }
                    }
                    if r.text.contains("PROTOKOL NARZEDZI:") && r.text.contains("Jestes agentem programistycznym w aplikacji OctoCode") {
                        b.cancel(id);
                        let _ = tx.send(Engine::Error("Rozszerzenie zwróciło instrukcje zamiast odpowiedzi.".into()));
                        return (1, last_text);
                    }
                    let prefix = if step > 0 { "\n\n" } else { "" };
                    let lead = if !px.is_empty() && step == 0 { "\n\n" } else { prefix };
                    let _ = tx.send(Engine::Text {
                        id: format!("{px}ds{step:03}"),
                        text: format!("{lead}{}", if mem.is_some() { memory::visible(&r.text, !r.done) } else { r.text.clone() }),
                    });
                    if r.done {
                        // urwana komenda: strona jeszcze pisala (przerwa w strumieniu, karta w tle) -
                        // odczytaj odpowiedz jeszcze raz, zamiast wykonywac polowe komendy
                        let runs = !req.dry && req.agent != "plan";
                        // komenda zaczyna sie od niedokonczonej sciezki: najwyzej dwa ponowne odczyty, potem wykonujemy
                        let looks_cut = rereads < 2 && bash_blocks(&r.text).iter().any(|c| cut_path(c, &cwd));
                        if runs && (looks_cut || bash_blocks(&r.text).iter().any(|c| incomplete_cmd(c))) {
                            if rereads >= MAX_REREADS && reminders < MAX_REMINDERS {
                                // to juz cala odpowiedz: model zle zamknal blok (np. ``` w tresci pliku)
                                b.cancel(id);
                                broken = true;
                                final_text = r.text;
                                break;
                            }
                            if rereads >= MAX_REREADS {
                                b.cancel(id);
                                let _ = tx.send(Engine::Error(format!("Po {MAX_REREADS} ponownych odczytach komenda nadal jest niekompletna. Nie wykonano poleceń z tej odpowiedzi.")));
                                return (1, last_text);
                            }
                            rereads += 1;
                            let _ = tx.send(Engine::Status(format!(
                                "komenda wyglada na urwana - czekam, az {} skonczy pisac ({rereads}/{MAX_REREADS})",
                                site.name
                            )));
                            id = b.submit_reread(&chan);
                            seen = 0;
                            continue;
                        }
                        final_text = r.text;
                        break;
                    }
                }
                None => {
                    // karta jest, ale nie ma pola do pisania (niezalogowany, okienko zgody, captcha)
                    if let Some(d) = b.no_input_for(&chan) {
                        let msg = format!(
                            "Karta {} jest otwarta, ale nie widze pola do pisania - zaloguj sie na stronie ({}) albo zamknij okienko, ktore je zaslania.{}",
                            site.name,
                            b.home_url(site),
                            b.lock().notes.get(&chan).map(|n| format!(" [{n}]")).unwrap_or_default()
                        );
                        if d > Duration::from_secs(120) {
                            b.cancel(id);
                            let _ = tx.send(Engine::Error(msg));
                            return (1, last_text);
                        }
                        if d > Duration::from_secs(6) && !warned {
                            warned = true;
                            let _ = tx.send(Engine::Status(msg));
                        }
                    }
                    // rozszerzenie samo konczy po 10 min myslenia
                    if b.page_working(&chan) {
                        last_act = Instant::now();
                    }
                    if last_act.elapsed() > Duration::from_secs(240) {
                        b.cancel(id);
                        let _ = tx.send(Engine::Error(format!(
                            "Brak odpowiedzi z rozszerzenia (240 s). Sprawdz karte {}{}.",
                            site.name,
                            if b.tab_alive(&chan) { ": jest otwarta, ale strona nic nie odpisuje" } else { ": nie odzywa sie, mogla zostac zamknieta albo uspiona" }
                        )));
                        return (1, last_text);
                    }
                }
            }
        }

        *since += outgoing.chars().count() + final_text.chars().count();
        last_text = if mem.is_some() { memory::visible(&final_text, false) } else { final_text.clone() };

        let cmds = bash_blocks(&final_text);
        let dels = if (req.sub && !req.deleg.crew()) || req.dry { Vec::new() } else { orchestra::delegations(&final_text) };
        // zle zapisana komenda konczylaby zadanie w polowie: raz na ture popros o poprawny zapis
        let runs = !req.dry && req.agent != "plan";
        let mixed = runs && cmds.iter().any(|c| mixed_with_thoughts(c));
        if mixed && reminders >= MAX_REMINDERS {
            let _ = tx.send(Engine::Error("Model dokleil do komendy wlasne rozumowanie. Nic nie uruchomiono.".into()));
            return (1, last_text);
        }
        if broken || mixed || (runs && reminders < MAX_REMINDERS && cmds.is_empty() && dels.is_empty() && malformed_command(&last_text)) {
            reminders += 1;
            let _ = tx.send(Engine::Status("komenda w zlym formacie - prosze o poprawny zapis".into()));
            outgoing = "[OCTOCODE] Nic z tej odpowiedzi nie zostalo uruchomione: polecenie nie bylo w poprawnie zamknietym bloku ```bash. Jesli chcesz je wykonac, wyslij je jeszcze raz w bloku ```bash, bez tekstu w srodku. Jesli tresc zawiera potrojne backticki, otocz caly blok czterema: ````bash ... ````. Jesli to nie bylo polecenie, dokoncz odpowiedz zwyklym tekstem.".into();
            continue;
        }
        if let Some(l) = &mem {
            memory::absorb(&final_text, l, req.agent == "plan", &format!("{px}mem{step}"), tx);
        }
        if (cmds.is_empty() && dels.is_empty()) || req.dry {
            return (0, last_text);
        }
        let own = EngineSpec::Web(site.key.to_string());
        let deleg = Deleg {
            max_agents: req.max_agents,
            approve: req.approve,
            agent: req.agent.clone(),
            prefix: px.clone(),
            ..req.deleg.clone()
        };
        // PLAN: tylko pokaz komendy, niczego nie wykonuj.
        if req.agent == "plan" {
            for (i, c) in cmds.iter().enumerate() {
                let _ = tx.send(Engine::Tool {
                    id: format!("{px}ds{step}-{i}"),
                    name: "bash".into(),
                    status: "pending".into(),
                    input: json!({ "command": c }),
                    output: "plan: komenda nie zostala wykonana".into(),
                });
            }
            orchestra::show_planned(&dels, step, &deleg, &own, tx);
            return (0, last_text);
        }

        let mut report = String::new();
        for (i, c) in cmds.iter().enumerate() {
            let tid = format!("{px}ds{step}-{i}");
            let input = json!({ "command": c });
            // misja niczego nie publikuje sama
            if let Some(p) = h.guard.load(Ordering::SeqCst).then(|| crate::mission::publishes(c)).flatten() {
                let _ = tx.send(Engine::Tool { id: tid, name: "bash".into(), status: "error".into(), input, output: format!("zablokowane w misji: {p}") });
                report.push_str(&format!("[WYNIK] Komenda nie ruszyla: misja nie moze uzywac \"{p}\". Publikacje i wdrozenie uzytkownik zrobi sam.\n"));
                continue;
            }
            if req.approve {
                let decision = await_approval_locked(h, c, &cwd, || {
                    let _ = tx.send(Engine::Status("czekam na zatwierdzenie komendy".into()));
                    let _ = tx.send(Engine::Tool {
                        id: tid.clone(),
                        name: "bash".into(),
                        status: "pending".into(),
                        input: input.clone(),
                        output: "czeka na zatwierdzenie".into(),
                    });
                });
                match decision {
                    None => return (0, last_text),
                    Some(true) => {}
                    Some(false) => {
                        let _ = tx.send(Engine::Tool {
                            id: tid,
                            name: "bash".into(),
                            status: "error".into(),
                            input,
                            output: REFUSED.into(),
                        });
                        let label = if cmds.len() > 1 { format!(" #{}", i + 1) } else { String::new() };
                        report.push_str(&format!(
                            "[WYNIK{label}] Uzytkownik odrzucil te komende - nie zostala uruchomiona. Zaproponuj inne podejscie albo zapytaj, czego oczekuje.\n"
                        ));
                        continue;
                    }
                }
            }
            let _ = tx.send(Engine::Status("wykonuje komende...".into()));
            let _ = tx.send(Engine::Tool {
                id: tid.clone(),
                name: "bash".into(),
                status: "running".into(),
                input: input.clone(),
                output: String::new(),
            });
            let (rc, out) = {
                let (txl, tidl, inl) = (tx.clone(), tid.clone(), input.clone());
                let mut live = move |partial: String| {
                    let _ = txl.send(Engine::Tool {
                        id: tidl.clone(),
                        name: "bash".into(),
                        status: "running".into(),
                        input: inl.clone(),
                        output: partial,
                    });
                };
                let key = COMMAND_ID.fetch_add(1, Ordering::Relaxed);
                let local = Arc::new(AtomicBool::new(false));
                h.commands.lock().unwrap().insert(key, (c.clone(), local.clone()));
                let result = run_cmd_inner(c, &mut cwd, cancel, skip, &local, &who, &mut live);
                h.commands.lock().unwrap().remove(&key);
                result
            };
            let _ = tx.send(Engine::Tool {
                id: tid,
                name: "bash".into(),
                status: if rc == 0 { "completed" } else { "error" }.into(),
                input,
                output: out.clone(),
            });
            if cancel.load(Ordering::SeqCst) {
                return (0, last_text);
            }
            let label = if cmds.len() > 1 { format!(" #{}", i + 1) } else { String::new() };
            shots.extend(crate::shots::made(&out, &[&req.cwd, &cwd]));
            let shown = if out.is_empty() { "(brak wyjscia)" } else { out.as_str() };
            report.push_str(&format!(
                "[WYNIK{label}] (exit {rc}, cwd: {})\n```text\n{shown}\n```\n",
                cwd.display()
            ));
        }
        if !dels.is_empty() && !cancel.load(Ordering::SeqCst) {
            // delegacje dziela anulowanie, pomijanie komend i zatwierdzanie z glowna petla
            report.push_str(&orchestra::delegate(&dels, step, &mut rounds, &deleg, &own, &cwd, tx, h));
            if cancel.load(Ordering::SeqCst) {
                return (0, last_text);
            }
        }
        outgoing = report;
        // Dluga seria krokow: przypomnij prompt agenta, zanim strona utnie poczatek rozmowy.
        if *since > REPRIME_CHARS {
            if let Ok(p) = build_prompt(&req.agent, &cwd.to_string_lossy(), req.sub, &req.deleg, site.key) {
                outgoing = format!("{REPRIME_HEAD}{p}\n\n{outgoing}");
                *since = 0;
            }
        }
    }
    (0, last_text) // petla krokow nie ma limitu - konczy ja brak komend, Stop albo blad
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn command_mixed_with_thoughts_is_not_run() {
        let doc = "cat > a.md <<'EOF'\nopis\nEOF\ncat a.md";
        assert!(mixed_with_thoughts(&format!("{doc}</think>\n\n<thinking>\nNow summary.\n</thinking>Utworzylem `a.md` (plik)")));
        assert!(!mixed_with_thoughts(doc));
        assert!(!mixed_with_thoughts("grep -c '</think>' a.md"));
        assert!(!mixed_with_thoughts("cat > b.md <<'EOF'\n<think>x</think>\nEOF"));
        assert!(!mixed_with_thoughts("if true; then"));
        assert!(incomplete_cmd("cat > OCTO.md <<") && incomplete_cmd("ls >") && !incomplete_cmd("cat a <<< x"));
    }

    #[test]
    fn malformed_commands_are_recognised_but_never_run() {
        for t in ["Sprawdzam:\n<bash> cat a.txt</bash>", "```bash\nls\n```\n```\ncat README.md; file x.png\n```", "```\ngit log\n```\n", "Czytam. <invoke name=\"bash\"> <parameter name=\"command\">ls</parameter> </invoke>\n"] {
            assert!(malformed_command(t), "{t}");
        }
        assert!(bash_blocks("<bash>ls</bash>\n```\nls\n```").is_empty());
        for t in ["Wynik:\n```\n100\n```", "Uruchom `ls`.", "```\nls\n```\nTo byl przyklad.", "```json\n{}\n```", "Tag <bash> bez konca", "Znacznik </invoke> zamyka wywolanie.", ""] {
            assert!(!malformed_command(t), "{t}");
        }
    }

    #[test]
    fn parses_only_bash_blocks() {
        let t = "tekst\n```bash\nls -la\ncd /tmp\n```\n```text\nnie to\n```\n```sh\necho hi\n```\n```bash\nniezamkniety";
        assert_eq!(bash_blocks(t), vec!["ls -la\ncd /tmp", "echo hi"]);
    }

    #[test]
    fn nested_fences_do_not_truncate_commands() {
        // plik markdown z blokiem kodu wewnatrz heredoca
        let t = "```bash\ncat > n.md <<'EOF'\n# T\n```rust\nfn main() {}\n```\nkoniec\nEOF\n```\npo";
        let b = bash_blocks(t);
        assert_eq!(b.len(), 1);
        assert!(b[0].contains("fn main() {}") && b[0].ends_with("EOF"), "{}", b[0]);
        // dluzszy plot: wewnetrzne ``` (rowniez gole) nie zamykaja bloku
        let t = "````bash\necho a\n```\necho b\n````\n";
        assert_eq!(bash_blocks(t), vec!["echo a\n```\necho b"]);
        // niezamkniety blok jest ignorowany
        assert!(bash_blocks("```bash\necho x").is_empty());
    }

    #[test]
    fn user_instructions_go_into_the_agent_prompt() {
        let d = Deleg {
            extra: crate::orchestra::Extra { web: "[INSTRUKCJE UZYTKOWNIKA]\nmow po polsku".into(), ..Default::default() },
            ..Default::default()
        };
        let p = build_prompt("build", "/tmp", false, &d, "qwen").unwrap();
        assert!(p.ends_with("[INSTRUKCJE UZYTKOWNIKA]\nmow po polsku"), "{}", &p[p.len().saturating_sub(200)..]);
        let p = build_prompt("build", "/tmp", true, &Deleg::default(), "qwen").unwrap();
        assert!(!p.contains("INSTRUKCJE UZYTKOWNIKA"));
    }

    #[test]
    fn reply_loses_invisible_watermark_characters() {
        let dirty = "```bash\ntouch\u{2063} /tmp/a\u{00A0}b/1.txt\u{200E}\npwd\u{FE03}\n```\nok\u{FE0D} ❤\u{FE0F}";
        let clean = clean_reply(dirty);
        assert_eq!(clean, "```bash\ntouch /tmp/a b/1.txt\npwd\n```\nok ❤\u{FE0F}");
        assert_eq!(bash_blocks(&clean), vec!["touch /tmp/a b/1.txt\npwd".to_string()]);
    }

    #[test]
    fn strips_frontmatter() {
        assert_eq!(strip_frontmatter("---\na: b\n---\nTresc"), "Tresc");
        assert_eq!(strip_frontmatter("Bez frontmattera"), "Bez frontmattera");
    }

    #[test]
    fn run_cmd_keeps_cwd_and_output() {
        let c = AtomicBool::new(false);
        let mut cwd = PathBuf::from("/tmp");
        let sk = AtomicBool::new(false);
        let (rc, out) = run_cmd("cd /usr; echo hi; echo err >&2; false", &mut cwd, &c, &sk, &mut |_| {});
        assert_eq!(rc, 1);
        assert_eq!(out, "hi\nerr");
        assert_eq!(cwd, PathBuf::from("/usr"));
    }

    #[test]
    fn closing_the_program_waits_for_a_command() {
        let (stop, pid) = (Arc::new(AtomicBool::new(false)), Arc::new(Mutex::new(String::new())));
        let (s, p) = (stop.clone(), pid.clone());
        thread::spawn(move || run_cmd("echo $$; sleep 60", &mut PathBuf::from("/tmp"), &s, &AtomicBool::new(false), &mut |o| *p.lock().unwrap() = o.trim().into()));
        while pid.lock().unwrap().is_empty() {
            thread::sleep(Duration::from_millis(20));
        }
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(400));
            stop.store(true, Ordering::SeqCst);
        });
        crate::engine::wait_stopped();
        assert!(!PathBuf::from("/proc").join(&*pid.lock().unwrap()).exists(), "program wyszedł przed zabiciem komendy");
    }

    fn post(path: &str, origin: Option<&str>, body: &str) -> (u16, String) {
        let mut response = Vec::new();
        let o = origin.map(|o| format!("Origin: {o}\r\n")).unwrap_or_default();
        let req = format!(
            "POST {path} HTTP/1.1\r\nHost: x\r\n{o}Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        );
        handle_http(bridge(), req.as_bytes(), &mut response);
        let resp = String::from_utf8(response).unwrap();
        let code = resp.split_whitespace().nth(1).unwrap().parse().unwrap();
        (code, resp.split("\r\n\r\n").nth(1).unwrap_or("").to_string())
    }

    #[test]
    fn skip_kills_infinite_loop_with_partial_output_and_streams() {
        use std::sync::Arc;
        let c = AtomicBool::new(false);
        let sk = Arc::new(AtomicBool::new(false));
        let sk2 = sk.clone();
        let mut cwd = PathBuf::from("/tmp");
        let mut seen = String::new();
        let t0 = Instant::now();
        let (rc, out) = run_cmd(
            "while true; do echo tick; sleep 0.2; done",
            &mut cwd,
            &c,
            &sk,
            &mut |p| {
                seen = p;
                if seen.contains("tick") {
                    sk2.store(true, Ordering::SeqCst);
                }
            },
        );
        assert!(t0.elapsed() < Duration::from_secs(10));
        assert_eq!(rc, 130);
        assert!(out.contains("tick") && out.contains("POMINIETO"), "{out}");
        assert!(seen.contains("tick"));
    }

    static SERIAL: Mutex<()> = Mutex::new(());

    /// Udaje rozszerzenie: odbiera zadania i odpowiada kolejnymi tekstami z `replies`.
    fn fake_extension(replies: Vec<&'static str>) -> thread::JoinHandle<Vec<String>> {
        thread::spawn(move || {
            let mut got = Vec::new();
            let deadline = Instant::now() + Duration::from_secs(15);
            for rep in replies {
                let job = loop {
                    if Instant::now() > deadline {
                        got.push("<<BRAK ZADANIA W 15s>>".to_string());
                        return got;
                    }
                    let (_, body) = post("/poll", Some("moz-extension://t"), "{}");
                    let v: Value = serde_json::from_str(&body).unwrap();
                    if !v["job"].is_null() {
                        break v["job"].clone();
                    }
                };
                if job["reread"].as_bool() == Some(true) {
                    got.push("<<REREAD>>".to_string());
                } else {
                    got.push(job["text"].as_str().unwrap().to_string());
                }
                let b = json!({"id": job["id"], "text": rep, "done": true}).to_string();
                post("/reply", Some("moz-extension://t"), &b);
            }
            got
        })
    }

    fn run_agent(agent: &str, replies: Vec<&'static str>) -> (Vec<String>, Vec<Engine>) {
        let req = DsRequest {
            text: "zrob cos".into(),
            agent: agent.into(),
            cwd: PathBuf::from("/tmp"),
            new_chat: false,
            send_prompt: false,
            reprime: false,
            since_prime: 0,
            chat_url: None,
            ..Default::default()
        };
        run_req(req, replies)
    }

    fn run_req(req: DsRequest, replies: Vec<&'static str>) -> (Vec<String>, Vec<Engine>) {
        bridge();
        thread::sleep(Duration::from_millis(300)); // serwer musi zdazyc zwiazac port
        let ext = fake_extension(replies);
        let (tx, rx) = channel();
        let _h = spawn_run(req, tx);
        let mut evs = Vec::new();
        loop {
            let e = rx.recv_timeout(Duration::from_secs(20)).expect("timeout");
            let done = matches!(e, Engine::Done(_));
            evs.push(e);
            if done {
                break;
            }
        }
        let got = ext.join().unwrap();
        (got, evs)
    }

    #[test]
    fn compact_carries_summary_into_next_turn() {
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let bridge = bridge();
        bridge.touch("deepseek:main");
        let o = crate::RunOpts { max_agents: 1, ..Default::default() };
        let mut c = crate::Conv::new(1, "/tmp", "deepseek", "", "", "build");
        let finish = |c: &mut crate::Conv| {
            let start = Instant::now();
            while c.busy {
                assert!(start.elapsed() < Duration::from_secs(8));
                c.drain(&o);
                thread::sleep(Duration::from_millis(15));
            }
            assert!(c.err_banner.is_none());
        };
        let tab = fake_extension(vec!["Pierwsza odpowiedź", "Podsumowanie testowe", "Gotowe"]);
        c.submit("test".into(), "test".into(), &o);
        finish(&mut c);
        c.start_compact(&o);
        finish(&mut c);
        assert_eq!(c.carry.as_deref(), Some("Podsumowanie testowe"));
        c.submit("dalej".into(), "dalej".into(), &o);
        finish(&mut c);
        let got = tab.join().unwrap();
        assert!(got[1].contains("KOMPAKTOWANIE ROZMOWY"));
        assert!(got[2].contains("Podsumowanie testowe") && got[2].contains("dalej"));
        assert!(!c.messages.iter().any(|m| m.content.contains("PROTOKOL NARZEDZI")));
        c.close();
    }

    #[test]
    fn build_executes_and_sends_result_back() {
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let (got, evs) = run_agent(
            "build",
            vec!["Robie.\n```bash\necho hi-from-build\n```", "Gotowe."],
        );
        assert!(got[0].starts_with("zrob cos"), "{}", got[0]);
        assert!(got[0].contains("[Przypomnienie") && got[0].contains("'build'"), "{}", got[0]);
        assert!(got[1].starts_with("[WYNIK]") && got[1].contains("hi-from-build"), "{}", got[1]);
        assert!(evs.iter().any(|e| matches!(e, Engine::Tool { status, output, .. }
            if status == "completed" && output == "hi-from-build")));
    }

    #[test]
    fn truncated_command_is_reread_not_executed() {
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let marker = "/tmp/octocode_trunc_marker";
        let _ = std::fs::remove_file(marker);
        // pierwsza wersja urwana w polowie heredoca, druga pelna
        let (got, _) = run_agent(
            "build",
            vec![
                "```bash\ncd \"/tm\n```",
                "```bash\ncat > /tmp/octocode_trunc_marker <<'EOF'\nzazolc gesla jazn\n```",
                "```bash\ncat > /tmp/octocode_trunc_marker <<'EOF'\nzażółć gęślą jaźń — \"ok\"\nEOF\n```",
                "Gotowe.",
            ],
        );
        assert_eq!(got[1], "<<REREAD>>");
        assert_eq!(got[2], "<<REREAD>>");
        assert!(got[3].starts_with("[WYNIK]"), "{}", got[3]);
        assert_eq!(std::fs::read_to_string(marker).unwrap(), "zażółć gęślą jaźń — \"ok\"\n");
        let _ = std::fs::remove_file(marker);
    }

    #[test]
    fn cut_path_spots_commands_read_too_early() {
        let d = std::env::temp_dir().join(format!("octo-cut-{}", std::process::id()));
        std::fs::create_dir_all(d.join("proj/bin")).unwrap();
        std::fs::write(d.join("proj/bin/octo-pulpit"), "").unwrap();
        let p = |s: &str| s.replace("D", &d.display().to_string());
        // jak przyszlo z DeepSeeka: sciezka urwana w polowie nazwy albo na ukosniku
        assert!(cut_path(&p("D/proj/bin/oct"), &d));
        assert!(cut_path(&p("D/proj/bin/"), &d));
        assert!(cut_path(&p("D/pr"), &d));
        assert!(cut_path("./proj/bin/octo-p", &d));
        assert!(cut_path(&p("echo start\nD/proj/bin/oc"), &d));
        // pelne komendy i zwykle polecenia przechodza
        assert!(!cut_path(&p("D/proj/bin/octo-pulpit steps '[{\"action\":\"click\",\"x\":1,\"y\":2}]'"), &d));
        assert!(!cut_path("ls -la /home/v", &d));
        assert!(!cut_path("cd /tmp && ls", &d));
        assert!(!cut_path(&p("D/nie-ma/xyz"), &d));
        assert!(!cut_path(&p("D/proj/bin/octo-pulpit-nowy"), &d));
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn command_with_cut_path_is_reread_then_runs() {
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        // pierwszy odczyt urwany po /us, drugi pelny
        let (got, _) = run_agent("build", vec!["Klikam.\n\n```bash\n/us\n```", "Klikam.\n\n```bash\n/usr/bin/env echo pelna-komenda\n```", "Gotowe."]);
        assert_eq!(got[1], "<<REREAD>>");
        assert!(got[2].starts_with("[WYNIK]") && got[2].contains("pelna-komenda"), "{}", got[2]);
        // gdy po dwoch odczytach nadal tak samo, komenda idzie, a model dostaje blad
        let (got, _) = run_agent("build", vec!["```bash\n/us\n```"; 3].into_iter().chain(["Gotowe."]).collect());
        assert_eq!(&got[1..3], ["<<REREAD>>", "<<REREAD>>"]);
        assert!(got[3].starts_with("[WYNIK]"), "{}", got[3]);
    }

    #[test]
    fn incomplete_command_after_last_reread_stops_the_whole_step() {
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let partial = "```bash\necho first\n```\n```bash\ncat <<'EOF'\npartial\n```";
        let (got, events) = run_agent("build", vec![partial; (MAX_REREADS + 1) * (MAX_REMINDERS + 1)]);
        assert_eq!(got.len(), (MAX_REREADS + 1) * (MAX_REMINDERS + 1));
        assert_eq!(got.iter().filter(|job| *job == "<<REREAD>>").count(), MAX_REREADS * (MAX_REMINDERS + 1));
        assert_eq!(got.iter().filter(|job| job.starts_with("[OCTOCODE]") && job.contains("````bash")).count(), MAX_REMINDERS);
        assert!(!events.iter().any(|event| matches!(event, Engine::Tool { .. })));
        assert!(events.iter().any(|event| matches!(event, Engine::Error(msg) if msg.contains("niekompletna"))));
        assert!(matches!(events.last(), Some(Engine::Done(1))));
    }

    #[test]
    fn badly_closed_block_is_asked_for_again_and_then_runs() {
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let bad = "```bash\ncat <<'EOF'\nopis\n```";
        let mut replies = vec![bad; MAX_REREADS + 1];
        replies.extend(["<bash>echo zle</bash>", "```bash\necho dobrze\n```", "Gotowe."]);
        let (got, evs) = run_agent("build", replies);
        assert_eq!(got.iter().filter(|j| j.starts_with("[OCTOCODE]")).count(), 2);
        assert!(got.last().unwrap().contains("dobrze") && !got.iter().any(|j| j.contains("[WYNIK") && j.contains("zle")));
        assert!(matches!(evs.last(), Some(Engine::Done(0))));
    }

    #[test]
    fn rejects_incomplete_after_last_retry() {
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let (_, evs) = run_agent("build", vec!["```bash\necho 'test\n```"; (MAX_REREADS + 1) * (MAX_REMINDERS + 1)]);
        assert!(evs.iter().any(|e|matches!(e, Engine::Error(s) if s.contains("niekompletna"))));
        assert!(!evs.iter().any(|e|matches!(e, Engine::Tool { .. })));
    }

    #[test]
    fn incomplete_commands_are_detected() {
        assert!(incomplete_cmd("cd \"/home/x"));
        assert!(incomplete_cmd("cat > a <<'EOF'\nfoo"));
        assert!(incomplete_cmd("python3 -c \"\nimport os"));
        assert!(incomplete_cmd("if true; then\necho a"));
        assert!(!incomplete_cmd("cat > a <<'EOF'\nzażółć \"\nEOF\nls -la | head"));
        assert!(!incomplete_cmd("echo 'ą' — ok"));
    }

    #[test]
    fn reprime_resends_agent_prompt_and_reports_traffic() {
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let req = DsRequest {
            text: "dalej".into(),
            agent: "build".into(),
            cwd: PathBuf::from("/tmp"),
            new_chat: false,
            send_prompt: true,
            reprime: true,
            since_prime: REPRIME_CHARS + 5,
            chat_url: None,
            ..Default::default()
        };
        let (got, evs) = run_req(req, vec!["ok"]);
        assert!(got[0].starts_with("[PRZYPOMNIENIE"), "{}", got[0]);
        assert!(got[0].contains("TRYB BUILD") && got[0].contains("[ZADANIE UZYTKOWNIKA]\ndalej"));
        // licznik ruchu zostal wyzerowany przez pelny prompt
        let traffic = evs.iter().find_map(|e| match e { Engine::DsTraffic(n) => Some(*n), _ => None });
        assert!(matches!(traffic, Some(n) if n < REPRIME_CHARS), "{traffic:?}");
    }

    #[test]
    fn long_run_has_no_step_limit_and_reprimes_midway() {
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        // 30 krokow (> dawny limit 25), potem odpowiedz bez komendy
        let mut replies: Vec<&'static str> = vec!["```bash\necho x\n```"; 30];
        replies.push("koniec");
        let req = DsRequest {
            text: "duzo".into(),
            agent: "build".into(),
            cwd: PathBuf::from("/tmp"),
            new_chat: false,
            send_prompt: false,
            reprime: false,
            // tuz przed progiem: po pierwszym kroku nastapi ponowne wyslanie promptu
            since_prime: REPRIME_CHARS - 10,
            chat_url: None,
            ..Default::default()
        };
        let (got, evs) = run_req(req, replies);
        assert_eq!(got.len(), 31, "{got:?}");
        assert!(got[1].starts_with("[PRZYPOMNIENIE"), "po przekroczeniu progu brak przypomnienia");
        assert!(got[2].starts_with("[WYNIK]"), "przypomnienie tylko raz");
        assert!(!evs.iter().any(|e| matches!(e, Engine::Error(_))), "limit krokow nadal dziala");
    }

    #[test]
    fn chat_url_is_validated_and_reported() {
        assert!(valid_chat_url_of("deepseek", "https://chat.deepseek.com/a/chat/s/0a1b-2c3d"));
        assert!(!valid_chat_url_of("deepseek", "https://evil.example/a/chat/s/x"));
        assert!(!valid_chat_url_of("deepseek", "https://chat.deepseek.com/"));
        assert!(!valid_chat_url_of("deepseek", "https://chat.deepseek.com/a/chat/s/x y"));
        assert!(!valid_chat_url_of("deepseek", "https://chat.deepseek.com/a/chat/s/x\"onload=1"));
        // pozostale strony: tylko zapisane czaty, kazdy adres tylko dla swojej strony
        assert!(valid_chat_url_of("qwen", "https://chat.qwen.ai/c/3f2a-11"));
        assert!(!valid_chat_url_of("qwen", "https://chat.qwen.ai/c/new-chat"));
        assert!(!valid_chat_url_of("deepseek", "https://chat.qwen.ai/c/3f2a-11"));
        assert!(valid_chat_url_of("zai", "https://chat.z.ai/c/abc-1"));
        assert!(valid_chat_url_of("chatgpt", "https://chatgpt.com/c/6750-ab"));
        assert!(valid_chat_url_of("chatgpt", "https://chatgpt.com/g/g-x/c/6750-ab"));
        assert!(valid_chat_url_of("kimi", "https://www.kimi.com/chat/d1e2"));
        assert!(valid_chat_url_of("kimi", "https://kimi.ai/chat/d1e2"));
        assert!(!valid_chat_url_of("kimi", "https://www.kimi.com/"));
        assert!(!valid_chat_url_of("nieznana", "https://chat.z.ai/c/abc"));
    }

    #[test]
    fn approve_waits_then_runs_or_rejects() {
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        for allow in [true, false] {
            let marker = format!("/tmp/octocode_approve_marker_{allow}");
            let _ = std::fs::remove_file(&marker);
            bridge();
            thread::sleep(Duration::from_millis(300));
            let reply: &'static str =
                Box::leak(format!("```bash\ntouch {marker}\n```").into_boxed_str());
            let ext = fake_extension(vec![reply, "koniec"]);
            let (tx, rx) = channel();
            let h = spawn_run(
                DsRequest {
                    text: "x".into(),
                    agent: "build".into(),
                    cwd: PathBuf::from("/tmp"),
                    approve: true,
                    ..Default::default()
                },
                tx,
            );
            // czeka na zatwierdzenie: nic nie uruchomione
            loop {
                let e = rx.recv_timeout(Duration::from_secs(20)).expect("timeout");
                if matches!(&e, Engine::Tool { status, .. } if status == "pending") {
                    break;
                }
            }
            thread::sleep(Duration::from_millis(500));
            assert!(!std::path::Path::new(&marker).exists(), "uruchomiono bez zgody");
            h.approval.store(if allow { 1 } else { 2 }, Ordering::SeqCst);
            loop {
                if matches!(rx.recv_timeout(Duration::from_secs(20)).expect("timeout"), Engine::Done(_)) {
                    break;
                }
            }
            assert_eq!(std::path::Path::new(&marker).exists(), allow);
            let got = ext.join().unwrap();
            if !allow {
                assert!(got[1].contains("odrzucil"), "{}", got[1]);
            }
            let _ = std::fs::remove_file(&marker);
        }
    }

    #[test]
    fn dry_run_never_executes() {
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let marker = "/tmp/octocode_dry_marker";
        let _ = std::fs::remove_file(marker);
        let req = DsRequest {
            text: "x".into(),
            agent: "build".into(),
            cwd: PathBuf::from("/tmp"),
            dry: true,
            ..Default::default()
        };
        let (got, _) = run_req(req, vec!["```bash\ntouch /tmp/octocode_dry_marker\n```"]);
        assert_eq!(got.len(), 1);
        assert!(!std::path::Path::new(marker).exists());
    }

    #[test]
    fn subagents_run_in_parallel_tabs_and_report_back() {
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        bridge();
        thread::sleep(Duration::from_millis(300));
        let marker = "/tmp/octocode_sub_marker";
        let _ = std::fs::remove_file(marker);
        // Udaje rozszerzenie: karta "main" + karty subagentow otwierane na zadanie "spawn".
        let ext = thread::spawn(move || {
            let mut got: Vec<String> = Vec::new();
            let mut subs: Vec<thread::JoinHandle<String>> = Vec::new();
            let deadline = Instant::now() + Duration::from_secs(25);
            let mut main_jobs = 0;
            while main_jobs < 2 && Instant::now() < deadline {
                let (_, body) = post("/poll", Some("moz-extension://t"), r#"{"chan":"main"}"#);
                let v: Value = serde_json::from_str(&body).unwrap();
                for c in v["spawn"].as_array().unwrap() {
                    let chan = c.as_str().unwrap().to_string();
                    subs.push(thread::spawn(move || {
                        let b = json!({"chan": chan}).to_string();
                        let job = loop {
                            let (_, body) = post("/poll", Some("moz-extension://t"), &b);
                            let v: Value = serde_json::from_str(&body).unwrap();
                            if !v["job"].is_null() {
                                break v["job"].clone();
                            }
                        };
                        let text = job["text"].as_str().unwrap().to_string();
                        let reply = if text.contains("ZADANIE:\nA") {
                            "```bash\ntouch /tmp/octocode_sub_marker\n```".to_string()
                        } else {
                            "Wynik B gotowy".to_string()
                        };
                        let r = json!({"chan":chan, "id": job["id"], "text": reply, "done": true}).to_string();
                        post("/reply", Some("moz-extension://t"), &r);
                        // subagent A dostaje wynik komendy i konczy podsumowaniem
                        if text.contains("ZADANIE:\nA") {
                            let job2 = loop {
                                let (_, body) = post("/poll", Some("moz-extension://t"), &b);
                                let v: Value = serde_json::from_str(&body).unwrap();
                                if !v["job"].is_null() {
                                    break v["job"].clone();
                                }
                            };
                            let r = json!({"chan":chan, "id": job2["id"], "text": "Wynik A gotowy", "done": true}).to_string();
                            post("/reply", Some("moz-extension://t"), &r);
                        }
                        text
                    }));
                }
                if !v["job"].is_null() {
                    main_jobs += 1;
                    got.push(v["job"]["text"].as_str().unwrap().to_string());
                    let reply = if main_jobs == 1 {
                        "Deleguje.\n```subagent\nA\n```\n```subagent\nB\n```"
                    } else {
                        "Koniec"
                    };
                    let r = json!({"id": v["job"]["id"], "text": reply, "done": true}).to_string();
                    post("/reply", Some("moz-extension://t"), &r);
                }
            }
            for h in subs {
                got.push(format!("SUB<<{}", h.join().unwrap()));
            }
            got
        });
        let (tx, rx) = channel();
        let _h = spawn_run(
            DsRequest { text: "zrob".into(), agent: "build".into(), cwd: PathBuf::from("/tmp"), ..Default::default() },
            tx,
        );
        let mut evs = Vec::new();
        loop {
            let e = rx.recv_timeout(Duration::from_secs(40)).expect("timeout");
            let done = matches!(e, Engine::Done(_));
            evs.push(e);
            if done {
                break;
            }
        }
        let got = ext.join().unwrap();
        assert!(std::path::Path::new(marker).exists(), "subagent A nie wykonal komendy");
        let _ = std::fs::remove_file(marker);
        // glowny agent dostal oba wyniki
        let report = got.iter().find(|g| g.contains("[WYNIK SUBAGENTA #1]")).expect("brak raportu");
        assert!(report.contains("Wynik A gotowy") && report.contains("[WYNIK SUBAGENTA #2]") && report.contains("Wynik B gotowy"), "{report}");
        // subagenci dostali samodzielny prompt (z protokolem, bez zlecania dalej)
        let subtext = got.iter().find(|g| g.starts_with("SUB<<") && g.contains("ZADANIE:\nA")).unwrap();
        assert!(subtext.contains("JESTES SUBAGENTEM") && !subtext.contains("```subagent"), "{subtext}");
        // chipy postepu
        assert!(evs.iter().any(|e| matches!(e, Engine::Tool { name, status, .. } if name == "subagent" && status == "completed")));
    }

    #[test]
    fn many_subagents_use_bounded_pool_and_extra_tabs_close() {
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        bridge();
        thread::sleep(Duration::from_millis(300));
        const N: usize = 12;
        let used: Arc<Mutex<HashSet<String>>> = Arc::new(Mutex::new(HashSet::new()));
        let closed: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let (u2, c2) = (used.clone(), closed.clone());
        let ext = thread::spawn(move || {
            let mut got = Vec::new();
            let mut tabs: Vec<thread::JoinHandle<()>> = Vec::new();
            let mut started: HashSet<String> = HashSet::new();
            let deadline = Instant::now() + Duration::from_secs(40);
            let mut main_jobs = 0;
            while main_jobs < 2 && Instant::now() < deadline {
                let (_, body) = post("/poll", Some("moz-extension://t"), r#"{"chan":"main"}"#);
                let v: Value = serde_json::from_str(&body).unwrap();
                for c in v["spawn"].as_array().unwrap() {
                    let chan = c.as_str().unwrap().to_string();
                    if !started.insert(chan.clone()) {
                        continue;
                    }
                    let (used, closed) = (u2.clone(), c2.clone());
                    tabs.push(thread::spawn(move || {
                        let b = json!({"chan": chan}).to_string();
                        let end = Instant::now() + Duration::from_secs(35);
                        while Instant::now() < end {
                            let (_, body) = post("/poll", Some("moz-extension://t"), &b);
                            let v: Value = serde_json::from_str(&body).unwrap();
                            if v["close"] == true {
                                closed.lock().unwrap().push(chan.clone());
                                return;
                            }
                            if v["job"].is_null() {
                                continue;
                            }
                            used.lock().unwrap().insert(chan.clone());
                            let t = v["job"]["text"].as_str().unwrap();
                            let task = t.split("ZADANIE:\n").nth(1).unwrap_or("?").lines().next().unwrap().to_string();
                            thread::sleep(Duration::from_millis(150));
                            let r = json!({"chan":chan, "id": v["job"]["id"], "text": format!("R:{task}"), "done": true}).to_string();
                            post("/reply", Some("moz-extension://t"), &r);
                        }
                    }));
                }
                if !v["job"].is_null() {
                    main_jobs += 1;
                    got.push(v["job"]["text"].as_str().unwrap().to_string());
                    let reply = if main_jobs == 1 {
                        let mut t = String::from("Deleguje.\n");
                        for i in 1..=N {
                            t.push_str(&format!("```subagent\nT{i}\n```\n"));
                        }
                        t
                    } else {
                        "Koniec".to_string()
                    };
                    let r = json!({"id": v["job"]["id"], "text": reply, "done": true}).to_string();
                    post("/reply", Some("moz-extension://t"), &r);
                }
            }
            for h in tabs {
                let _ = h.join();
            }
            got
        });
        let (tx, rx) = channel();
        let _h = spawn_run(
            DsRequest {
                text: "rój".into(),
                agent: "build".into(),
                cwd: PathBuf::from("/tmp"),
                max_agents: 5,
                ..Default::default()
            },
            tx,
        );
        loop {
            let e = rx.recv_timeout(Duration::from_secs(60)).expect("timeout");
            if matches!(e, Engine::Done(_)) {
                break;
            }
        }
        // porzadki testu: zamknij tez karty, ktore zostaja miedzy zleceniami
        for c in 1..=KEEP_TABS {
            bridge().free(&format!("deepseek:sub{c}"), true);
        }
        let got = ext.join().unwrap();
        let report = got.iter().find(|g| g.contains("[WYNIK SUBAGENTA #1]")).expect("brak raportu");
        for i in 1..=N {
            assert!(report.contains(&format!("R:T{i}\n")), "brak wyniku T{i}");
        }
        let used = used.lock().unwrap();
        assert!(used.len() <= 5 && used.iter().all(|c| valid_chan(c)), "{used:?}");
        // karty ponad KEEP_TABS (sub4, sub5) dostaly polecenie zamkniecia
        let mut closed = closed.lock().unwrap().clone();
        closed.sort();
        assert!(closed.contains(&"deepseek:sub4".to_string()) && closed.contains(&"deepseek:sub5".to_string()), "{closed:?}");
    }

    #[test]
    fn rate_limit_report_slows_dispatch_and_recovers() {
        let b = Bridge::default();
        let gap = |b: &Bridge, s: &str| b.lock().gap_ms.get(s).copied().unwrap_or(BASE_GAP_MS);
        b.rate_limited("deepseek:sub1");
        assert_eq!(gap(&b, "deepseek"), BASE_GAP_MS * 2);
        b.rate_limited("deepseek:sub2");
        assert_eq!(gap(&b, "deepseek"), BASE_GAP_MS * 4);
        assert_eq!(gap(&b, "qwen"), BASE_GAP_MS, "limit jednej strony nie zwalnia innych");
        for _ in 0..40 {
            let id = b.submit("deepseek:sub1", "test".into(), true, None, vec![], None);
            assert_eq!(b.poll("deepseek:sub1").0.unwrap().id, id);
            assert!(!b.post_reply("deepseek:sub1", id, "x".into(), true, None, None));
        }
        assert_eq!(gap(&b, "deepseek"), BASE_GAP_MS, "tempo wraca po udanych odpowiedziach");
        for _ in 0..20 {
            b.rate_limited("deepseek:sub1");
        }
        assert!(gap(&b, "deepseek") <= MAX_GAP_MS);
    }

    #[test]
    fn subagent_blocks_parse_and_chan_validation() {
        let t = "x\n```subagent\nzrob A\nwiecej\n```\n```bash\nls\n```\n```subagent\nB\n```";
        let tasks: Vec<String> = orchestra::delegations(t).into_iter().map(|d| d.task).collect();
        assert_eq!(tasks, vec!["zrob A\nwiecej", "B"]);
        assert_eq!(bash_blocks(t), vec!["ls"]);
        assert!(valid_name("main") && valid_name("sub1") && valid_name("sub50") && !valid_name("sub51") && !valid_name("sub0") && !valid_name("sub05") && !valid_name("sub") && !valid_name("../x") && !valid_name(""));
        assert!(valid_name("c1") && valid_name("c50") && !valid_name("c0") && !valid_name("c51") && !valid_name("c") && !valid_name("cx"));
        // pelne kanaly: znana strona + poprawna nazwa
        for site in SITES.iter().map(|s| s.key) {
            assert!(valid_chan(&format!("{site}:main")) && valid_chan(&format!("{site}:c7")) && valid_chan(&format!("{site}:sub50")));
        }
        assert!(!valid_chan("evil:main") && !valid_chan("qwen:c0") && !valid_chan("qwen:c51") && !valid_chan("main") && !valid_chan("qwen:") && !valid_chan(":main"));
        // stare rozszerzenie (same nazwy) = DeepSeek; smieci = deepseek:main
        assert_eq!(norm_chan(Some("sub3")), "deepseek:sub3");
        assert_eq!(norm_chan(Some("kimi:c2")), "kimi:c2");
        assert_eq!(norm_chan(Some("evil:sub1")), "deepseek:main");
        assert_eq!(norm_chan(None), "deepseek:main");
        // przydzial kanalow: rozmowy najpierw main, potem c1; subagenci sub1, sub2; zwolniony wraca do puli
        let b = Bridge::default();
        assert_eq!(
            (b.acquire("deepseek", "c"), b.acquire("deepseek", "c"), b.acquire("deepseek", "sub"), b.acquire("deepseek", "sub")),
            ("deepseek:main".into(), "deepseek:c1".into(), "deepseek:sub1".into(), "deepseek:sub2".into())
        );
        // kazda strona ma wlasne kanaly
        assert_eq!((b.acquire("qwen", "c"), b.acquire("qwen", "sub")), ("qwen:main".into(), "qwen:sub1".into()));
        b.free("deepseek:main", true);
        assert!(!b.lock().release.contains("deepseek:main"), "karty main nigdy nie zamykamy");
        assert_eq!(b.acquire("deepseek", "c"), "deepseek:main");
        b.free("deepseek:sub1", true);
        assert!(b.lock().release.contains("deepseek:sub1"));
        assert_eq!(b.acquire("deepseek", "sub"), "deepseek:sub1");
        let d = Deleg::default();
        assert!(!protocol("/tmp", true, &d, "deepseek").contains("```subagent"));
        assert!(protocol("/tmp", false, &d, "deepseek").contains("```subagent"));
        assert!(protocol("/tmp", false, &d, "deepseek").contains("```ask"));
    }

    #[test]
    fn plan_only_shows_commands() {
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let marker = "/tmp/octocode_plan_marker";
        let _ = std::fs::remove_file(marker);
        let (got, evs) = run_agent(
            "plan",
            vec!["Plan:\n```bash\ntouch /tmp/octocode_plan_marker\n```"],
        );
        assert_eq!(got.len(), 1);
        assert!(!std::path::Path::new(marker).exists(), "plan wykonal komende!");
        assert!(evs.iter().any(|e| matches!(e, Engine::Tool { status, input, .. }
            if status == "pending" && input["command"] == "touch /tmp/octocode_plan_marker")));
    }

    #[test]
    fn bridge_flow_and_origin_check() {
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let b = bridge();
        thread::sleep(Duration::from_millis(300));
        assert_eq!(post("/poll", None, "{}").0, 403);
        assert_eq!(post("/poll", Some("https://evil.example"), "{}").0, 403);

        let id = b.submit("deepseek:main", "czesc".into(), true, Some("https://chat.deepseek.com/a/chat/s/x".into()), vec![], Some(true));
        let (c, body) = post("/poll", Some("moz-extension://abc"), "{}");
        assert_eq!(c, 200);
        let v: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v["job"]["text"], "czesc");
        assert_eq!(v["job"]["new_chat"], true);
        assert_eq!(v["job"]["goto"], "https://chat.deepseek.com/a/chat/s/x");
        assert_eq!((v["job"]["site"].as_str(), v["job"]["thinking"].as_bool()), (Some("deepseek"), Some(true)));
        assert!(b.connected() && b.site_connected("deepseek"));

        let r = format!(r#"{{"id":{id},"text":"```bash\nls\n```","done":true}}"#);
        let (c, body) = post("/reply", Some("moz-extension://abc"), &r);
        assert_eq!((c, body.as_str()), (200, r#"{"cancel":false}"#));
        let rep = b.wait_reply(id, 0).unwrap();
        assert!(rep.done);
        assert_eq!(bash_blocks(&rep.text), vec!["ls"]);

        b.cancel(id);
        let (_, body) = post("/reply", Some("moz-extension://abc"), &r);
        assert_eq!(body, r#"{"cancel":true}"#);
    }

    #[test]
    fn tabs_open_at_the_domain_the_user_is_logged_in_on() {
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let b = bridge();
        thread::sleep(Duration::from_millis(300));
        let kimi = site("kimi").unwrap();
        b.lock().origins.clear();
        assert_eq!(b.home_url(kimi), "https://www.kimi.com/");
        // karta uzytkownika na www.kimi.ai: OctoCode zapamietuje domene i pod nia prosi o nowe karty
        let id = b.submit("kimi:c3", "a".into(), true, None, vec![], None);
        let (_, body) = post(
            "/poll",
            Some("moz-extension://t"),
            r#"{"chan":"kimi:main","origin":"https://www.kimi.ai","own":false}"#,
        );
        let v: Value = serde_json::from_str(&body).unwrap();
        assert!(v["spawn"].as_array().unwrap().contains(&json!("kimi:c3")), "{body}");
        assert_eq!(v["urls"]["kimi:c3"], "https://www.kimi.ai/");
        assert_eq!(b.home_url(kimi), "https://www.kimi.ai/");
        // karta otwarta przez rozszerzenie i obca domena nie zmieniaja wyboru
        b.learn_origin("kimi:main", "https://evil.example/");
        let _ = post("/ping", Some("moz-extension://t"), r#"{"chan":"kimi:c3","origin":"https://www.kimi.com","own":true}"#);
        assert_eq!(b.home_url(kimi), "https://www.kimi.ai/");
        // udana odpowiedz uczy domeny (strona dziala pod tym adresem)
        b.learn_origin("kimi:c3", "https://kimi.com/chat/abc");
        assert_eq!(b.home_url(kimi), "https://kimi.com/");
        b.cancel(id);
        b.lock().origins.clear();
    }

    #[test]
    fn extension_background_opens_main_tab_after_settle() {
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let b = bridge();
        thread::sleep(Duration::from_millis(300));
        {
            let mut g = b.lock();
            g.first_contact = Some(Instant::now());
            g.last_poll.remove("zai:main");
            g.spawned.remove("zai:main");
        }
        let id = b.submit("zai:main", "czesc".into(), true, None, vec![], None);
        // tlo rozszerzenia (bez zadnej karty czatu) dostaje prosbe o karte "main", gdy minie SETTLE
        let t0 = Instant::now();
        let (_, body) = post("/tabs", Some("moz-extension://t"), "{}");
        let v: Value = serde_json::from_str(&body).unwrap();
        assert!(v["spawn"].as_array().unwrap().contains(&json!("zai:main")), "{body}");
        assert_eq!(v["urls"]["zai:main"], "https://chat.z.ai/");
        let waited = t0.elapsed();
        assert!(waited >= Duration::from_millis(800) && waited < Duration::from_secs(5), "{waited:?}");
        assert!(b.connected(), "tlo rozszerzenia = polaczone, OctoCode nie otwiera Firefoksa sam");
        b.cancel(id);
    }

    #[test]
    fn tab_without_input_field_is_reported() {
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let b = bridge();
        thread::sleep(Duration::from_millis(300));
        let id = b.submit("chatgpt:c4", "pytanie".into(), true, None, vec![], None);
        assert_eq!(b.no_input_for("chatgpt:c4"), None);
        let _ = post("/ping", Some("moz-extension://t"), r#"{"chan":"chatgpt:c4","wait":"input"}"#);
        assert!(b.no_input_for("chatgpt:c4").is_some());
        assert!(b.site_connected("chatgpt"), "karta sie melduje, wiec nie otwieramy drugiej");
        // dlugie myslenie: karta zglasza prace strony
        assert!(!b.page_working("chatgpt:c4") && b.tab_alive("chatgpt:c4") && !b.tab_alive("chatgpt:c5"));
        let _ = post("/ping", Some("moz-extension://t"), r#"{"chan":"chatgpt:c4","working":true}"#);
        assert!(b.page_working("chatgpt:c4"));
        // stary meldunek (karta zamknieta) juz sie nie liczy
        let old = Instant::now() - Duration::from_secs(60);
        b.lock().no_input.insert("chatgpt:c4".into(), (old, old));
        assert_eq!(b.no_input_for("chatgpt:c4"), None);
        let _ = post("/ping", Some("moz-extension://t"), r#"{"chan":"chatgpt:c4","wait":"input"}"#);
        // pole sie pojawilo: karta pyta o zadania i dostaje swoje
        let (_, body) = post("/poll", Some("moz-extension://t"), r#"{"chan":"chatgpt:c4"}"#);
        let v: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v["job"]["text"], "pytanie", "{body}");
        assert_eq!(b.no_input_for("chatgpt:c4"), None);
        b.cancel(id);
    }

    #[test]
    fn jobs_go_only_to_tabs_of_their_site() {
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let b = bridge();
        thread::sleep(Duration::from_millis(300));
        let id = b.submit("qwen:c1", "pytanie".into(), true, None, vec![], None);
        // karta DeepSeek nie dostaje zadania Qwen, za to prosi rozszerzenie o karte "qwen:c1"
        let (_, body) = post("/poll", Some("moz-extension://t"), r#"{"chan":"deepseek:main"}"#);
        let v: Value = serde_json::from_str(&body).unwrap();
        assert!(v["job"].is_null(), "{body}");
        assert_eq!(v["spawn"], json!(["qwen:c1"]));
        let (_, body) = post("/poll", Some("moz-extension://t"), r#"{"chan":"qwen:c1"}"#);
        let v: Value = serde_json::from_str(&body).unwrap();
        assert_eq!((v["job"]["text"].as_str(), v["job"]["site"].as_str()), (Some("pytanie"), Some("qwen")));
        assert!(v["job"]["thinking"].is_null());
        assert!(b.site_connected("qwen"));
        b.cancel(id);
    }

    #[test]
    fn main_tab_of_a_site_is_requested_only_when_it_stays_silent() {
        let b = Bridge::default();
        b.submit("zai:main", "a".into(), true, None, vec![], None);
        b.submit("zai:sub1", "b".into(), true, None, vec![], None);
        // rozszerzenie dopiero sie odezwalo: karta "main" moze byc otwarta i zaraz zapytac
        let (_, spawn, _) = b.poll("deepseek:main");
        assert_eq!(spawn, vec!["zai:sub1".to_string()]);
        // po 30 s ciszy strony prosimy tez o jej karte "main"
        b.lock().first_contact = Some(Instant::now() - Duration::from_secs(31));
        let (_, spawn, _) = b.poll("deepseek:main");
        assert_eq!(spawn, vec!["zai:main".to_string()]);
    }

    /// Udaje rozszerzenie z kartami wielu stron: watek na kanal (poll to long-poll), nowe kanaly
    /// z `spawn`; odpowiada tekstem z `reply(kanal, tresc zadania)`. Konczy po `jobs` zadaniach.
    fn fake_sites(first: &str, reply: fn(&str, &str) -> String, jobs: usize) -> thread::JoinHandle<Vec<(String, String)>> {
        use std::sync::Arc;
        type Got = Arc<Mutex<Vec<(String, String)>>>;
        type Chans = Arc<Mutex<Vec<String>>>;
        fn tab(ch: String, reply: fn(&str, &str) -> String, got: Got, chans: Chans, stop: Arc<AtomicBool>) {
            thread::spawn(move || {
                while !stop.load(Ordering::SeqCst) {
                    let (_, body) = post("/poll", Some("moz-extension://t"), &json!({"chan": ch}).to_string());
                    let v: Value = serde_json::from_str(&body).unwrap();
                    // tylko strony tego testu (inne kanaly naleza do innych testow)
                    let first_site = chan_site(&chans.lock().unwrap()[0]).to_string();
                    let ours = |c: &str| [first_site.as_str(), "qwen", "zai"].contains(&chan_site(c));
                    for c in v["spawn"].as_array().into_iter().flatten().filter_map(|c| c.as_str()).filter(|c| ours(c)) {
                        if stop.load(Ordering::SeqCst) {
                            break;
                        }
                        let mut cs = chans.lock().unwrap();
                        if !cs.iter().any(|x| x == c) {
                            cs.push(c.to_string());
                            tab(c.to_string(), reply, got.clone(), chans.clone(), stop.clone());
                        }
                    }
                    if v["job"].is_null() {
                        continue;
                    }
                    assert_eq!(v["job"]["site"].as_str(), Some(chan_site(&ch)));
                    let text = v["job"]["text"].as_str().unwrap().to_string();
                    let b = json!({"chan":ch, "id": v["job"]["id"], "text": reply(&ch, &text), "done": true}).to_string();
                    got.lock().unwrap().push((ch.clone(), text));
                    post("/reply", Some("moz-extension://t"), &b);
                }
            });
        }
        let got: Got = Default::default();
        let chans: Chans = Arc::new(Mutex::new(vec![first.to_string()]));
        let stop = Arc::new(AtomicBool::new(false));
        tab(first.to_string(), reply, got.clone(), chans.clone(), stop.clone());
        thread::spawn(move || {
            let deadline = Instant::now() + Duration::from_secs(25);
            while got.lock().unwrap().len() < jobs && Instant::now() < deadline {
                thread::sleep(Duration::from_millis(40));
            }
            stop.store(true, Ordering::SeqCst);
            // "zamknij karte" konczy wiszace long-polle, zeby watki nie przejely zadan innych testow
            for c in chans.lock().unwrap().iter() {
                bridge().free(c, true);
            }
            let g = got.lock().unwrap().clone();
            g
        })
    }

    #[test]
    fn orchestra_sends_subagents_to_different_sites() {
        use crate::engine::TaskInfo;
        use crate::orchestra::{spawn_turn, Deleg, Exec, Mode, Turn};
        let _g = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        bridge();
        thread::sleep(Duration::from_millis(300));
        // kanaly tylko tego testu (watki atrapy moga jeszcze chwile odpytywac most)
        let ext = fake_sites(
            "kimi:c7",
            |ch, text| match chan_site(ch) {
                "kimi" if text.contains("[WYNIK SUBAGENTA") => "Gotowe: zebralem oba wyniki.".into(),
                "kimi" => "Zlecam:\n```subagent qwen\nzbadaj A\n```\n```subagent zai\nzbadaj B\n```".into(),
                "qwen" => "wynik A z qwen".into(),
                "zai" => "wynik B z zai".into(),
                s => format!("nieoczekiwana strona {s}"),
            },
            4,
        );
        let deleg = Deleg {
            engines: vec!["kimi".into(), "qwen".into(), "zai".into()],
            max_agents: 3,
            agent: "build".into(),
            ..Default::default()
        };
        let req = DsRequest {
            text: "zbadaj A i B".into(),
            agent: "build".into(),
            cwd: PathBuf::from("/tmp"),
            chan: "kimi:c7".into(),
            ..Default::default()
        };
        let (tx, rx) = channel();
        let _h = spawn_turn(
            Turn {
                exec: Exec::Web(req),
                mode: Mode::Solo,
                planner: None,
                reviewer: None,
                rounds: 1,
                task: "zbadaj A i B".into(),
                deleg,
                root: TaskInfo::new("t1", None, "kimi", "tura 1"),
            },
            tx,
        );
        let mut evs = Vec::new();
        loop {
            let e = match rx.recv_timeout(Duration::from_secs(25)) {
                Ok(e) => e,
                Err(_) => panic!("timeout; zdarzenia: {:?}", evs.iter().map(|e| format!("{e:?}").chars().take(160).collect::<String>()).collect::<Vec<_>>()),
            };
            let done = matches!(e, Engine::Done(_));
            evs.push(e);
            if done {
                break;
            }
        }
        let got = ext.join().unwrap();
        let sites: Vec<&str> = got.iter().map(|(c, _)| chan_site(c)).collect();
        assert_eq!(sites.iter().filter(|s| **s == "kimi").count(), 2, "{got:?}");
        assert!(sites.contains(&"qwen") && sites.contains(&"zai"), "{got:?}");
        // raport do orkiestratora niesie wyniki obu stron
        let report = &got.last().unwrap().1;
        assert!(report.contains("wynik A z qwen") && report.contains("wynik B z zai"), "{report}");
        // drzewo: tura i dwaj subagenci (pod tura, z prefiksem tury), wszystko zakonczone
        let mut last: std::collections::HashMap<String, TaskInfo> = Default::default();
        for e in &evs {
            if let Engine::Task(t) = e {
                last.insert(t.id.clone(), t.clone());
            }
        }
        let subs: Vec<&TaskInfo> = last.values().filter(|t| t.parent.as_deref() == Some("t1")).collect();
        assert_eq!(subs.len(), 2, "{last:?}");
        assert!(subs.iter().all(|t| t.id.starts_with("t1-sub") && t.status == "completed"), "{subs:?}");
        let mut engines: Vec<&str> = subs.iter().map(|t| t.engine.as_str()).collect();
        engines.sort();
        assert_eq!(engines, vec!["qwen", "zai"]);
        assert_eq!(last["t1"].status, "completed");
        assert!(matches!(evs.last(), Some(Engine::Done(0))));
        assert!(evs.iter().any(|e| matches!(e, Engine::Text { text, .. } if text.contains("Gotowe"))));
    }
}

#[cfg(test)]
mod desktop_tests {
    use super::*;
    #[test]
    fn all_sites_round_trip() {
        let b=Arc::new(Bridge::default());
        for site in SITES {
            let chan=format!("{}:main",site.key);
            let url=format!("{}sample",site.chat_prefixes[0]);
            assert!(valid_chat_url_of(site.key,&url));
            assert!(valid_chan(&chan));
            let id=b.submit(&chan,"ping".into(),false,Some(url.clone()),vec![],Some(false));
            let (job,_,_)=b.poll(&chan);
            let j=job.unwrap();
            assert_eq!(j.id,id);
            assert!(b.post_reply("invalid:main",id,"obca odpowiedź".into(),true,None,None));
            assert_eq!(j.goto,Some(url.clone()));
            assert!(!b.post_reply(&chan,id,"po".into(),false,None,None));
            let first=b.wait_reply(id,0).unwrap();
            assert!(!first.done);
            assert!(!b.post_reply(&chan,id,"pong".into(),true,None,Some(url)));
            let last=b.wait_reply(id,first.rev).unwrap();
            assert!(last.done && last.text=="pong");
            b.cancel(id);
        }
    }

    #[test]
    fn approvals_are_scoped_and_serialized() {
        let handle = RunHandle::default();
        let (tx, rx) = channel();
        let mut threads = Vec::new();
        for name in ["echo A", "echo B"] {
            let h = handle.child();
            let tx = tx.clone();
            threads.push(thread::spawn(move || {
                let allowed = await_approval_locked(&h, name, std::path::Path::new("/projekt"), || tx.send(name).unwrap());
                (name, allowed)
            }));
        }
        let mut ids = Vec::new();
        for _ in 0..2 {
            let command = rx.recv_timeout(Duration::from_secs(3)).unwrap();
            let (id, shown, dir) = handle.waiting.lock().unwrap().clone().unwrap();
            assert_eq!((shown.as_str(), dir.as_str()), (command, "/projekt"));
            assert!(rx.try_recv().is_err());
            ids.push(id);
            handle.approval.store(if shown=="echo A" {1} else {2}, Ordering::SeqCst);
        }
        assert_ne!(ids[0], ids[1]);
        for t in threads {
            let (name,allowed)=t.join().unwrap();
            assert_eq!(allowed,Some(name=="echo A"));
        }
    }

    #[test]
    fn actual_timeout_preserves_partial_output() {
        let start=Instant::now();
        let (rc,out)=run_cmd("echo start; sleep 90",&mut PathBuf::from("/tmp"),&AtomicBool::new(false),&AtomicBool::new(false),&mut |_|{});
        assert_eq!(rc,124);
        assert!(out.contains("start") && out.contains("TIMEOUT"));
        assert!((60..75).contains(&start.elapsed().as_secs()));
    }
}
