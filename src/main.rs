#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! OctoCode - fioletowa osmiorniczka dla opencode.
//! Desktop (Rust/egui). Steruje opencode przez komendy CLI, bez HTTP API.

mod desktop;
mod conv;
mod chats;
mod custom;
mod engine;
mod fallback;
mod ladder;
mod lang;
mod look;
mod markdown;
mod memory;
mod mission;
mod orchestra;
mod probe;
mod dsml;
mod pulpit;
mod points;
mod ranking;
mod shots;
mod theme;
mod todo;
mod ui_chat;
mod ui_input;
mod ui_settings;
mod ui_sidebar;
mod ui_widgets;
mod util;
mod web;

use eframe::egui;
use egui::{Align, Color32, Layout, RichText, Rounding, Stroke, Vec2};
use engine::{
    delete_session, fetch_history, fetch_meta, tree_rows, Engine, Meta, ModelCaps, RunHandle, RunRequest,
    SessionInfo, TaskInfo,
};
use orchestra::{Deleg, EngineSpec, Mode};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Arc;
use std::time::{Duration, Instant};

use conv::*;
use ui_widgets::*;
use util::*;

/// Komendy z "/": (nazwa, argumenty, opis, czy przyjmuje argumenty).
const SLASH: [(&str, &str, &str, bool); 35] = [
    ("/loop", "[30s|5m|1h] <prompt>", "Powtarzaj zadanie w stałych odstępach lub według decyzji agenta", true),
    ("/loop stop", "", "Zatrzymaj pętlę", false),
    ("/new", "", "nowy czat (Ctrl+N)", false),
    ("/plan", "", "agent plan: pokazuje polecenia bez wykonywania", false),
    ("/build", "", "agent build: wykonuje komendy", false),
    ("/nyx", "", "agent nyx", false),
    ("/deepseek", "", "Przełącz na DeepSeek w Firefoksie", false),
    ("/silnik", "<opencode|deepseek|qwen|zai|chatgpt|kimi|claude|gemini>", "Wybierz silnik", true),
    ("/test-stron", "", "Sprawdź, które strony i OpenCode działają", false),
    ("/opencode", "", "silnik: opencode CLI", false),
    ("/claude", "", "Przełącz na Claude w Firefoksie", false),
    ("/gemini", "", "Przełącz na Gemini w Firefoksie", false),
    ("/qwen", "", "Przełącz na Qwen w Firefoksie", false),
    ("/kimi", "", "Przełącz na Kimi w Firefoksie", false),
    ("/zai", "", "Przełącz na Z.ai w Firefoksie", false),
    ("/chatgpt", "", "Przełącz na ChatGPT w Firefoksie", false),
    ("/cwd", "<katalog>", "Zmień katalog roboczy", true),
    ("/stop", "", "Przerwij odpowiedź lub pętlę (Esc)", false),
    ("/compact", "", "Podsumuj rozmowę i kontynuuj w nowym czacie WWW", false),
    ("/approve", "[on|off]", "Pytaj o zgodę przed wykonaniem polecenia z czatu WWW", true),
    ("/rename", "<nazwa>", "Zmień nazwę rozmowy", true),
    ("/export", "[plik.md]", "Zapisz rozmowę jako Markdown", true),
    ("/search", "<tekst>", "Filtruj wiadomości według treści", true),
    ("/clear", "", "Wyczyść widok bez usuwania historii", false),
    ("/tryb", "[solo|plan|orkiestra]", "tryb pracy: solo, planer -> wykonawca (-> recenzent), orkiestrator z subagentami", true),
    ("/instrukcje", "", "aktywne pliki instrukcji (OCTO.md globalny i projektu) i sejf", false),
    ("/init", "", "agent pisze OCTO.md z instrukcjami dla tego projektu", false),
    ("/sejf", "[on|off|sciezka]", "sejf Obsidian: agenci szukaja w nim wiedzy, tworza i edytuja notatki", true),
    ("/pamiec", "[wl|wyl|wyczysc]", "pamięć projektu w .octocode/: stan, włączenie, czyszczenie z kopią", true),
    ("/komendy", "", "Wyświetl własne komendy z plików Markdown", false),
    ("/fallback", "[on|off]", "Zmień silnik po błędzie", true),
    ("/swarm", "<cel>", "Rozdziel cel między subagentów", true),
    ("/mission", "<co zbudować>", "Misja: plan, budowa, testy i odbiór całej aplikacji na coraz lepszych modelach", true),
    ("/agents", "[1-50]", "Ustaw liczbę równoległych subagentów", true),
    ("/attach", "<plik>", "Dołącz plik do następnej wiadomości", true),
];

const AGENTS: [&str; 3] = ["nyx", "build", "plan"];

/// Ikona okna: sprite maskotki (theme::PAT) na ciemnym kwadracie 64x64, skala 4.
fn window_icon() -> egui::IconData {
    const N: usize = 64;
    const S: usize = 4;
    let (ox, oy) = ((N - 12 * S) / 2, (N - 8 * S) / 2);
    let mut rgba = vec![0u8; N * N * 4];
    for px in rgba.chunks_mut(4) {
        px.copy_from_slice(&[0x17, 0x17, 0x1A, 0xFF]);
    }
    for (y, row) in theme::PAT.iter().enumerate() {
        for (x, ch) in row.chars().enumerate() {
            let c = match ch {
                '#' | '!' => [0x8E, 0x4C, 0xFF, 0xFF],
                '@' => [0, 0, 0, 0xFF],
                '$' => [0xFF, 0xFF, 0xFF, 0xFF],
                _ => continue,
            };
            for dy in 0..S {
                for dx in 0..S {
                    let i = ((oy + y * S + dy) * N + ox + x * S + dx) * 4;
                    rgba[i..i + 4].copy_from_slice(&c);
                }
            }
        }
    }
    egui::IconData { rgba, width: N as u32, height: N as u32 }
}

fn main() -> eframe::Result<()> {
    if std::env::args().nth(1).as_deref() == Some("--bridge") {
        desktop::run();
        return Ok(());
    }
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([1040.0, 720.0])
            .with_min_inner_size([680.0, 460.0])
            .with_app_id("OctoCode") // KDE/Wayland laczy okno ze skrotem OctoCode.desktop
            .with_icon(window_icon())
            .with_title("OctoCode"),
        ..Default::default()
    };
    eframe::run_native(
        "OctoCode",
        options,
        Box::new(|cc| {
            theme::apply(&cc.egui_ctx);
            Ok(Box::new(OctoApp::new()))
        }),
    )
}

