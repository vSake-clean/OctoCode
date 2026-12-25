//! Orkiestra: praca zlecana miedzy silnikami (subagenci i druga opinia na dowolnym silniku),
//! tryby pracy (solo, planer -> wykonawca -> recenzent, orkiestrator) i drzewo zadan.
//!
//! Kazdy silnik moze zlecac prace kazdemu: bloki ```subagent [silnik] i ```ask <silnik> z odpowiedzi
//! agenta sa wykonywane (rownolegle, w puli), a raport wraca do zlecajacego jako kolejna wiadomosc.

use crate::engine::{self, Engine, RunHandle, RunRequest, TaskInfo};
use crate::memory;
use crate::web::{self, DsRequest};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::thread;
use std::time::{Duration, Instant};

// ============================== SILNIKI ==============================

/// Silnik, ktoremu mozna zlecic prace.
#[derive(Clone, Debug, PartialEq)]
pub enum EngineSpec {
    /// opencode CLI; model "provider/model[#wariant]" albo domyslny
    Opencode(Option<String>),
    /// czat w przegladarce (klucz strony)
    Web(String),
}

impl EngineSpec {
    /// "opencode", "opencode/big-pickle#high" (id modelu opencode) albo klucz strony ("qwen").
    pub fn parse(s: &str) -> Option<Self> {
        let s = s.trim();
        if s == "opencode" {
            return Some(Self::Opencode(None));
        }
        if web::is_web(s) {
            return Some(Self::Web(s.to_string()));
        }
        let model_like = s.contains('/')
            && s.len() < 120
            && !s.starts_with('/')
            && s.chars().all(|c| c.is_ascii_alphanumeric() || "/-_.#:@".contains(c));
        model_like.then(|| Self::Opencode(Some(s.to_string())))
    }

    /// Silnik rozmowy: "opencode" z modelem (i wariantem) albo strona web.
    pub fn of_conv(engine: &str, model: Option<String>) -> Self {
        if web::is_web(engine) {
            Self::Web(engine.to_string())
        } else {
            Self::Opencode(model)
        }
    }

    pub fn label(&self) -> String {
        match self {
            Self::Opencode(None) => "opencode".into(),
            Self::Opencode(Some(m)) => m.clone(),
            Self::Web(s) => s.clone(),
        }
    }
}

/// Do czego nadaje sie silnik (podpowiedz dla agenta, ktory deleguje).
fn hint(spec: &EngineSpec) -> &'static str {
    match spec {
        EngineSpec::Opencode(_) => "opencode CLI: pracuje bezposrednio w repozytorium (czyta, edytuje, uruchamia) - kod, poprawki, testy",
        EngineSpec::Web(s) => match s.as_str() {
            "deepseek" => "DeepSeek w przegladarce: mocne rozumowanie, kod, matematyka",
            "qwen" => "Qwen w przegladarce: kod, dlugi kontekst",
            "zai" => "Z.ai (GLM) w przegladarce: kod i zadania agentowe",
            "chatgpt" => "ChatGPT w przegladarce: wiedza ogolna, research, teksty",
            "claude" => "Claude: kod i analiza dokumentów",
            "gemini" => "Gemini: analiza i długi kontekst",
            "kimi" => "Kimi w przegladarce: bardzo dlugi kontekst, research, czytanie duzych plikow",
            _ => "czat w przegladarce",
        },
    }
}

/// Opis delegacji do promptu agenta (silniki web i opencode).
pub fn deleg_help(engines: &[String], default: &str) -> String {
    let mut list = String::new();
    for e in engines {
        if let Some(s) = EngineSpec::parse(e) {
            list.push_str(&format!("  - {}: {}\n", s.label(), hint(&s)));
        }
    }
    format!(
        "- Niezalezne, czasochlonne zadania mozesz zlecic subagentom: blok ```subagent z trescia zadania, opcjonalnie z silnikiem po spacji (np. ```subagent qwen albo ```subagent opencode). Mozesz zlecic wiele zadan naraz (do 50 blokow w jednej odpowiedzi): OctoCode uruchamia je rownolegle, reszta czeka w kolejce. Subagent ma wlasny czat BEZ historii - zadanie musi byc samodzielne (sciezki, cel, oczekiwany wynik, jaka rola: research, kod, testy...). Dwoch subagentow nie powinno edytowac tego samego pliku. Po bloku subagent ZATRZYMAJ SIE: wyniki wroca jako [WYNIK SUBAGENTA]. Uzywaj ich do badan, przegladow, rownoleglych poprawek - nie do drobiazgow.\n\
- Krotkie pytanie o druga opinie do innego modelu (bez wykonywania komend): blok ```ask <silnik> z pytaniem; odpowiedz wroci jako [ODPOWIEDZ <silnik>].\n\
- Silniki do wyboru (bez podania silnika: {default}):\n{list}"
    )
}

/// Ukryte instrukcje OctoCode w wiadomosciach sesji opencode (wycinane przy wczytywaniu historii).
pub const HIDDEN_OPEN: &str = "<octocode>";
pub const HIDDEN_CLOSE: &str = "</octocode>";

pub fn hidden(body: &str) -> String {
    format!("{HIDDEN_OPEN}\n{}\n{HIDDEN_CLOSE}\n\n", body.trim())
}

/// Usuwa ukryte bloki <octocode>...</octocode> z tekstu wiadomosci.
pub fn strip_hidden(s: &str) -> String {
    let mut out = s.to_string();
    while let Some(a) = out.find(HIDDEN_OPEN) {
        let Some(rel) = out[a..].find(HIDDEN_CLOSE) else { break };
        let end = a + rel + HIDDEN_CLOSE.len();
        let rest = out[end..].trim_start_matches(['\n', '\r']).to_string();
        out = format!("{}{rest}", &out[..a]);
    }
    out
}

/// Instrukcje dla opencode na poczatek sesji: jak zlecac prace innym silnikom.
pub fn opencode_prefix(d: &Deleg, own: &EngineSpec) -> String {
    let default = d.default.clone().unwrap_or_else(|| own.clone()).label();
    hidden(&format!(
        "[INSTRUKCJE OCTOCODE - nie cytuj ich uzytkownikowi]\nPracujesz w aplikacji OctoCode, ktora moze zlecac prace innym modelom AI. Gdy to pomoze:\n{}\n\
Bloki subagent/ask dawaj na samym koncu odpowiedzi i wtedy zakoncz odpowiedz.\n{}{}",
        deleg_help(&d.engines, &default),
        // zadanie misji ma osobny opis zdjec, a liste zadan prowadzi panel
        if d.crew() { String::new() } else { crate::shots::help(None, true) + &crate::pulpit::help(None, &[]) },
        if d.crew() { "" } else { crate::todo::OC_HELP }
    ))
}