#[derive(Serialize, Deserialize, Default)]
struct Persisted {
    #[serde(default)]
    model: String,
    #[serde(default)]
    agent: String,
    #[serde(default)]
    effort: String,
    /// "opencode" (domyslnie) albo strona web: deepseek, qwen, zai, chatgpt, kimi (przegladarka + rozszerzenie)
    #[serde(default)]
    engine: String,
    #[serde(default)]
    cwd: String,
    /// wlasne nazwy sesji (opencode CLI nie ma komendy rename)
    #[serde(default)]
    aliases: HashMap<String, String>,
    /// ostatnio uzywane katalogi (najnowszy pierwszy)
    #[serde(default)]
    recent: Vec<String>,
    /// historia wyslanych promptow (najstarszy pierwszy) - strzalka w gore
    #[serde(default)]
    history: Vec<String>,
    /// silniki web, build/nyx: komendy czekaja na zatwierdzenie
    #[serde(default)]
    approve: bool,
    /// ile subagentow dziala naraz (0 = domyslnie)
    #[serde(default)]
    max_agents: usize,
    /// `--thinking`: pokazuj rozumowanie modeli opencode (domyslnie tak)
    #[serde(default = "yes")]
    show_thinking: bool,
    /// silniki web: myslenie na stronie (None = jak ustawione na stronie)
    #[serde(default)]
    web_thinking: Option<bool>,
    /// tryb pracy nowych rozmow (solo / plan / orkiestra)
    #[serde(default)]
    mode: Mode,
    /// domyslny silnik subagentow ("" = ten sam co rozmowa)
    #[serde(default)]
    sub_engine: String,
    /// tryb plan: planer ("" = silnik rozmowy) i recenzent ("" = bez recenzji)
    #[serde(default)]
    planner: String,
    #[serde(default)]
    reviewer: String,
    #[serde(default = "default_rounds")]
    review_rounds: usize,
    /// silniki, ktore agent moze wywolywac (puste = wszystkie)
    #[serde(default)]
    engines: Vec<String>,
    /// automatyczna zmiana silnika: wlaczona, lancuch zapasowy, ponowienia, prog zapetlenia
    #[serde(default = "yes")]
    fallback_on: bool,
    #[serde(default)]
    fallback: Vec<String>,
    #[serde(default = "default_retries")]
    fb_retries: usize,
    #[serde(default = "default_streak")]
    fb_streak: usize,
    /// pamiec projektu w .octocode/ (domyslnie wlaczona)
    #[serde(default = "yes")]
    memory_on: bool,
    /// misja: drabina silnikow i limity
    #[serde(default)]
    mission: ladder::Settings,
    /// sejf Obsidian: wlaczony (None = gdy katalog istnieje) i sciezka ("" = ~/Projekty/Obsidian)
    #[serde(default)]
    vault_on: Option<bool>,
    #[serde(default)]
    vault_path: String,
}

/// Domyslny sejf Obsidian.
fn default_vault() -> String {
    format!("{}/Projekty/Obsidian", std::env::var("HOME").unwrap_or_default())
}

fn default_retries() -> usize {
    2
}

fn default_streak() -> usize {
    5
}

fn default_rounds() -> usize {
    2
}

/// Wszystkie silniki: opencode i strony web.
fn all_engines() -> Vec<String> {
    std::iter::once("opencode".to_string()).chain(web::SITES.iter().map(|s| s.key.to_string())).collect()
}

fn yes() -> bool {
    true
}

struct OctoApp {
    /// otwarte rozmowy (kazda moze pracowac w tle) i ta, ktora widac
    convs: Vec<Conv>,
    active: usize,
    next_uid: u64,
    input: String,
    sessions: Vec<SessionInfo>,
    models: Vec<String>,
    /// pokretla modeli opencode (efort, myslenie, budzet, kontekst)
    caps: Arc<HashMap<String, ModelCaps>>,
    /// domyslne ustawienia nowych rozmow (ostatnio wybrane)
    model: String,
    agent: String,
    effort: String,
    show_thinking: bool,
    web_thinking: Option<bool>,
    engine: String,
    mode: Mode,
    /// orkiestracja: silnik subagentow, planer, recenzent, rundy recenzji, dozwolone silniki
    sub_engine: String,
    planner: String,
    reviewer: String,
    review_rounds: usize,
    engines: Vec<String>,
    /// zmiana silnika po bledach
    fallback_on: bool,
    fallback: Vec<String>,
    fb_retries: usize,
    fb_streak: usize,
    /// sejf Obsidian dla agentow
    vault_on: bool,
    vault_path: String,
    /// pamiec projektu w .octocode/
    memory_on: bool,
    /// misja: drabina silnikow i limity
    mission: ladder::Settings,
    /// test stron i jego ostatnie wyniki
    probe: probe::Probe,
    /// jak silniki wypadaja w misjach
    board: Arc<ranking::Board>,
    /// lista komend "/" (wbudowane + wlasne z plikow) i kiedy ja wczytano
    slash_items: Vec<SlashItem>,
    custom_cmds: Vec<custom::Command>,
    cmds_at: Instant,
    /// edytor globalnego OCTO.md w ustawieniach (None = niewczytany)
    octo_edit: Option<String>,
    /// panel boczny widoczny (Ctrl+B zwija z animacja)
    sidebar_open: bool,
    /// zapisane rozmowy OctoCode (wszystkie katalogi; panel boczny filtruje po cwd)
    stored: Vec<chats::Head>,
    /// historia promptow + stan przegladania strzalkami
    history: Vec<String>,
    hist_idx: Option<usize>,
    hist_draft: String,
    hist_shown: String,
    /// czy komendy agenta czekaja na zatwierdzenie (silniki web)
    approve: bool,
    /// limit rownoleglych subagentow
    max_agents: usize,
    /// podpowiedzi komend "/": wybrany wiersz, odrzucone (Esc), czy mysz nad lista, czy lista otwarta
    slash_sel: usize,
    slash_dismiss: Option<String>,
    slash_hover: bool,
    slash_open: bool,
    /// wymusza fokus na polu wpisywania (tylko hook OCTO_INPUT, do zrzutow ekranu)
    force_focus: bool,
    cwd: String,
    cwd_edit: String,
    aliases: HashMap<String, String>,
    recent: Vec<String>,
    show_settings: bool,
    meta_tx: Sender<Meta>,
    meta_rx: Receiver<Meta>,
    input_focused: bool,
    prev_agent: String,
    mascot: (theme::Anim, f64),
    mood: theme::Mood,
    mood_since: f64,
    /// czas egui biezacej klatki (do nastrojow maskotki)
    now: f64,
    search: String,
    focus_search: bool,
    renaming: Option<(String, String)>,
    confirm_delete: Option<String>,
    today: Option<i64>,
}

impl OctoApp {
    fn new() -> Self {
        let mut p = load_state();
        if !state_path().join("state.json").exists() {
            p.agent = "plan".into();
            p.approve = true;
            p.show_thinking = true;
            p.memory_on = true;
            p.review_rounds = default_rounds();
            p.fb_retries = default_retries();
            p.fb_streak = default_streak();
        }
        let cwd = if p.cwd.is_empty() {
            std::env::current_dir()
                .map(|d| d.to_string_lossy().to_string())
                .unwrap_or_else(|_| ".".into())
        } else {
            p.cwd
        };
        // Most do rozszerzenia przegladarki (nasluch lokalny, bez tokena).
        web::bridge();
        let (meta_tx, meta_rx) = channel();
        // Pobierz modele i liste sesji w tle (CLI).
        fetch_meta(PathBuf::from(&cwd), meta_tx.clone());
        let agent = if AGENTS.contains(&p.agent.as_str()) { p.agent } else { AGENTS[0].to_string() };
        let engine = if web::is_web(&p.engine) { p.engine } else { "opencode".into() };
        let mut first = Conv::new(1, &cwd, &engine, &p.model, &p.effort, &agent);
        first.show_thinking = p.show_thinking;
        first.web_thinking = p.web_thinking;
        first.mode = p.mode;
        let mut app = OctoApp {
            convs: vec![first],
            active: 0,
            next_uid: 2,
            input: String::new(),
            sessions: Vec::new(),
            models: Vec::new(),
            caps: Arc::new(HashMap::new()),
            model: p.model,
            agent,
            effort: p.effort,
            show_thinking: p.show_thinking,
            web_thinking: p.web_thinking,
            engine,
            mode: p.mode,
            sub_engine: p.sub_engine,
            planner: p.planner,
            reviewer: p.reviewer,
            review_rounds: p.review_rounds.clamp(1, 5),
            engines: if p.engines.is_empty() { all_engines() } else { p.engines },
            fallback_on: p.fallback_on,
            fallback: p.fallback,
            fb_retries: p.fb_retries.min(5),
            fb_streak: p.fb_streak.clamp(2, 20),
            vault_on: p.vault_on.unwrap_or_else(|| {
                let v = if p.vault_path.is_empty() { default_vault() } else { p.vault_path.clone() };
                std::path::Path::new(&v).is_dir()
            }),
            vault_path: if p.vault_path.is_empty() { default_vault() } else { p.vault_path },
            memory_on: p.memory_on,
            mission: p.mission.clamped(),
            probe: probe::Probe::load(),
            board: Arc::new(ranking::Board::open(state_path().join("wyniki.json"))),
            slash_items: slash_items(&[]),
            custom_cmds: Vec::new(),
            cmds_at: Instant::now(),
            octo_edit: None,
            sidebar_open: true,
            stored: Vec::new(),
            history: p.history,
            hist_idx: None,
            hist_draft: String::new(),
            hist_shown: String::new(),
            approve: p.approve,
            max_agents: if p.max_agents == 0 { 5 } else { p.max_agents.min(web::MAX_AGENTS) },
            slash_sel: 0,
            slash_dismiss: None,
            slash_hover: false,
            slash_open: false,
            force_focus: false,
            cwd_edit: cwd.clone(),
            cwd,
            aliases: p.aliases,
            recent: p.recent,
            show_settings: false,
            meta_tx,
            meta_rx,
            input_focused: false,
            prev_agent: String::new(),
            mascot: (theme::Anim::Nyx, 0.0),
            mood: theme::Mood::Idle,
            mood_since: 0.0,
            now: 0.0,
            search: String::new(),
            focus_search: false,
            renaming: None,
            confirm_delete: None,
            today: today_days(),
        };
        // Pomocnicze (jak OCTO_OPEN): OCTO_INPUT="/..." wypelnia pole i ustawia fokus.
        if let Ok(t) = std::env::var("OCTO_INPUT") {
            app.input = t;
            app.force_focus = true;
        }
        let cwd = app.cwd.clone();
        app.add_recent(&cwd);
        app.reload_chats();
        app.reload_commands();
        // Opcjonalnie otworz konkretna rozmowe na starcie (OCTO_OPEN=ses_... / oc_... / ds_...).
        if let Ok(id) = std::env::var("OCTO_OPEN") {
            app.open_session(&id);
        }
        app
    }

    fn cur(&self) -> &Conv {
        &self.convs[self.active]
    }

    fn cur_mut(&mut self) -> &mut Conv {
        &mut self.convs[self.active]
    }

    fn opts(&self) -> RunOpts {
        let spec = |s: &str| if s.trim().is_empty() { None } else { EngineSpec::parse(s) };
        RunOpts {
            approve: self.approve,
            max_agents: self.max_agents,
            caps: self.caps.clone(),
            sub_engine: spec(&self.sub_engine),
            planner: spec(&self.planner),
            reviewer: spec(&self.reviewer),
            rounds: self.review_rounds,
            engines: self.engines.clone(),
            fallback: fallback::Policy {
                enabled: self.fallback_on,
                chain: self.fallback.iter().filter_map(|s| EngineSpec::parse(s)).collect(),
                retries: self.fb_retries,
                fail_streak: self.fb_streak,
            },
            vault: self.vault_on.then(|| self.vault_path.clone()),
            memory: self.memory_on,
        }
    }

    /// Wlasne komendy z ~/.config/octocode/commands, <cwd>/.octocode/commands i ~/.config/opencode/commands.
    fn reload_commands(&mut self) {
        let names: Vec<&str> = SLASH.iter().map(|s| s.0).collect();
        self.custom_cmds = custom::load_commands(std::path::Path::new(&self.cwd), &names);
        self.slash_items = slash_items(&self.custom_cmds);
        self.cmds_at = Instant::now();
    }

    /// Komunikat w pasku statusu aktywnej rozmowy.
    fn say(&mut self, s: impl Into<String>) {
        self.cur_mut().status = s.into();
    }

    fn persist(&self) {
        let p = Persisted {
            model: self.model.clone(),
            agent: self.agent.clone(),
            effort: self.effort.clone(),
            engine: self.engine.clone(),
            cwd: self.cwd.clone(),
            aliases: self.aliases.clone(),
            recent: self.recent.clone(),
            history: self.history.clone(),
            approve: self.approve,
            max_agents: self.max_agents,
            show_thinking: self.show_thinking,
            web_thinking: self.web_thinking,
            mode: self.mode,
            sub_engine: self.sub_engine.clone(),
            planner: self.planner.clone(),
            reviewer: self.reviewer.clone(),
            review_rounds: self.review_rounds,
            engines: self.engines.clone(),
            fallback_on: self.fallback_on,
            fallback: self.fallback.clone(),
            fb_retries: self.fb_retries,
            fb_streak: self.fb_streak,
            vault_on: Some(self.vault_on),
            memory_on: self.memory_on,
            mission: self.mission.clone(),
            vault_path: self.vault_path.clone(),
        };
        save_state(&p);
    }

    /// Wlacza lub wylacza pamiec projektu. Trwajace rozmowy dostana instrukcje od nowa przy nastepnej wiadomosci.
    fn set_memory(&mut self, on: bool) {
        if self.memory_on != on {
            self.memory_on = on;
            for c in &mut self.convs {
                c.ds_primed = None;
                c.mem_primed = false;
            }
        }
    }

    /// /pamiec [wl|wyl|wyczysc [tak]]
    fn memory_cmd(&mut self, arg: &str) {
        let root = memory::project_root(&self.cur().cwd);
        let arg = arg.to_lowercase();
        let on = match arg.as_str() {
            "wl" | "wł" | "on" => true,
            "wyl" | "wył" | "off" => false,
            _ => self.memory_on,
        };
        self.set_memory(on);
        self.persist();
        let msg = match (arg.split_whitespace().collect::<Vec<_>>().as_slice(), &root) {
            ([] | ["wl" | "wł" | "on" | "wyl" | "wył" | "off"], _) => memory::summary(root.as_deref(), on),
            (["wyczysc" | "wyczyść", ..], None) => "ten katalog nie jest projektem, nie ma tu pamieci".into(),
            (["wyczysc" | "wyczyść"], _) => "to usunie z pamieci wszystkie wpisy tego projektu (kopia zostanie w .octocode/). Potwierdz: /pamiec wyczysc tak".into(),
            (["wyczysc" | "wyczyść", "tak"], Some(r)) => match memory::clear(r) {
                Ok(Some(d)) => format!("pamiec wyczyszczona, kopia: {}", custom::tilde(&d)),
                Ok(None) => "pamiec projektu jest pusta".into(),
                Err(e) => {
                    self.cur_mut().err_banner = Some(format!("nie wyczyszczono pamieci: {e}"));
                    return;
                }
            },
            _ => "uzycie: /pamiec [wl|wyl|wyczysc]".into(),
        };
        self.say(msg);
    }