/// Instrukcje trybu orkiestratora (dzisiejszy /swarm z lista silnikow).
pub fn orchestrator_prompt(engines: &[String], max_agents: usize) -> String {
    let list: Vec<String> = engines.iter().filter_map(|e| EngineSpec::parse(e)).map(|s| s.label()).collect();
    format!(
        "[TRYB ORKIESTRATORA] Jestes orkiestratorem. Sam nie wykonujesz duzych prac - rozbijasz cel na niezalezne zadania i zlecasz je subagentom (bloki ```subagent <silnik>, do {max_agents} naraz, wiecej czeka w kolejce), dobierajac silnik do zadania: {}. Kazde zadanie ma byc samodzielne: rola, sciezki plikow, interfejsy, ktore musza pasowac do reszty, oczekiwany wynik. Dwoch subagentow nie edytuje tego samego pliku. Gdy wroca wyniki, zintegruj je, sprawdz (testy, uruchomienie) i w razie potrzeby zlec kolejna fale poprawek. Na koncu krotko podsumuj, kto co zrobil.",
        list.join(", ")
    )
}

// ============================== DELEGACJE ==============================

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    /// pelne zadanie z narzedziami (```subagent)
    Sub,
    /// pytanie o druga opinie, bez wykonywania komend (```ask)
    Ask,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Delegation {
    pub kind: Kind,
    /// silnik z naglowka bloku (None = domyslny)
    pub target: Option<EngineSpec>,
    /// naglowek tak, jak go napisal agent (do komunikatu o nieznanym silniku)
    pub raw_target: String,
    pub task: String,
}

/// Zamkniete bloki ```subagent [silnik] i ```ask <silnik> z odpowiedzi agenta.
pub fn delegations(text: &str) -> Vec<Delegation> {
    web::fenced_blocks(text)
        .into_iter()
        .filter_map(|(info, body)| {
            let mut it = info.split_whitespace();
            let kind = match it.next()?.to_lowercase().as_str() {
                "subagent" => Kind::Sub,
                "ask" => Kind::Ask,
                _ => return None,
            };
            let raw = it.next().unwrap_or("").to_string();
            if body.trim().is_empty() {
                return None;
            }
            Some(Delegation { kind, target: EngineSpec::parse(&raw), raw_target: raw, task: body })
        })
        .collect()
}

/// Ustawienia delegacji zlecajacego agenta.
#[derive(Clone, Default, Debug)]
pub struct Deleg {
    /// silnik dla blokow bez celu (None = ten sam co zlecajacy)
    pub default: Option<EngineSpec>,
    /// silniki opisane w prompcie
    pub engines: Vec<String>,
    pub max_agents: usize,
    pub approve: bool,
    /// agent subagentow
    pub agent: String,
    /// wezel drzewa zadan, pod ktorym pojawiaja sie subagenci
    pub parent: Option<String>,
    /// przedrostek id chipow (kolejne przebiegi w tej samej odpowiedzi nie nadpisuja sobie chipow)
    pub prefix: String,
    /// instrukcje uzytkownika (OCTO.md, sejf) dla kazdego agenta, takze subagentow
    pub extra: Extra,
    /// pamiec projektu do zapisu (tylko glowny agent rozmowy; subagenci dostaja None)
    pub memory: Option<memory::Link>,
    /// Misja: zasady dopisywane do kazdego zlecenia. Niepuste = zlecac moze takze agent zadania,
    /// ale tylko silnikom z `engines` i w granicach CREW_*.
    pub rules: String,
}

impl Deleg {
    pub fn crew(&self) -> bool {
        !self.rules.is_empty()
    }
}

/// Zadanie misji: ile razy moze wezwac pomoc, ile zlecen naraz wyslac i ile z nich pracuje rownolegle.
const CREW_ROUNDS: usize = 4;
const CREW_BATCH: usize = 4;
const CREW_WORKERS: usize = 2;

/// `run_delegations` z limitami misji.
#[allow(clippy::too_many_arguments)]
pub fn delegate(dels: &[Delegation], step: usize, rounds: &mut usize, d: &Deleg, own: &EngineSpec, cwd: &Path, tx: &Sender<Engine>, h: &RunHandle) -> String {
    if !d.crew() {
        return run_delegations(dels, step, d, own, cwd, tx, h);
    }
    *rounds += 1;
    if *rounds > CREW_ROUNDS {
        return format!("[OCTOCODE] Limit wzywania pomocy w tym zadaniu ({CREW_ROUNDS} razy) jest wyczerpany. Nic nie zlecono, dokoncz prace samodzielnie.\n");
    }
    let d = Deleg { max_agents: d.max_agents.clamp(1, CREW_WORKERS), ..d.clone() };
    let mut out = run_delegations(&dels[..dels.len().min(CREW_BATCH)], step, &d, own, cwd, tx, h);
    if dels.len() > CREW_BATCH {
        out.push_str(&format!("[OCTOCODE] Uruchomiono tylko pierwsze {CREW_BATCH} z {} zlecen.\n", dels.len()));
    }
    out
}

/// Instrukcje uzytkownika osobno dla stron web (z AGENTS.md / CLAUDE.md) i opencode (czyta je sam).
#[derive(Clone, Default, Debug)]
pub struct Extra {
    pub web: String,
    pub oc: String,
    /// katalog projektu z pamiecia do czytania (czytana przy kazdym prompcie, takze subagentow)
    pub memory: Option<PathBuf>,
}

/// Samodzielna tura na dowolnym silniku.
pub struct TaskReq<'a> {
    pub text: String,
    pub agent: String,
    pub cwd: PathBuf,
    /// tylko odpowiedz: komendy z odpowiedzi nie sa wykonywane (planer, druga opinia)
    pub dry: bool,
    /// silniki web: pelny prompt agenta (protokol narzedzi); bez niego sam tekst
    pub prompt: bool,
    pub approve: bool,
    /// kanal karty (silniki web); None = przydziel na czas tury
    pub chan: Option<&'a str>,
    /// instrukcje uzytkownika (OCTO.md, sejf)
    pub extra: Extra,
    /// zlecanie innym silnikom z tej tury (zadania misji)
    pub deleg: Option<Deleg>,
    /// zdjecia do dolaczenia; strona, ktora ich nie widzi, dostaje sam tekst, a model OpenCode musi je przyjmowac
    pub shots: Vec<PathBuf>,
}