    /// Ustawienia aktywnej rozmowy staja sie domyslnymi dla nowych.
    fn remember_settings(&mut self) {
        let c = &self.convs[self.active];
        self.engine = c.engine.clone();
        self.model = c.model.clone();
        self.effort = c.effort.clone();
        self.show_thinking = c.show_thinking;
        self.web_thinking = c.web_thinking;
        self.mode = c.mode;
        self.agent = c.agent.clone();
        self.persist();
    }

    fn add_recent(&mut self, dir: &str) {
        self.recent.retain(|d| d != dir);
        self.recent.insert(0, dir.to_string());
        self.recent.truncate(8);
    }

    /// Przelacza katalog roboczy: inne sesje w panelu, nowy czat (pracujace rozmowy dzialaja dalej).
    fn change_cwd(&mut self, dir: String) {
        let dir = dir.trim().to_string();
        if dir.is_empty() {
            return;
        }
        let changed = dir != self.cwd;
        self.cwd = dir.clone();
        self.cwd_edit = dir.clone();
        self.add_recent(&dir);
        self.persist();
        if changed {
            self.sessions.clear();
            self.reload_commands();
            self.new_chat();
            self.cur_mut().cwd = dir.clone();
            self.say(format!("katalog: {}", short_path(&dir)));
        }
        self.reload_chats();
        self.refresh_sessions();
    }

    fn set_mood(&mut self, m: theme::Mood) {
        self.mood = m;
        self.mood_since = self.now;
    }

    fn refresh_sessions(&self) {
        fetch_meta(PathBuf::from(&self.cwd), self.meta_tx.clone());
    }

    /// Nowa rozmowa w ustawieniach domyslnych; zwraca jej indeks.
    fn push_conv(&mut self) -> usize {
        let mut c = Conv::new(self.next_uid, &self.cwd, &self.engine, &self.model, &self.effort, &self.agent);
        c.show_thinking = self.show_thinking;
        c.web_thinking = self.web_thinking;
        c.mode = self.mode;
        self.next_uid += 1;
        self.convs.push(c);
        self.convs.len() - 1
    }

    /// Pokazuje rozmowe `i` (pole wpisywania pamieta szkic kazdej rozmowy).
    fn activate(&mut self, i: usize) {
        if i == self.active || i >= self.convs.len() {
            return;
        }
        let draft = std::mem::take(&mut self.input);
        self.convs[self.active].draft = draft;
        self.active = i;
        let c = &mut self.convs[i];
        c.unseen = false;
        self.input = std::mem::take(&mut c.draft);
        self.hist_idx = None;
        let mood = if c.busy { theme::Mood::Working } else { theme::Mood::Idle };
        self.set_mood(mood);
    }

    /// Pusta rozmowa do uzycia: aktywna, jesli jest pusta, albo nowa.
    fn blank_conv(&mut self) -> usize {
        if self.cur().is_blank() {
            self.active
        } else if let Some(i) = self.convs.iter().position(|c| c.is_blank()) {
            i
        } else {
            self.push_conv()
        }
    }

    fn new_chat(&mut self) {
        let i = self.blank_conv();
        self.activate(i);
        let (engine, model, effort, agent) =
            (self.engine.clone(), self.model.clone(), self.effort.clone(), self.agent.clone());
        let (cwd, thinking, web_thinking, mode) = (self.cwd.clone(), self.show_thinking, self.web_thinking, self.mode);
        let c = self.cur_mut();
        c.reset();
        c.cwd = cwd;
        if c.engine != engine {
            c.engine = engine;
        }
        c.model = model;
        c.effort = effort;
        c.show_thinking = thinking;
        c.web_thinking = web_thinking;
        c.mode = mode;
        c.agent = agent;
    }

    /// Zamyka rozmowe (przerywa jej prace). Zawsze zostaje co najmniej jedna.
    fn close_conv(&mut self, i: usize) {
        if i >= self.convs.len() {
            return;
        }
        self.convs[i].close();
        if self.convs.len() == 1 {
            self.convs[0].reset();
            return;
        }
        self.convs.remove(i);
        if self.active > i || self.active >= self.convs.len() {
            self.active = self.active.saturating_sub(1);
        }
        let c = &mut self.convs[self.active];
        c.unseen = false;
        self.input = std::mem::take(&mut c.draft);
    }

    /// Zmiana silnika: pusta rozmowa zmienia sie w miejscu, inaczej otwiera sie nowa.
    fn switch_engine(&mut self, e: &str) {
        if self.cur().engine == e {
            return;
        }
        self.engine = e.to_string();
        self.persist();
        if !self.cur().is_blank() {
            self.new_chat();
        }
        let c = self.cur_mut();
        c.engine = e.to_string();
        if let Some(ch) = c.chan.take() {
            web::bridge().free(&ch, true);
        }
        self.say(format!("silnik: {e} - nowy czat"));
    }

    /// Otwiera rozmowe z historii (zapis OctoCode albo sesja opencode); juz otwarta - przelacza.
    fn open_session(&mut self, id: &str) {
        if let Some(i) = self.convs.iter().position(|c| c.list_id() == Some(id) || c.session_id.as_deref() == Some(id)) {
            self.activate(i);
            return;
        }
        let i = self.blank_conv();
        self.activate(i);
        if chats::valid_id(id) {
            let Some(saved) = chats::load(id) else {
                self.cur_mut().err_banner = Some("nie moge wczytac zapisanej rozmowy".into());
                return;
            };
            let refetch = saved.engine == "opencode" && saved.messages.is_empty();
            self.cur_mut().load_saved(saved);
            if refetch {
                if let Some(s) = self.cur().session_id.clone() {
                    self.cur_mut().loading_history = true;
                    fetch_history(s, PathBuf::from(&self.cur().cwd), self.meta_tx.clone(), self.cur().uid);
                }
            }
            self.remember_settings();
            return;
        }
        if !id.starts_with("ses") {
            return;
        }
        // sesja opencode spoza magazynu OctoCode: historia z `opencode session export`
        let (uid, cwd) = (self.cur().uid, self.cwd.clone());
        let c = self.cur_mut();
        c.reset();
        c.engine = "opencode".into();
        c.cwd = cwd.clone();
        c.session_id = Some(id.to_string());
        c.loading_history = true;
        c.status = format!("wczytuje sesje {}", short_id(id));
        fetch_history(id.to_string(), PathBuf::from(&cwd), self.meta_tx.clone(), uid);
        self.remember_settings();
    }

    /// Odswieza liste zapisanych rozmow OctoCode.
    fn reload_chats(&mut self) {
        self.stored = chats::list();
    }

    /// Tytul sesji do wyswietlenia (wlasna nazwa > tytul opencode > id).
    fn session_title(&self, s: &SessionInfo) -> String {
        if let Some(a) = self.aliases.get(&s.id) {
            return a.clone();
        }
        if s.title.is_empty() {
            short_id(&s.id)
        } else if let Some(iso) = s.title.strip_prefix("New session - ") {
            // "2026-10-18T16:09:47.685Z" -> "Nowa sesja 18.10"
            match (iso.get(8..10), iso.get(5..7)) {
                (Some(d), Some(m)) => format!("Nowa sesja {d}.{m}"),
                _ => "Nowa sesja".into(),
            }
        } else {
            s.title.clone()
        }
    }

    fn send(&mut self, ctx: &egui::Context) {
        let text = self.input.trim().to_string();
        if text.is_empty() {
            return;
        }
        if self.run_slash(ctx, &text) {
            self.remember(&text);
            self.input.clear();
            return;
        }
        self.remember(&text);
        self.input.clear();
        let opts = self.opts();
        self.cur_mut().submit(text.clone(), text, &opts);
        if self.cur().busy {
            self.set_mood(theme::Mood::Working);
        }
        ctx.request_repaint();
    }

    /// Zapisuje wyslany prompt w historii (strzalka w gore) i zeruje przegladanie.
    fn remember(&mut self, text: &str) {
        history_push(&mut self.history, text);
        self.hist_idx = None;
        self.hist_draft.clear();
        self.persist();
    }

    /// Kursor na koniec pola wpisywania.
    fn cursor_to_end(&self, ctx: &egui::Context) {
        let id = egui::Id::new("main_input");
        if let Some(mut st) = egui::TextEdit::load_state(ctx, id) {
            let n = self.input.chars().count();
            st.cursor.set_char_range(Some(egui::text::CCursorRange::one(
                egui::text::CCursor::new(n),
            )));
            st.store(ctx, id);
        }
    }

    /// Wstawia do pola wpis z historii o indeksie `i`.
    fn recall(&mut self, ctx: &egui::Context, i: usize) {
        self.input = self.history[i].clone();
        self.hist_shown = self.input.clone();
        self.hist_idx = Some(i);
        self.cursor_to_end(ctx);
    }

    /// Wlasna komenda: tresc pliku z argumentami; frontmatter moze ustawic agenta, tryb i silnik.
    fn run_custom(&mut self, c: custom::Command, arg: &str) {
        if let Some(e) = c.engine.as_deref().map(str::to_lowercase) {
            if (e == "opencode" || web::is_web(&e)) && self.cur().engine != e {
                self.switch_engine(&e);
            }
        }
        if let Some(a) = c.agent.as_deref().filter(|a| AGENTS.contains(a)) {
            self.cur_mut().agent = a.to_string();
        }
        if let Some(m) = c.mode.as_deref().and_then(Mode::parse) {
            self.cur_mut().mode = m;
        }
        self.remember_settings();
        let text = custom::expand(&c.body, arg);
        if text.trim().is_empty() {
            self.say(format!("/{}: pusta komenda ({})", c.name, custom::tilde(&c.source)));
            return;
        }
        let display = if arg.is_empty() { format!("/{}", c.name) } else { format!("/{} {arg}", c.name) };
        let opts = self.opts();
        self.cur_mut().submit(text, display, &opts);
    }