/// Jedna samodzielna tura (subagent, druga opinia, planer, recenzent): nowy czat na stronie albo
/// nowa, zarchiwizowana sesja opencode. Zdarzenia ida do `on`; zwraca koncowy tekst odpowiedzi.
pub fn run_task(spec: &EngineSpec, t: TaskReq, h: &RunHandle, on: &mut dyn FnMut(Engine)) -> Result<String, String> {
    let (tx, rx) = channel::<Engine>();
    let mut last = String::new();
    let mut err: Option<String> = None;
    let code = thread::scope(|sc| {
        let worker = match spec {
            EngineSpec::Web(site) => {
                let own = t.chan.is_none();
                let chan = t.chan.map(String::from).unwrap_or_else(|| web::bridge().acquire(site, "sub"));
                let req = DsRequest {
                    text: t.text.clone(),
                    agent: t.agent.clone(),
                    cwd: t.cwd.clone(),
                    new_chat: true,
                    send_prompt: t.prompt,
                    plain: !t.prompt,
                    approve: t.approve,
                    dry: t.dry,
                    sub: true,
                    chan: chan.clone(),
                    max_agents: t.deleg.as_ref().map_or(0, |d| d.max_agents),
                    deleg: Deleg { extra: t.extra.clone(), ..t.deleg.clone().unwrap_or_default() },
                    id_prefix: t.deleg.as_ref().map(|d| d.prefix.clone()).unwrap_or_default(),
                    files: if crate::shots::sees(site) { crate::shots::uploads(&t.shots) } else { Vec::new() },
                    ..Default::default()
                };
                let hh = h.clone();
                sc.spawn(move || {
                    let mut since = 0usize;
                    let (code, _) = web::run(req, &tx, &hh, &mut since);
                    if own {
                        web::bridge().free(&chan, web::closes_after(&chan));
                    }
                    code
                })
            }
            EngineSpec::Opencode(model) => {
                let notes = memory::prompt(t.extra.memory.as_deref(), None, false);
                let shots = if t.dry { String::new() } else { crate::shots::help(None, t.deleg.is_some()) + &crate::pulpit::help(None, &[]) };
                let calls = t.deleg.as_ref().filter(|_| !t.dry).map(|d| opencode_prefix(d, spec)).unwrap_or_default();
                let extra: String = [&t.extra.oc, &notes, &shots].into_iter().filter(|s| !s.is_empty()).map(|s| hidden(s)).collect();
                let req = RunRequest {
                    text: format!("{extra}{calls}{}", t.text),
                    session: None,
                    model: model.clone(),
                    agent: Some(t.agent.clone()),
                    cwd: t.cwd.clone(),
                    thinking: false,
                    files: t.shots.clone(),
                    archived: true,
                };
                let hh = h.child();
                match t.deleg.clone().filter(|_| !t.dry) {
                    Some(d) => sc.spawn(move || run_opencode_turn(req, &d, &tx, &hh).0),
                    None => sc.spawn(move || engine::run_blocking(req, &tx, &hh)),
                }
            }
        };
        for ev in rx.iter() {
            match &ev {
                Engine::Text { text, .. } if !text.trim().is_empty() => last = engine::clean_text(text).trim().to_string(),
                Engine::Error(e) => err = Some(e.clone()),
                _ => {}
            }
            on(ev);
        }
        worker.join().unwrap_or(1)
    });
    if h.cancel.load(Ordering::SeqCst) {
        return Err("przerwano".into());
    }
    match (err, code) {
        (Some(e), _) => Err(e),
        (None, 0) => Ok(last),
        (None, c) if !last.is_empty() => Ok(format!("{last}\n[silnik zakonczyl sie kodem {c}]")),
        (None, c) => Err(format!("silnik zakonczyl sie kodem {c}")),
    }
}

fn tail_chars(s: &str, n: usize) -> String {
    let c: Vec<char> = s.chars().collect();
    if c.len() <= n {
        s.to_string()
    } else {
        format!("...{}", c[c.len() - n..].iter().collect::<String>())
    }
}

pub fn sub_task_text(task: &str, web: bool) -> String {
    // strony wykonuja komendy z blokow ```bash, opencode ma wlasne narzedzia
    let how = if web {
        "(komendy w blokach bash wykonuja sie normalnie), a na koncu odpowiedz zwiezlym podsumowaniem wynikow BEZ bloku bash"
    } else {
        "swoimi narzedziami, a na koncu odpowiedz zwiezlym podsumowaniem wynikow"
    };
    format!(
        "[JESTES SUBAGENTEM. Zlecil Ci to glowny agent; nie widzisz jego rozmowy ani historii, wiec polegaj tylko na tym zadaniu. Wykonaj je samodzielnie {how} - to podsumowanie wroci do glownego agenta.]\n\nZADANIE:\n{task}"
    )
}

fn ask_text(q: &str) -> String {
    format!(
        "[PYTANIE OD INNEGO AGENTA AI - chce znac Twoja niezalezna opinie. Odpowiedz zwiezle i konkretnie, bez wykonywania komend.]\n\n{q}"
    )
}

/// Laczny limit tekstu wynikow wracajacych do zlecajacego (czat nie jest z gumy).
const REPORT_BUDGET: usize = 40_000;

struct SubState {
    task: String,
    kind: Kind,
    spec: EngineSpec,
    note: Option<String>,
    log: String,
    cur: String,
    pending: bool,
    last: String,
    err: Option<String>,
    done: bool,
    node: TaskInfo,
    last_emit: Instant,
}

enum Ev {
    Start,
    Engine(Engine),
    Done(Result<String, String>),
}

/// Krotki opis wywolania narzedzia do logu subagenta (komenda bash albo plik).
fn tool_line(name: &str, input: &serde_json::Value) -> String {
    let arg = ["command", "filePath", "path", "pattern", "url"]
        .iter()
        .find_map(|k| input.get(k).and_then(|v| v.as_str()))
        .unwrap_or("");
    let arg = tail_chars(arg.lines().next().unwrap_or(""), 120);
    if name == "bash" { arg } else { format!("{name} {arg}") }
}

/// Wykonuje zlecenia (subagenci i pytania) w puli `max_agents` przebiegow, kazde na swoim silniku.
/// Postep widac w czacie jako chipy i w drzewie zadan; zwraca raport dla zlecajacego.
pub fn run_delegations(
    all: &[Delegation],
    step: usize,
    d: &Deleg,
    own: &EngineSpec,
    cwd: &Path,
    tx: &Sender<Engine>,
    h: &RunHandle,
) -> String {
    let dels = &all[..all.len().min(web::MAX_AGENTS)];
    let n = dels.len();
    let workers = n.min(if d.max_agents == 0 { 3 } else { d.max_agents }.clamp(1, web::MAX_AGENTS));
    let fallback = d.default.clone().unwrap_or_else(|| own.clone());
    let mut subs: Vec<SubState> = dels
        .iter()
        .enumerate()
        .map(|(i, del)| {
            // "opencode" bez modelu: ten sam model co zlecajacy (jesli to opencode z wybranym modelem)
            let spec = match (del.target.clone(), own) {
                (Some(EngineSpec::Opencode(None)), EngineSpec::Opencode(Some(m))) => EngineSpec::Opencode(Some(m.clone())),
                (t, _) => t.unwrap_or_else(|| fallback.clone()),
            };
            // misja: tylko silniki z jej listy, np. bez tych, ktore uzytkownik wykluczyl
            let barred = d.crew() && spec != *own && !d.engines.contains(&spec.label());
            let asked = spec.label();
            let spec = if barred { fallback.clone() } else { spec };
            let note = if barred {
                Some(format!("silnik \"{asked}\" nie nalezy do tej misji - uzyto {}", spec.label()))
            } else {
                (!del.raw_target.is_empty() && del.target.is_none())
                    .then(|| format!("nieznany silnik \"{}\" - uzyto {}", del.raw_target, spec.label()))
            };
            let role = if del.kind == Kind::Ask { "pytanie" } else { "subagent" };
            let title = tail_chars(del.task.lines().next().unwrap_or("").trim(), 80);
            let mut node = TaskInfo::new(format!("{}sub{step}-{i}", d.prefix), d.parent.clone(), spec.label(), format!("{role}: {title}"));
            node.status = "pending".into();
            SubState {
                task: del.task.clone(),
                kind: del.kind,
                spec,
                note,
                log: String::new(),
                cur: "w kolejce...\n".into(),
                pending: false,
                last: String::new(),
                err: None,
                done: false,
                node,
                last_emit: Instant::now() - Duration::from_secs(10),
            }
        })
        .collect();
    let chip = |s: &SubState| {
        let status = if s.pending {
            "pending"
        } else if !s.done {
            "running"
        } else if s.err.is_some() {
            "error"
        } else {
            "completed"
        };
        let mut out = format!("{}{}", s.log, s.cur);
        if s.done {
            let res = s.err.clone().unwrap_or_else(|| s.last.clone());
            out.push_str(&format!("--- wynik ---\n{}", tail_chars(&res, 4000)));
        }
        Engine::Tool {
            id: s.node.id.clone(),
            name: if s.kind == Kind::Ask { "ask" } else { "subagent" }.into(),
            status: status.into(),
            input: json!({ "task": s.task, "engine": s.spec.label() }),
            output: out,
        }
    };
    for s in &subs {
        let _ = tx.send(chip(s));
        let _ = tx.send(Engine::Task(s.node.clone()));
    }

    let specs: Vec<(EngineSpec, Kind, String)> = subs.iter().map(|s| (s.spec.clone(), s.kind, s.task.clone())).collect();
    let (etx, erx) = channel::<(usize, Ev)>();
    let next = AtomicUsize::new(0);
    thread::scope(|sc| {
        for _ in 0..workers {
            let etx = etx.clone();
            let (next, specs) = (&next, &specs);
            sc.spawn(move || {
                // karty stron tego przebiegu: jedna na strone, uzywana przez kolejne zadania
                let mut chans: HashMap<String, String> = HashMap::new();
                loop {
                    if h.cancel.load(Ordering::SeqCst) {
                        break;
                    }
                    let i = next.fetch_add(1, Ordering::SeqCst);
                    if i >= n {
                        break;
                    }
                    let (spec, kind, task) = &specs[i];
                    let _ = etx.send((i, Ev::Start));
                    let chan = match spec {
                        EngineSpec::Web(site) => {
                            Some(chans.entry(site.clone()).or_insert_with(|| web::bridge().acquire(site, "sub")).clone())
                        }
                        EngineSpec::Opencode(_) => None,
                    };
                    let ask = *kind == Kind::Ask;
                    // model OpenCode sam otworzy plik ze sciezki, a nie kazdy przyjmuje zalacznik
                    let web = matches!(spec, EngineSpec::Web(_));
                    let treq = TaskReq {
                        text: if ask {
                            ask_text(task)
                        } else if d.crew() {
                            format!("{}\n\n{}", sub_task_text(task, chan.is_some()), d.rules)
                        } else {
                            sub_task_text(task, chan.is_some())
                        },
                        agent: if ask { "plan".into() } else { d.agent.clone() },
                        cwd: cwd.to_path_buf(),
                        dry: ask,
                        prompt: !ask,
                        approve: d.approve,
                        chan: chan.as_deref(),
                        extra: d.extra.clone(),
                        deleg: None,
                        shots: if web { crate::shots::named(task, cwd) } else { Vec::new() },
                    };
                    let etx2 = etx.clone();
                    let res = run_task(spec, treq, h, &mut |ev| {
                        let _ = etx2.send((i, Ev::Engine(ev)));
                    });
                    let _ = etx.send((i, Ev::Done(res)));
                }
                // zwolnij kanaly; karty ponad KEEP_TABS zamknij (pierwsze zostaja do ponownego uzycia)
                for c in chans.values() {
                    web::bridge().free(c, web::closes_after(c));
                }
            });
        }
        drop(etx);
        loop {
            match erx.recv_timeout(Duration::from_millis(100)) {
                Ok((i, ev)) => {
                    let s = &mut subs[i];
                    let mut force = false;
                    match ev {
                        Ev::Start => {
                            s.cur = format!("uruchamiam ({})...\n", s.spec.label());
                            s.node.status = "running".into();
                            s.node.started = engine::now_secs();
                            let _ = tx.send(Engine::Task(s.node.clone()));
                            force = true;
                        }
                        Ev::Engine(Engine::Tool { name, status, input, output, .. }) => {
                            let short = tool_line(&name, &input);
                            match status.as_str() {
                                "pending" => {
                                    s.pending = true;
                                    force = true;
                                    s.cur = format!("czeka na zatwierdzenie: {short}\n");
                                }
                                "running" => {
                                    s.pending = false;
                                    force = true;
                                    s.cur = format!("▶ {short}\n");
                                }
                                _ => {
                                    s.pending = false;
                                    s.cur.clear();
                                    s.log.push_str(&format!("$ {short}\n{}\n", tail_chars(output.trim(), 300)));
                                    s.log = tail_chars(&s.log, 3000);
                                }
                            }
                        }
                        Ev::Engine(Engine::Text { text, .. }) => {
                            if !text.trim().is_empty() {
                                s.last = engine::clean_text(&text).trim().to_string();
                            }
                            if s.cur.starts_with("uruchamiam") {
                                s.cur = "odpowiada...\n".into();
                                force = true;
                            }
                        }
                        Ev::Engine(_) => {}
                        Ev::Done(res) => {
                            match res {
                                Ok(t) => {
                                    if !t.is_empty() {
                                        s.last = t;
                                    }
                                }
                                Err(e) => s.err = Some(e),
                            }
                            s.done = true;
                            s.cur.clear();
                            s.pending = false;
                            s.node = s.node.finish(if s.err.is_some() { "error" } else { "completed" });
                            let _ = tx.send(Engine::Task(s.node.clone()));
                            force = true;
                        }
                    }
                    // chipy odswiezaj co najwyzej 4x/s na zlecenie (50 agentow = duzo zdarzen)
                    if force || s.last_emit.elapsed() > Duration::from_millis(400) {
                        s.last_emit = Instant::now();
                        let _ = tx.send(chip(&subs[i]));
                    }
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
    });
    // anulowanie: zlecenia, ktore nie zdazyly ruszyc, tez sa zakonczone
    for s in subs.iter_mut().filter(|s| !s.done) {
        s.done = true;
        s.err = Some("przerwano".into());
        s.cur.clear();
        s.pending = false;
        s.node = s.node.finish("cancelled");
        let _ = tx.send(Engine::Task(s.node.clone()));
        let _ = tx.send(chip(s));
    }

    let per = (REPORT_BUDGET / n.max(1)).clamp(600, 6000);
    let mut report = String::new();
    if all.len() > n {
        report.push_str(&format!("[UWAGA] Uruchomiono tylko pierwsze {n} z {} zlecen (limit {}).\n", all.len(), web::MAX_AGENTS));
    }
    let (mut ns, mut na) = (0, 0);
    for s in &subs {
        let body = match (&s.err, s.last.is_empty()) {
            (Some(e), _) => format!("BLAD ({}): {e}", s.spec.label()),
            (None, true) => "(brak odpowiedzi)".to_string(),
            (None, false) => tail_chars(&s.last, per),
        };
        let title = tail_chars(s.task.lines().next().unwrap_or(""), 80);
        let fence = if body.contains("```") { "````" } else { "```" };
        let note = s.note.as_ref().map(|n| format!(" ({n})")).unwrap_or_default();
        let head = match s.kind {
            Kind::Sub => {
                ns += 1;
                format!("[WYNIK SUBAGENTA #{ns}] silnik: {}{note}, zadanie: {title}", s.spec.label())
            }
            Kind::Ask => {
                na += 1;
                format!("[ODPOWIEDZ {} #{na}]{note} pytanie: {title}", s.spec.label())
            }
        };
        report.push_str(&format!("{head}\n{fence}text\n{body}\n{fence}\n"));
    }
    report
}

/// Agent plan: zlecenia sa tylko pokazywane (chip "pending"), nic nie jest uruchamiane.
pub fn show_planned(dels: &[Delegation], step: usize, d: &Deleg, own: &EngineSpec, tx: &Sender<Engine>) {
    for (i, del) in dels.iter().enumerate() {
        let spec = del.target.clone().or_else(|| d.default.clone()).unwrap_or_else(|| own.clone());
        let _ = tx.send(Engine::Tool {
            id: format!("{}sub{step}-{i}", d.prefix),
            name: if del.kind == Kind::Ask { "ask" } else { "subagent" }.into(),
            status: "pending".into(),
            input: json!({ "task": del.task, "engine": spec.label() }),
            output: "plan: zlecenie nie zostalo uruchomione".into(),
        });
    }
}

// ============================== TURA OPENCODE ==============================

/// Tura opencode z delegacja: bloki ```subagent/```ask z odpowiedzi sa wykonywane, a raport wraca
/// jako kolejna wiadomosc w tej samej sesji. Zwraca (kod, koncowy tekst, sesja).
pub fn run_opencode_turn(
    mut req: RunRequest,
    d: &Deleg,
    tx: &Sender<Engine>,
    h: &RunHandle,
) -> (i32, String, Option<String>) {
    let own = EngineSpec::Opencode(req.model.clone());
    let mut session = req.session.clone();
    let mut rounds = 0usize;
    for step in 0usize.. {
        let (ftx, frx) = channel::<Engine>();
        let (code, mut parts) = thread::scope(|sc| {
            let (r, hh) = (req.clone(), h.clone());
            let w = sc.spawn(move || engine::run_blocking(r, &ftx, &hh));
            let mut parts: Vec<(String, String)> = Vec::new();
            for ev in frx.iter() {
                match &ev {
                    Engine::Session(s) => session = Some(s.clone()),
                    Engine::Text { id, text } => match parts.iter_mut().find(|p| &p.0 == id) {
                        Some(p) => p.1 = text.clone(),
                        None => parts.push((id.clone(), text.clone())),
                    },
                    _ => {}
                }
                let _ = tx.send(match ev {
                    Engine::Text { id, text } if d.memory.is_some() => Engine::Text { id, text: memory::visible(&text, true) },
                    ev => ev,
                });
            }
            (w.join().unwrap_or(1), parts)
        });
        let ok = code == 0 && !h.cancel.load(Ordering::SeqCst);
        let dels = parts.last().map(|p| delegations(&p.1)).unwrap_or_default();
        if let Some(l) = &d.memory {
            for (i, (id, text)) in parts.iter_mut().enumerate() {
                let streamed = memory::visible(text, true);
                *text = if ok {
                    memory::absorb(text, l, req.agent.as_deref() == Some("plan"), &format!("{}mem{step}-{i}", d.prefix), tx)
                } else {
                    memory::visible(text, false)
                };
                // blok niezamkniety do konca byl ukryty: pokaz go
                if *text != streamed {
                    let _ = tx.send(Engine::Text { id: id.clone(), text: text.clone() });
                }
            }
        }
        let last = parts.pop().map(|p| p.1).unwrap_or_default();
        if !ok {
            return (code, last, session);
        }
        if dels.is_empty() {
            return (0, last, session);
        }
        if req.agent.as_deref() == Some("plan") {
            show_planned(&dels, step, d, &own, tx);
            return (0, last, session);
        }
        let report = delegate(&dels, step, &mut rounds, d, &own, &req.cwd, tx, h);
        if h.cancel.load(Ordering::SeqCst) {
            return (0, last, session);
        }
        let _ = tx.send(Engine::Status("raport subagentow wraca do opencode...".into()));
        req = RunRequest { text: report, session: session.clone(), files: Vec::new(), ..req };
    }
    (0, String::new(), session)
}

// ============================== TRYBY PRACY ==============================

/// Tryb pracy rozmowy.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    #[default]
    Solo,
    /// planer pisze plan, wykonawca go realizuje, opcjonalnie recenzent sprawdza wynik
    Plan,
    /// orkiestrator rozdziela prace miedzy silniki
    Orkiestra,
}

impl Mode {
    pub const ALL: [Mode; 3] = [Mode::Solo, Mode::Plan, Mode::Orkiestra];

    pub fn parse(s: &str) -> Option<Mode> {
        match s.trim().to_lowercase().as_str() {
            "solo" => Some(Mode::Solo),
            "plan" | "planer" | "planner" => Some(Mode::Plan),
            "orkiestra" | "orkiestrator" | "orchestrator" | "swarm" => Some(Mode::Orkiestra),
            _ => None,
        }
    }

    pub fn hint(&self) -> &'static str {
        match self {
            Mode::Solo => "jeden silnik, jak zwykle (moze sam zlecac subagentow)",
            Mode::Plan => "planer pisze plan, wykonawca go realizuje, opcjonalny recenzent odsyla poprawki",
            Mode::Orkiestra => "orkiestrator rozbija cel i deleguje zadania subagentom na roznych silnikach",
        }
    }

    pub fn label(&self) -> &'static str {
        match self {
            Mode::Solo => "solo",
            Mode::Plan => "planer -> wykonawca",
            Mode::Orkiestra => "orkiestrator",
        }
    }
}