    /// Wykonuje komende "/..." lokalnie. Zwraca false, gdy to zwykla wiadomosc
    /// (np. sciezka "/home/x" idzie do modelu).
    fn run_slash(&mut self, ctx: &egui::Context, text: &str) -> bool {
        let normalized = text.split_whitespace().next().unwrap_or("").to_ascii_lowercase();
        let word = normalized.as_str();
        if !is_slash_word(word) {
            return false;
        }
        let arg = text[word.len()..].trim();
        let opts = self.opts();
        match word {
            "/loop" => self.cur_mut().handle_loop(arg, &opts),
            "/new" => self.new_chat(),
            "/plan" | "/build" | "/nyx" => {
                self.cur_mut().agent = word[1..].to_string();
                self.remember_settings();
                self.say(format!("agent: {}", &word[1..]));
            }
            "/deepseek" | "/opencode" | "/claude" | "/gemini" | "/kimi" | "/zai" | "/qwen" | "/chatgpt" => {
                self.switch_engine(&word[1..]);
            }
            "/silnik" => {
                let e = arg.trim().to_lowercase();
                if e == "opencode" || web::is_web(&e) {
                    self.switch_engine(&e);
                } else {
                    let all: Vec<&str> = web::SITES.iter().map(|s| s.key).collect();
                    self.say(format!("silniki: opencode, {}", all.join(", ")));
                }
            }
            "/cwd" => {
                let path = match (arg.strip_prefix("~/"), std::env::var("HOME")) {
                    (Some(rest), Ok(h)) => format!("{h}/{rest}"),
                    _ => arg.to_string(),
                };
                let path = if path == "~" { std::env::var("HOME").unwrap_or_default() } else { path };
                let path = PathBuf::from(&self.cur().cwd).join(path);
                if arg.is_empty() {
                    let cwd = self.cur().cwd.clone();
                    self.say(format!("katalog: {cwd}"));
                } else if path.is_dir() {
                    self.change_cwd(path.canonicalize().unwrap_or(path).to_string_lossy().to_string());
                } else {
                    self.say("taki katalog nie istnieje");
                }
            }
            "/stop" => {
                let c = self.cur_mut();
                if c.loop_state.take().is_some() { c.status = "Pętla zatrzymana".into(); }
                c.stop();
            }
            "/clear" => {
                let c = self.cur_mut();
                c.view_from = c.messages.len();
                c.chat_filter = None;
                c.status = "widok wyczyszczony (rozmowa zostaje)".into();
            }
            "/search" => {
                let c = self.cur_mut();
                if arg.is_empty() {
                    c.chat_filter = None;
                    c.status = "szukanie wylaczone".into();
                } else {
                    let n = c.messages.iter().skip(c.view_from).filter(|m| msg_matches(m, arg)).count();
                    c.chat_filter = Some(arg.to_string());
                    c.status = format!("/search \"{arg}\": {n} trafien (/search bez tekstu wylacza)");
                }
            }
            "/approve" => {
                self.approve = match arg {
                    "on" | "tak" | "1" => true,
                    "off" | "nie" | "0" => false,
                    "" => !self.approve,
                    _ => {
                        self.say("uzycie: /approve on|off");
                        return true;
                    }
                };
                self.persist();
                let msg = if self.approve {
                    "zatwierdzanie WLACZONE: build/nyx pytaja przed kazda komenda (silniki web)"
                } else {
                    "zatwierdzanie wylaczone: komendy wykonuja sie same"
                };
                self.say(msg);
            }
            "/rename" => match self.cur().list_id().map(String::from) {
                None => self.say("brak zapisanej rozmowy - najpierw wyslij wiadomosc"),
                Some(_) if arg.is_empty() => self.say("uzycie: /rename <nazwa>"),
                Some(id) => {
                    self.aliases.insert(id, truncate(arg, 80));
                    self.persist();
                    self.say(format!("nazwa rozmowy: {}", truncate(arg, 80)));
                }
            },
            "/export" => self.export_chat(arg),
            "/agents" => {
                if arg.is_empty() {
                    let msg = format!("subagenci: do {} naraz (/agents 1-{})", self.max_agents, web::MAX_AGENTS);
                    self.say(msg);
                } else {
                    match arg.parse::<usize>() {
                        Ok(n) if (1..=web::MAX_AGENTS).contains(&n) => {
                            self.max_agents = n;
                            self.persist();
                            self.say(if n > 8 {
                                format!("subagenci: do {n} naraz - uwaga: kazdy to osobna karta Firefoksa (RAM, limity stron)")
                            } else {
                                format!("subagenci: do {n} naraz")
                            });
                        }
                        _ => self.say(format!("podaj liczbe 1-{}", web::MAX_AGENTS)),
                    }
                }
            }
            "/tryb" => match Mode::parse(arg) {
                Some(m) => {
                    self.cur_mut().mode = m;
                    self.remember_settings();
                    self.say(format!("tryb: {} - {}", m.label(), m.hint()));
                }
                None if arg.is_empty() => {
                    let m = self.cur().mode;
                    self.say(format!("tryb: {} (dostepne: solo, plan, orkiestra)", m.label()));
                }
                None => self.say("uzycie: /tryb solo|plan|orkiestra"),
            },
            "/instrukcje" => {
                let cwd = std::path::PathBuf::from(&self.cur().cwd);
                let web = web::is_web(&self.cur().engine);
                let files: Vec<String> = custom::instruction_files(&cwd, web)
                    .iter()
                    .map(|p| {
                        let n = std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
                        format!("{} ({})", custom::tilde(p), fmt_tokens(n))
                    })
                    .collect();
                let files = if files.is_empty() {
                    format!("brak (globalne: {}, projekt: OCTO.md)", custom::tilde(&custom::global_instructions()))
                } else {
                    files.join(", ")
                };
                let vault = if self.vault_on { format!("sejf: {}", self.vault_path) } else { "sejf: wylaczony".into() };
                self.say(format!("instrukcje: {files} · {vault}"));
            }
            "/init" => {
                self.cur_mut().submit(custom::init_prompt(), "[init] napisz OCTO.md dla projektu".into(), &opts);
            }
            "/sejf" => {
                match arg {
                    "on" => self.vault_on = true,
                    "off" => self.vault_on = false,
                    "" => {}
                    p => {
                        let p = match (p.strip_prefix("~/"), std::env::var("HOME")) {
                            (Some(rest), Ok(h)) => format!("{h}/{rest}"),
                            _ => p.to_string(),
                        };
                        if !std::path::Path::new(&p).is_dir() {
                            self.say(format!("nie ma katalogu {p}"));
                            return true;
                        }
                        self.vault_path = p;
                        self.vault_on = true;
                    }
                }
                self.persist();
                let obs = std::path::Path::new(&self.vault_path).join(".obsidian").is_dir();
                let msg = match (self.vault_on, obs) {
                    (false, _) => "sejf Obsidian: wylaczony".to_string(),
                    (true, true) => format!("sejf Obsidian: {} - agenci dostaja instrukcje (nowe rozmowy / nowe czaty)", self.vault_path),
                    (true, false) => format!("sejf: {} (uwaga: brak .obsidian/ - to na pewno sejf?)", self.vault_path),
                };
                self.say(msg);
            }
            "/pamiec" => self.memory_cmd(arg),
            "/mission" | "/misja" => self.mission_cmd(arg),
            "/test-stron" => self.probe_cmd(arg),
            "/komendy" => {
                self.reload_commands();
                let dirs: Vec<String> =
                    custom::command_dirs(std::path::Path::new(&self.cwd)).iter().map(|d| custom::tilde(d)).collect();
                let names: Vec<String> = self.custom_cmds.iter().map(|c| format!("/{}", c.name)).collect();
                let list = if names.is_empty() { "brak".to_string() } else { names.join(" ") };
                self.say(format!("wlasne komendy: {list} · pliki .md w: {}", dirs.join(", ")));
            }
            "/fallback" => {
                match arg {
                    "on" => self.fallback_on = true,
                    "off" => self.fallback_on = false,
                    "" => {}
                    _ => {
                        self.say("uzycie: /fallback on|off");
                        return true;
                    }
                }
                self.persist();
                let chain: Vec<String> =
                    self.fallback.iter().filter_map(|s| EngineSpec::parse(s)).map(|s| s.label()).collect();
                let msg = match (self.fallback_on, chain.is_empty()) {
                    (false, _) => "zmiana silnika po bledach: wylaczona".to_string(),
                    (true, true) => format!(
                        "zmiana silnika: tylko ponowienia ({}x) - dodaj silniki zapasowe w ustawieniach",
                        self.fb_retries
                    ),
                    (true, false) => format!(
                        "zmiana silnika: {} (ponowienia {}x, zapetlenie po {} bledach narzedzi)",
                        chain.join(" -> "),
                        self.fb_retries,
                        self.fb_streak
                    ),
                };
                self.say(msg);
            }
            "/swarm" => {
                if arg.is_empty() {
                    self.say("uzycie: /swarm <cel projektu>");
                } else if self.cur().mode == Mode::Orkiestra {
                    self.cur_mut().submit(arg.to_string(), format!("[rój] {arg}"), &opts);
                } else {
                    // jednorazowo prompt orkiestratora (w opencode ukryty, wycinany z historii)
                    let o = orchestra::orchestrator_prompt(&self.engines, self.max_agents);
                    let text = if web::is_web(&self.cur().engine) {
                        format!("{o}\n\nCel: {arg}")
                    } else {
                        format!("{}Cel: {arg}", orchestra::hidden(&o))
                    };
                    self.cur_mut().submit(text, format!("[rój] {arg}"), &opts);
                }
            }
            "/attach" => {
                let path = match (arg.strip_prefix("~/"), std::env::var("HOME")) {
                    (Some(rest), Ok(h)) => PathBuf::from(h).join(rest),
                    _ if arg.starts_with('/') => PathBuf::from(arg),
                    _ => PathBuf::from(&self.cur().cwd).join(arg),
                };
                if arg.is_empty() {
                    self.say("uzycie: /attach <plik> (albo przeciagnij plik do okna)");
                } else {
                    self.add_attachment(&path);
                }
            }
            "/compact" => self.cur_mut().start_compact(&opts),
            _ => {
                if self.cmds_at.elapsed() > std::time::Duration::from_secs(3) {
                    self.reload_commands();
                }
                let name = word[1..].to_lowercase();
                match self.custom_cmds.iter().find(|c| c.name == name).cloned() {
                    Some(c) => self.run_custom(c, arg),
                    None => self.say(format!("nieznana komenda {word} - wpisz / aby zobaczyc liste")),
                }
            }
        }
        ctx.request_repaint();
        true
    }

    fn add_attachment(&mut self, path: &std::path::Path) {
        let c = self.cur_mut();
        match load_attachment(path) {
            Ok(a) => {
                c.status = format!("zalacznik: {} ({} KB)", a.name, a.size / 1000 + 1);
                c.attachments.push(a);
            }
            Err(e) => c.err_banner = Some(e),
        }
    }

    /// Zapisuje rozmowe jako Markdown (domyslnie octocode-<id>.md w katalogu roboczym).
    fn export_chat(&mut self, arg: &str) {
        let c = self.cur_mut();
        if c.messages.is_empty() {
            c.status = "nie ma czego eksportowac".into();
            return;
        }
        let name = if arg.is_empty() {
            let stamp = c.chat_id.clone().unwrap_or_else(|| format!("{}", chats::now_secs()));
            format!("octocode-{stamp}.md")
        } else {
            arg.to_string()
        };
        let path = match (name.strip_prefix("~/"), std::env::var("HOME")) {
            (Some(rest), Ok(h)) => PathBuf::from(h).join(rest),
            _ => PathBuf::from(&c.cwd).join(&name),
        };
        if path.exists() {
            c.status = format!("plik {} juz istnieje - podaj inna nazwe", path.display());
            return;
        }
        match std::fs::write(&path, export_markdown(&c.messages)) {
            Ok(()) => c.status = format!("zapisano {}", path.display()),
            Err(e) => c.err_banner = Some(format!("eksport nie powiodl sie: {e}")),
        }
    }

    /// Indeksy komend pasujacych do wpisanego "/...", z uwzglednieniem Esc.
    fn slash_matches(&self) -> Vec<usize> {
        if self.slash_dismiss.as_deref() == Some(self.input.as_str()) {
            return Vec::new();
        }
        slash_filter(&self.input, &self.slash_items)
    }

    /// Zatwierdza komende z listy: z argumentami - uzupelnia pole, bez - wykonuje.
    fn accept_slash(&mut self, ctx: &egui::Context, idx: usize) {
        let Some(it) = self.slash_items.get(idx) else { return };
        let (name, takes_args) = (it.name.clone(), it.takes_args);
        let id = egui::Id::new("main_input");
        if takes_args {
            self.input = format!("{name} ");
            self.slash_dismiss = None;
            self.cursor_to_end(ctx);
        } else {
            self.input = name;
            self.send(ctx);
        }
        ctx.memory_mut(|m| m.request_focus(id));
    }

    fn cycle_agent(&mut self, dir: i32) {
        let i = AGENTS.iter().position(|a| *a == self.cur().agent).unwrap_or(0) as i32;
        let n = AGENTS.len() as i32;
        self.cur_mut().agent = AGENTS[((i + dir).rem_euclid(n)) as usize].to_string();
        self.remember_settings();
    }

    fn drain_meta(&mut self) -> bool {
        let mut changed = false;
        while let Ok(m) = self.meta_rx.try_recv() {
            changed = true;
            match m {
                Meta::Models(list) => self.models = list,
                Meta::Sessions(dir, list) if dir == PathBuf::from(&self.cwd) => self.sessions = list,
                Meta::Sessions(..) => {},
                Meta::Caps(map) => self.caps = Arc::new(map),
                Meta::History(uid, msgs) => {
                    if let Some(c) = self.convs.iter_mut().find(|c| c.uid == uid) {
                        c.load_history(msgs);
                    }
                }
                Meta::HistoryError(uid, e) => {
                    if let Some(c) = self.convs.iter_mut().find(|c| c.uid == uid) {
                        c.loading_history = false;
                        c.err_banner = Some(e);
                    }
                }
                Meta::Deleted(res) => match res {
                    Ok(id) => {
                        self.aliases.remove(&id);
                        self.persist();
                        self.sessions.retain(|s| s.id != id);
                        self.say("sesja usunieta");
                        self.refresh_sessions();
                    }
                    Err(e) => self.cur_mut().err_banner = Some(e),
                },
            }
        }
        changed
    }

    /// opencode nie zna wariantu modelu: znika z pokretel (i z domyslnych ustawien).
    fn forget_variant(&mut self, model: &str, variant: &str) {
        if let Some(c) = Arc::make_mut(&mut self.caps).get_mut(model) {
            c.efforts.retain(|e| e != variant);
            match variant {
                "thinking" | "none" => c.toggle = false,
                "high" | "max" if c.efforts.is_empty() => c.budget = None,
                _ => {}
            }
        }
        if self.model == model && self.effort == variant {
            self.effort.clear();
            self.persist();
        }
    }

    /// Zdarzenia wszystkich rozmow (tez tych w tle), kolejka i petle.
    fn drain(&mut self, ctx: &egui::Context) -> bool {
        let mut changed = false;
        let opts = self.opts();
        let mut any_busy = false;
        let (mut refresh, mut chats_changed) = (false, false);
        for i in 0..self.convs.len() {
            let fx = self.convs[i].drain(&opts);
            changed |= !fx.is_empty();
            for e in fx {
                match e {
                    // maskotka reaguje na rozmowe, ktora widac
                    Effect::Mood(m) if i == self.active => self.set_mood(m),
                    Effect::Mood(_) | Effect::Updated => {}
                    Effect::RefreshSessions => refresh = true,
                    Effect::ChatsChanged => chats_changed = true,
                    Effect::Finished if i != self.active => self.convs[i].unseen = true,
                    Effect::Finished => {}
                    Effect::VariantRejected(model, variant) => self.forget_variant(&model, &variant),
                }
            }
            let was_busy = self.convs[i].busy;
            self.convs[i].pump(&opts);
            if !was_busy && self.convs[i].busy {
                chats_changed = true;
                if i == self.active {
                    self.set_mood(theme::Mood::Working);
                }
            }
            any_busy |= self.convs[i].busy;
            if self.convs[i].loop_state.is_some() {
                ctx.request_repaint_after(Duration::from_secs(1));
            }
        }
        if refresh {
            self.refresh_sessions();
        }
        if chats_changed {
            self.reload_chats();
        }
        if any_busy {
            ctx.request_repaint_after(Duration::from_millis(80));
        }
        changed || chats_changed
    }
}

impl eframe::App for OctoApp {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        self.now = ctx.input(|i| i.time);
        if self.convs.iter().any(|c| web::is_web(&c.engine)) {
            // odswiez wskaznik polaczenia z rozszerzeniem
            ctx.request_repaint_after(Duration::from_secs(2));
        }
        self.drain(ctx);
        self.drain_meta();

        // przeciagnij i upusc pliki do okna = zalaczniki
        let dropped = ctx.input(|i| i.raw.dropped_files.clone());
        for f in dropped {
            if let Some(p) = f.path {
                self.add_attachment(&p);
            }
        }
        if ctx.input(|i| !i.raw.hovered_files.is_empty()) {
            let r = ctx.screen_rect();
            let p = ctx.layer_painter(egui::LayerId::new(egui::Order::Foreground, egui::Id::new("drop")));
            p.rect_filled(r, 0.0, Color32::from_black_alpha(170));
            p.text(
                r.center(),
                egui::Align2::CENTER_CENTER,
                "Upusc plik, aby dolaczyc go do wiadomosci",
                egui::FontId::proportional(22.0),
                theme::TEXT,
            );
        }