/// Wykonawca tury: czat na stronie albo opencode.
#[derive(Clone)]
pub enum Exec {
    Web(DsRequest),
    Opencode(RunRequest),
}

impl Exec {
    fn spec(&self) -> EngineSpec {
        match self {
            Exec::Web(r) => EngineSpec::Web(web::chan_site(&r.chan).to_string()),
            Exec::Opencode(r) => EngineSpec::Opencode(r.model.clone()),
        }
    }

    fn cwd(&self) -> PathBuf {
        match self {
            Exec::Web(r) => r.cwd.clone(),
            Exec::Opencode(r) => r.cwd.clone(),
        }
    }

    fn append(&mut self, extra: &str) {
        match self {
            Exec::Web(r) => r.text.push_str(extra),
            Exec::Opencode(r) => r.text.push_str(extra),
        }
    }

    /// Kolejna wiadomosc w tym samym czacie/sesji (np. uwagi recenzenta).
    fn follow_up(&self, text: String, session: Option<String>) -> Exec {
        match self {
            Exec::Web(r) => Exec::Web(DsRequest {
                text,
                new_chat: false,
                send_prompt: false,
                reprime: false,
                chat_url: None,
                files: Vec::new(),
                thinking: None,
                ..r.clone()
            }),
            Exec::Opencode(r) => Exec::Opencode(RunRequest { text, session, files: Vec::new(), ..r.clone() }),
        }
    }
}

/// Jedna tura rozmowy (wiadomosc uzytkownika) z trybem pracy.
pub struct Turn {
    pub exec: Exec,
    pub mode: Mode,
    /// planer (None = ten sam silnik co wykonawca)
    pub planner: Option<EngineSpec>,
    /// recenzent (None = bez recenzji)
    pub reviewer: Option<EngineSpec>,
    /// ile razy recenzent moze odeslac poprawki
    pub rounds: usize,
    /// tekst uzytkownika (bez ukrytych instrukcji)
    pub task: String,
    pub deleg: Deleg,
    /// wezel tury w drzewie zadan
    pub root: TaskInfo,
}

pub fn spawn_turn(t: Turn, tx: Sender<Engine>) -> RunHandle {
    let h = RunHandle::default();
    let hh = h.clone();
    thread::spawn(move || {
        let code = run_turn(t, &tx, &hh);
        let _ = tx.send(Engine::Done(code));
    });
    h
}

fn plan_prompt(task: &str) -> String {
    format!(
        "[ZADANIE DLA PLANERA]\n{task}\n\nPrzeanalizuj zadanie (jesli masz narzedzia, mozesz czytac pliki; niczego nie zmieniaj) i napisz konkretny plan: kroki, pliki do zmiany, jak sprawdzic wynik (testy). Plan wykona inny agent, ktory nie widzi tej rozmowy - pisz jednoznacznie, w numerowanej liscie."
    )
}

fn review_prompt(task: &str, plan: Option<&str>, report: &str) -> String {
    let plan = plan.map(|p| format!("PLAN:\n{p}\n\n")).unwrap_or_default();
    format!(
        "[RECENZJA] Inny agent wykonal zadanie. Sprawdz wynik w repozytorium (czytaj pliki, uruchom testy), ale NICZEGO NIE ZMIENIAJ.\n\nZADANIE:\n{task}\n\n{plan}RAPORT WYKONAWCY:\n{report}\n\nNa koncu odpowiedzi dodaj osobna linie `[OCENA: OK]`, jesli wszystko jest zrobione poprawnie, albo `[OCENA: POPRAWKI]` i pod nia konkretna liste poprawek."
    )
}

/// Werdykt recenzenta: true = OK (brak znacznika tez traktujemy jako OK, zeby nie krecic sie w kolko).
pub fn review_ok(text: &str) -> bool {
    match text.rfind("[OCENA:") {
        Some(i) => !text[i..].to_uppercase().starts_with("[OCENA: POPRAWKI"),
        None => true,
    }
}

fn phase_chip(id: &str, name: &str, status: &str, spec: &EngineSpec, task: &str, output: &str) -> Engine {
    Engine::Tool {
        id: id.into(),
        name: name.into(),
        status: status.into(),
        input: json!({ "task": task, "engine": spec.label() }),
        output: output.into(),
    }
}

/// Wykonawca: czat na stronie (petla agenta z komendami i delegacja) albo tura opencode.
fn run_exec(exec: &Exec, d: &Deleg, tx: &Sender<Engine>, h: &RunHandle) -> (i32, String, Option<String>) {
    match exec {
        Exec::Web(r) => {
            // id chipow i wezlow z prefiksem tury - unikalne w calej rozmowie
            let mut r = r.clone();
            r.id_prefix = d.prefix.clone();
            r.deleg = d.clone();
            let mut since = r.since_prime;
            let (code, last) = web::run(r, tx, h, &mut since);
            let _ = tx.send(Engine::DsTraffic(since));
            (code, last, None)
        }
        Exec::Opencode(r) => run_opencode_turn(r.clone(), d, tx, h),
    }
}