        // Zmiana agenta odpala animacje maskotki (plan = okulary, build = mlotek,
        // nyx = rozki). Na starcie (prev_agent pusty) od razu stan koncowy.
        let agent = self.cur().agent.clone();
        if agent != self.prev_agent {
            let anim = theme::anim_for(&self.prev_agent, &agent);
            let start = if self.prev_agent.is_empty() { self.now - 1000.0 } else { self.now };
            self.mascot = (anim, start);
            self.prev_agent = agent;
        }

        // ---- skroty klawiszowe ----
        use egui::{Key, Modifiers};
        if ctx.input_mut(|i| i.consume_key(Modifiers::COMMAND, Key::N)) {
            self.new_chat();
        }
        if ctx.input_mut(|i| i.consume_key(Modifiers::COMMAND, Key::W)) && self.convs.len() > 1 {
            self.close_conv(self.active);
        }
        // Ctrl+PageUp / Ctrl+PageDown: poprzednia / nastepna otwarta rozmowa
        let n = self.convs.len();
        if ctx.input_mut(|i| i.consume_key(Modifiers::COMMAND, Key::PageDown)) {
            self.activate((self.active + 1) % n);
        }
        if ctx.input_mut(|i| i.consume_key(Modifiers::COMMAND, Key::PageUp)) {
            self.activate((self.active + n - 1) % n);
        }
        if ctx.input_mut(|i| i.consume_key(Modifiers::COMMAND, Key::K)) {
            self.sidebar_open = true;
            self.focus_search = true;
        }
        if ctx.input_mut(|i| i.consume_key(Modifiers::COMMAND, Key::B)) {
            self.sidebar_open = !self.sidebar_open;
        }
        let modal = self.renaming.is_some() || self.confirm_delete.is_some() || self.slash_open;
        if !modal {
            // Tab / Shift+Tab: zmiana agenta (z animacja maskotki)
            if ctx.input_mut(|i| i.consume_key(Modifiers::SHIFT, Key::Tab)) {
                self.cycle_agent(-1);
            } else if ctx.input_mut(|i| i.consume_key(Modifiers::NONE, Key::Tab)) {
                self.cycle_agent(1);
            }
            // Esc: przerwij odpowiedz
            if self.cur().busy && ctx.input(|i| i.key_pressed(Key::Escape)) {
                self.cur_mut().stop();
            }
        }

        self.sidebar(ctx);
        self.top_bar(ctx);
        self.input_bar(ctx);
        if self.show_settings {
            self.settings_window(ctx);
        }
        if self.confirm_delete.is_some() {
            self.delete_window(ctx);
        }
        self.chat_area(ctx);
    }
}

#[cfg(test)]
mod loop_tests {
    use super::*;

    #[test]
    fn parses_intervals() {
        assert_eq!(parse_interval("30s"), Some(Duration::from_secs(30)));
        assert_eq!(parse_interval("5m"), Some(Duration::from_secs(300)));
        assert_eq!(parse_interval("2h"), Some(Duration::from_secs(7200)));
        assert_eq!(parse_interval("0m"), None);
        assert_eq!(parse_interval("abc"), None);
        assert_eq!(parse_interval("m"), None);
        assert_eq!(fmt_dur(Duration::from_secs(300)), "5m");
        assert_eq!(fmt_dur(Duration::from_secs(90)), "90s");
    }

    #[test]
    fn parses_loop_marker() {
        let (m, t) = parse_loop_marker("Zrobione.\n`[LOOP: 5m]`");
        assert_eq!(m, Some(Some(Duration::from_secs(300))));
        assert_eq!(t, "Zrobione.");
        assert_eq!(parse_loop_marker("ok\n[LOOP: stop]").0, Some(None));
        assert_eq!(parse_loop_marker("brak znacznika").0, None);
        assert_eq!(parse_interval("18446744073709551615h"), None);
        assert_eq!(parse_loop_marker("[LOOP: bzdura]").0, None);
    }

    #[test]
    fn slash_list_filters() {
        let items = slash_items(&[]);
        let f = |s: &str| slash_filter(s, &items);
        assert_eq!(f("/").len(), SLASH.len());
        assert_eq!(f("/lo"), vec![0, 1]);
        assert_eq!(f("/loop s"), vec![1]);
        assert_eq!(f("/NEW"), vec![2]);
        assert!(f("/loop 5m robota").is_empty());
        assert!(f("zwykly tekst").is_empty());
        assert!(f("/a\nb").is_empty());
        // wlasne komendy dochodza na koncu listy
        let own = custom::parse_command("notatka", "Zapisz: $ARGUMENTS", std::path::PathBuf::from("/x/notatka.md"));
        let items = slash_items(&[own]);
        let hit = slash_filter("/not", &items);
        assert_eq!(hit, vec![SLASH.len()]);
        assert!(items[hit[0]].takes_args && items[hit[0]].name == "/notatka");
    }

    #[test]
    fn history_dedupes_and_caps() {
        let mut h = Vec::new();
        history_push(&mut h, "a");
        history_push(&mut h, "a");
        history_push(&mut h, "  ");
        history_push(&mut h, " b ");
        assert_eq!(h, vec!["a", "b"]);
        for i in 0..300 {
            history_push(&mut h, &format!("p{i}"));
        }
        assert_eq!(h.len(), 200);
        assert_eq!(h.last().unwrap(), "p299");
    }

    #[test]
    fn base64_and_attachments() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
        let d = std::env::temp_dir().join(format!("octo-att-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("a.rs"), "fn main() {}").unwrap();
        std::fs::write(d.join("b.png"), [0x89, b'P', b'N', b'G', 0, 1, 2]).unwrap();
        let a = load_attachment(&d.join("a.rs")).unwrap();
        assert!(matches!(a.kind, AttKind::Text(ref t) if t == "fn main() {}"));
        let b = load_attachment(&d.join("b.png")).unwrap();
        assert!(matches!(b.kind, AttKind::Upload { ref mime, .. } if mime == "image/png"));
        assert!(load_attachment(&d.join("brak")).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn search_and_export() {
        let mut a = Message::empty_assistant();
        a.content = "Zrobione".into();
        a.tools.push(ToolChip {
            id: "1".into(),
            name: "bash".into(),
            status: "completed".into(),
            input: serde_json::json!({"command": "ls -la"}),
            output: "plik.txt".into(),
        });
        assert!(msg_matches(&a, "ZROB"));
        assert!(msg_matches(&a, "plik.txt"));
        assert!(msg_matches(&a, "ls -la"));
        assert!(!msg_matches(&a, "nic"));
        let md = export_markdown(&[Message::user("czesc".into()), a]);
        assert!(md.contains("## Ty\n\nczesc") && md.contains("```bash\nls -la\n```") && md.contains("plik.txt"));
    }

    #[test]
    fn slash_word_vs_path() {
        assert!(is_slash_word("/loop"));
        assert!(is_slash_word("/new"));
        assert!(!is_slash_word("/home/vsake"));
        assert!(!is_slash_word("/"));
        assert!(!is_slash_word("loop"));
        assert!(is_slash_word("/moja-komenda_2"));
        assert!(!is_slash_word("/2fa"));
    }
}