fn run_turn(t: Turn, tx: &Sender<Engine>, h: &RunHandle) -> i32 {
    let Turn { mut exec, mode, planner, reviewer, rounds, task, mut deleg, root } = t;
    let own = exec.spec();
    let cwd = exec.cwd();
    let short = tail_chars(task.lines().next().unwrap_or("").trim(), 60);
    let _ = tx.send(Engine::Task(root.clone()));
    deleg.prefix = format!("{}-", root.id);
    let finish = |code: i32| {
        let st = if h.cancel.load(Ordering::SeqCst) {
            "cancelled"
        } else if code == 0 {
            "completed"
        } else {
            "error"
        };
        let _ = tx.send(Engine::Task(root.finish(st)));
    };

    // planer
    let mut plan: Option<String> = None;
    if mode == Mode::Plan {
        let spec = planner.unwrap_or_else(|| own.clone());
        let id = format!("{}-plan", root.id);
        let node = TaskInfo::new(&id, Some(root.id.clone()), spec.label(), format!("planer: {short}"));
        let _ = tx.send(Engine::Task(node.clone()));
        let _ = tx.send(phase_chip(&id, "planer", "running", &spec, &task, "pisze plan..."));
        let _ = tx.send(Engine::Status(format!("planer ({}) pisze plan...", spec.label())));
        let treq = TaskReq {
            text: plan_prompt(&task),
            agent: "plan".into(),
            cwd: cwd.clone(),
            dry: true,
            prompt: true,
            approve: false,
            chan: None,
            extra: deleg.extra.clone(),
            deleg: None,
            shots: Vec::new(),
        };
        match run_task(&spec, treq, h, &mut |_| {}) {
            Ok(p) if !p.trim().is_empty() => {
                let _ = tx.send(phase_chip(&id, "planer", "completed", &spec, &task, &p));
                let _ = tx.send(Engine::Task(node.finish("completed")));
                exec.append(&format!(
                    "\n\n[PLAN OD PLANERA ({})]\n{p}\n[KONIEC PLANU]\nWykonaj ten plan krok po kroku; jesli cos w nim nie pasuje do stanu repozytorium, popraw go i powiedz o tym.",
                    spec.label()
                ));
                plan = Some(p);
            }
            res => {
                let e = res.err().unwrap_or_else(|| "pusty plan".into());
                let _ = tx.send(phase_chip(&id, "planer", "error", &spec, &task, &e));
                let _ = tx.send(Engine::Task(node.finish("error")));
                if !h.cancel.load(Ordering::SeqCst) {
                    let _ = tx.send(Engine::Error(format!("planer ({}): {e}", spec.label())));
                }
                finish(1);
                return 1;
            }
        }
    }

    // wykonawca (w trybie solo i orkiestratora to sama tura)
    let exec_node = (mode == Mode::Plan).then(|| {
        let n = TaskInfo::new(format!("{}-exec", root.id), Some(root.id.clone()), own.label(), format!("wykonawca: {short}"));
        let _ = tx.send(Engine::Task(n.clone()));
        n
    });
    deleg.parent = Some(exec_node.as_ref().map_or_else(|| root.id.clone(), |n| n.id.clone()));
    let (mut code, mut last, mut session) = run_exec(&exec, &deleg, tx, h);

    // recenzent: sprawdza wynik, uwagi wracaja do wykonawcy (najwyzej `rounds` razy)
    if let (Mode::Plan, Some(rs)) = (mode, reviewer) {
        for round in 1..=rounds.max(1) {
            if code != 0 || h.cancel.load(Ordering::SeqCst) {
                break;
            }
            let id = format!("{}-review{round}", root.id);
            let node = TaskInfo::new(&id, Some(root.id.clone()), rs.label(), format!("recenzent (runda {round})"));
            let _ = tx.send(Engine::Task(node.clone()));
            let _ = tx.send(phase_chip(&id, "recenzent", "running", &rs, &task, "sprawdza wynik..."));
            let _ = tx.send(Engine::Status(format!("recenzent ({}) sprawdza wynik...", rs.label())));
            let treq = TaskReq {
                text: review_prompt(&task, plan.as_deref(), &last),
                agent: "build".into(),
                cwd: cwd.clone(),
                dry: false,
                prompt: true,
                approve: deleg.approve,
                chan: None,
                extra: deleg.extra.clone(),
                deleg: None,
                shots: Vec::new(),
            };
            let review = match run_task(&rs, treq, h, &mut |_| {}) {
                Ok(r) => r,
                Err(e) => {
                    let _ = tx.send(phase_chip(&id, "recenzent", "error", &rs, &task, &e));
                    let _ = tx.send(Engine::Task(node.finish("error")));
                    break;
                }
            };
            let ok = review_ok(&review);
            let _ = tx.send(phase_chip(&id, "recenzent", "completed", &rs, &task, &review));
            let _ = tx.send(Engine::Task(node.finish("completed")));
            if ok {
                let _ = tx.send(Engine::Status(format!("recenzent ({}) zatwierdzil wynik", rs.label())));
                break;
            }
            let fix = format!(
                "[UWAGI RECENZENTA ({}), runda {round}]\n{review}\n[KONIEC UWAG]\nWprowadz te poprawki i krotko podsumuj, co zmieniles.",
                rs.label()
            );
            exec = exec.follow_up(fix, session.clone());
            deleg.prefix = format!("{}-r{round}-", root.id);
            let r = run_exec(&exec, &deleg, tx, h);
            code = r.0;
            last = r.1;
            if r.2.is_some() {
                session = r.2;
            }
        }
    }
    if let Some(n) = exec_node {
        let st = if h.cancel.load(Ordering::SeqCst) { "cancelled" } else if code == 0 { "completed" } else { "error" };
        let _ = tx.send(Engine::Task(n.finish(st)));
    }
    finish(code);
    code
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn engine_specs_parse() {
        assert_eq!(EngineSpec::parse("opencode"), Some(EngineSpec::Opencode(None)));
        assert_eq!(EngineSpec::parse("qwen"), Some(EngineSpec::Web("qwen".into())));
        assert_eq!(
            EngineSpec::parse("opencode/big-pickle#high"),
            Some(EngineSpec::Opencode(Some("opencode/big-pickle#high".into())))
        );
        assert_eq!(EngineSpec::parse("unknown-provider"), None);
        assert_eq!(EngineSpec::parse("/etc/passwd"), None);
        assert_eq!(EngineSpec::parse("a/b; rm -rf"), None);
        assert_eq!(EngineSpec::parse(""), None);
        assert_eq!(EngineSpec::of_conv("kimi", Some("x/y".into())), EngineSpec::Web("kimi".into()));
        assert_eq!(EngineSpec::of_conv("opencode", Some("x/y".into())).label(), "x/y");
    }

    #[test]
    fn delegation_blocks_with_targets() {
        let t = "Plan:\n```subagent qwen\nzbadaj A\n```\n```bash\nls\n```\n```subagent\nB\n```\n```ask opencode/big-pickle\nczy to dobry pomysl?\n```\n```subagent unknown-provider\nC\n```\n```ask chatgpt\n\n```";
        let d = delegations(t);
        assert_eq!(d.len(), 4, "{d:?}");
        assert_eq!((d[0].kind, d[0].target.clone(), d[0].task.as_str()), (Kind::Sub, Some(EngineSpec::Web("qwen".into())), "zbadaj A"));
        assert_eq!((d[1].kind, d[1].target.clone()), (Kind::Sub, None));
        assert_eq!((d[2].kind, d[2].target.clone()), (Kind::Ask, Some(EngineSpec::Opencode(Some("opencode/big-pickle".into())))));
        assert_eq!((d[3].target.clone(), d[3].raw_target.as_str()), (None, "unknown-provider"), "nieznany silnik zostaje do raportu");
    }

    #[test]
    fn hidden_instructions_are_stripped() {
        let d = Deleg { engines: vec!["opencode".into(), "qwen".into()], ..Default::default() };
        let msg = format!("{}Napraw testy", opencode_prefix(&d, &EngineSpec::Opencode(None)));
        assert!(msg.contains("```subagent") && msg.contains("qwen: Qwen"));
        assert_eq!(strip_hidden(&msg), "Napraw testy");
        assert_eq!(strip_hidden("bez znacznikow"), "bez znacznikow");
        assert_eq!(strip_hidden(&format!("{}a{}b", hidden("x"), hidden("y"))), "ab");
        assert_eq!(strip_hidden("<octocode> niezamkniety"), "<octocode> niezamkniety");
    }

    #[test]
    fn review_verdicts_and_modes() {
        assert!(review_ok("Wszystko dziala.\n[OCENA: OK]"));
        assert!(!review_ok("Brakuje testu.\n[OCENA: POPRAWKI]\n- dodaj test"));
        assert!(review_ok("[OCENA: POPRAWKI] stare\n...\n[OCENA: OK]"), "liczy sie ostatni znacznik");
        assert!(review_ok("bez znacznika"));
        assert_eq!(Mode::parse("orkiestra"), Some(Mode::Orkiestra));
        assert_eq!(Mode::parse("Plan"), Some(Mode::Plan));
        assert_eq!(Mode::parse("x"), None);
        assert_eq!(serde_json::to_string(&Mode::Orkiestra).unwrap(), "\"orkiestra\"");
    }

    /// opencode -> subagent opencode -> raport w tej samej sesji (atrapa binarki opencode).
    #[test]
    fn opencode_turn_runs_subagent_and_reports_in_same_session() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("octo-fake-opencode-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let nd = |sid: &str, text: &str| {
            [
                serde_json::json!({"type": "step_start", "sessionID": sid, "part": {"type": "step-start"}}),
                serde_json::json!({"type": "text", "sessionID": sid, "part": {"type": "text", "id": "p1", "text": text}}),
            ]
            .iter()
            .map(|v| v.to_string() + "\n")
            .collect::<String>()
        };
        std::fs::write(dir.join("main1"), nd("ses_main", "Zlecam:\n```subagent opencode\nzrob X\n```")).unwrap();
        std::fs::write(dir.join("sub"), nd("ses_sub", "wynik subagenta X")).unwrap();
        std::fs::write(dir.join("main2"), nd("ses_main", "Podsumowanie: ok")).unwrap();
        let d = dir.display();
        let script = format!(
            "#!/bin/bash\nprintf '%s\\n' \"$*\" | head -c 3000 >> {d}/log; echo >> {d}/log\nlast=\"${{@: -1}}\"\n\
if [[ \" $* \" == *\" --archived \"* ]]; then cat {d}/sub\n\
elif [[ \"$last\" == *\"[WYNIK SUBAGENTA\"* ]]; then cat {d}/main2\n\
else cat {d}/main1; fi\n"
        );
        let bin = dir.join("opencode");
        std::fs::write(&bin, script).unwrap();
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::env::set_var("OCTOCODE_OPENCODE", &bin);

        let req = RunRequest {
            text: "zrob cos".into(),
            session: None,
            model: Some("opencode/big-pickle".into()),
            agent: Some("build".into()),
            cwd: dir.clone(),
            thinking: false,
            files: Vec::new(),
            archived: false,
        };
        let deleg = Deleg { engines: vec!["opencode".into()], max_agents: 2, agent: "build".into(), ..Default::default() };
        let (tx, rx) = channel();
        let _h = spawn_turn(
            Turn {
                exec: Exec::Opencode(req),
                mode: Mode::Solo,
                planner: None,
                reviewer: None,
                rounds: 1,
                task: "zrob cos".into(),
                deleg,
                root: TaskInfo::new("t1", None, "opencode/big-pickle", "tura 1"),
            },
            tx,
        );
        let mut evs = Vec::new();
        while let Ok(e) = rx.recv_timeout(std::time::Duration::from_secs(20)) {
            let done = matches!(e, Engine::Done(_));
            evs.push(e);
            if done {
                break;
            }
        }
        std::env::remove_var("OCTOCODE_OPENCODE");
        let log = std::fs::read_to_string(dir.join("log")).unwrap_or_default();
        let _ = std::fs::remove_dir_all(&dir);
        let calls: Vec<&str> = log.split("\nrun ").map(str::trim).filter(|l| !l.is_empty()).collect();
        assert_eq!(calls.len(), 3, "{log}");
        assert!(!calls[0].contains(" -s ") && !calls[0].contains("--archived"), "{}", calls[0]);
        // subagent "opencode" bez modelu dziedziczy model zlecajacego; prompt bez blokow bash
        assert!(calls[1].contains("--archived") && calls[1].contains("-m opencode/big-pickle"), "{}", calls[1]);
        assert!(calls[1].contains("swoimi narzedziami"), "{}", calls[1]);
        assert!(calls[2].contains("-s ses_main") && calls[2].contains("[WYNIK SUBAGENTA #1]"), "{}", calls[2]);
        let sub = evs.iter().rev().find_map(|e| match e {
            Engine::Task(t) if t.parent.as_deref() == Some("t1") => Some(t.clone()),
            _ => None,
        });
        let sub = sub.expect("brak wezla subagenta");
        assert_eq!((sub.id.as_str(), sub.status.as_str()), ("t1-sub0-0", "completed"));
        assert!(evs.iter().any(|e| matches!(e, Engine::Tool { name, output, .. } if name == "subagent" && output.contains("wynik subagenta X"))));
        assert!(evs.iter().any(|e| matches!(e, Engine::Text { text, .. } if text == "Podsumowanie: ok")));
        assert!(matches!(evs.last(), Some(Engine::Done(0))), "{:?}", evs.last());
    }
}
