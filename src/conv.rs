//! Rozmowa: wiadomosci, zalaczniki, petla /loop.

use crate::*;

#[derive(Clone, PartialEq)]
pub(crate) enum Role {
    User,
    Assistant,
}

#[derive(Clone, Serialize)]
pub(crate) struct ToolChip {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) status: String,
    pub(crate) input: serde_json::Value,
    pub(crate) output: String,
}

/// Zalacznik do nastepnej wiadomosci: tekst wchodzi do promptu, reszta (obrazy, PDF...) jest
/// wgrywana do czatu na stronie przez rozszerzenie (albo przekazywana opencode przez `-f`).
#[derive(Clone)]
pub(crate) struct Attachment {
    pub(crate) name: String,
    pub(crate) size: usize,
    pub(crate) kind: AttKind,
}

#[derive(Clone)]
pub(crate) enum AttKind {
    Text(String),
    /// obraz/PDF: do wgrania w czat web albo `-f path` dla opencode (gdy model je przyjmuje)
    Upload { mime: String, b64: String, path: PathBuf },
}

pub(crate) const MAX_TEXT_ATT: usize = 200_000;
pub(crate) const MAX_UPLOAD_ATT: usize = 8_000_000;


/// Wczytuje plik jako zalacznik: tekst (UTF-8, do 200 KB) trafia do promptu, reszta do wgrania.
pub(crate) fn load_attachment(path: &std::path::Path) -> Result<Attachment, String> {
    let name = path.file_name().map_or("plik".to_string(), |n| n.to_string_lossy().to_string());
    let info = path.metadata().map_err(|e| format!("{name}: {e}"))?;
    if !info.is_file() || info.len() > MAX_UPLOAD_ATT as u64 {
        return Err(format!("{name}: wybierz zwykły plik do 8 MB"));
    }
    let bytes = std::fs::read(path).map_err(|e| format!("nie moge wczytac {name}: {e}"))?;
    let is_media = matches!(
        mime_for(&name),
        m if m.starts_with("image/") || m == "application/pdf" || m.contains("officedocument")
    );
    if !is_media && bytes.len() <= MAX_TEXT_ATT && !bytes.contains(&0) {
        if let Ok(t) = String::from_utf8(bytes.clone()) {
            return Ok(Attachment { name, size: bytes.len(), kind: AttKind::Text(t) });
        }
    }
    if bytes.len() > MAX_UPLOAD_ATT {
        return Err(format!("{name}: za duzy ({} MB, maks. 8 MB)", bytes.len() / 1_000_000));
    }
    Ok(Attachment {
        size: bytes.len(),
        kind: AttKind::Upload { mime: mime_for(&name).to_string(), b64: base64(&bytes), path: path.to_path_buf() },
        name,
    })
}

#[derive(Clone)]
pub(crate) struct Message {
    pub(crate) role: Role,
    pub(crate) content: String,
    // czesci tekstu asystenta wg id (laczone w kolejnosci przybycia)
    pub(crate) parts: BTreeMap<String, String>,
    pub(crate) part_order: Vec<String>,
    pub(crate) tools: Vec<ToolChip>,
    pub(crate) reasoning: String,
}

impl Message {
    pub(crate) fn user(text: String) -> Self {
        Message {
            role: Role::User,
            content: text,
            parts: BTreeMap::new(),
            part_order: Vec::new(),
            tools: Vec::new(),
            reasoning: String::new(),
        }
    }
    pub(crate) fn empty_assistant() -> Self {
        Message {
            role: Role::Assistant,
            content: String::new(),
            parts: BTreeMap::new(),
            part_order: Vec::new(),
            tools: Vec::new(),
            reasoning: String::new(),
        }
    }
    pub(crate) fn rebuild(&mut self) {
        let mut s = String::new();
        for id in &self.part_order {
            if let Some(t) = self.parts.get(id) {
                s.push_str(t);
            }
        }
        self.content = engine::clean_text(&s);
    }
}

/// Petla w stylu Claude Code (/loop): ten sam prompt cyklicznie w biezacej rozmowie.
pub(crate) struct LoopState {
    pub(crate) prompt: String,
    /// None = tryb dynamiczny (agent sam wybiera przerwe znacznikiem [LOOP: 5m])
    pub(crate) interval: Option<Duration>,
    pub(crate) next_at: Option<Instant>,
    pub(crate) runs: u32,
}

pub(crate) const COMPACT_PROMPT: &str = "[KOMPAKTOWANIE ROZMOWY] Nie uruchamiaj zadnych komend i nie pisz blokow ```bash. Napisz zwiezle podsumowanie calej dotychczasowej rozmowy, tak bym mogl kontynuowac w nowym czacie bez historii: cel uzytkownika, co zostalo zrobione (pliki, komendy, decyzje), aktualny stan, otwarte problemy i nastepne kroki. Maksymalnie okolo 400 slow.";

/// Czy wiadomosc (tresc, komendy lub ich wynik) zawiera tekst - bez rozrozniania wielkosci liter.
pub(crate) fn msg_matches(m: &Message, q: &str) -> bool {
    let q = q.to_lowercase();
    m.content.to_lowercase().contains(&q)
        || m.tools.iter().any(|t| {
            t.input.to_string().to_lowercase().contains(&q) || t.output.to_lowercase().contains(&q)
        })
}

/// Rozmowa jako Markdown (bez rozumowania modelu).
pub(crate) fn export_markdown(msgs: &[Message]) -> String {
    let mut out = String::from("# Rozmowa OctoCode\n\n");
    for m in msgs {
        match m.role {
            Role::User => out.push_str(&format!("## Ty\n\n{}\n\n", m.content.trim())),
            Role::Assistant => {
                if m.content.trim().is_empty() && m.tools.is_empty() {
                    continue;
                }
                out.push_str("## OctoCode\n\n");
                if !m.content.trim().is_empty() {
                    out.push_str(&format!("{}\n\n", m.content.trim()));
                }
                for t in &m.tools {
                    let cmd = t.input.get("command").and_then(|c| c.as_str()).map(String::from)
                        .unwrap_or_else(|| t.input.to_string());
                    out.push_str(&format!("**{}** ({}):\n\n```bash\n{}\n```\n\n", t.name, t.status, cmd));
                    if !t.output.trim().is_empty() {
                        out.push_str(&format!("```text\n{}\n```\n\n", t.output.trim_end()));
                    }
                }
            }
        }
    }
    out
}

/// Wiadomosc czekajaca w kolejce, az rozmowa skonczy biezaca odpowiedz.
#[derive(Clone)]
pub(crate) struct Queued {
    pub(crate) text: String,
    pub(crate) display: String,
    pub(crate) attachments: Vec<Attachment>,
}

/// Ustawienia globalne potrzebne przy wysylaniu.
#[derive(Default)]
pub(crate) struct RunOpts {
    pub(crate) approve: bool,
    pub(crate) max_agents: usize,
    /// pokretla modeli opencode (z models.json)
    pub(crate) caps: Arc<HashMap<String, ModelCaps>>,
    /// domyslny silnik subagentow (None = ten sam co rozmowa)
    pub(crate) sub_engine: Option<EngineSpec>,
    /// tryb planer -> wykonawca: planer (None = silnik rozmowy) i recenzent (None = bez recenzji)
    pub(crate) planner: Option<EngineSpec>,
    pub(crate) reviewer: Option<EngineSpec>,
    pub(crate) rounds: usize,
    /// silniki, ktore agent moze wybierac przy delegacji
    pub(crate) engines: Vec<String>,
    /// automatyczna zmiana silnika po bledach
    pub(crate) fallback: fallback::Policy,
    /// sejf Obsidian (sciezka, gdy wlaczony) - instrukcje dla agentow
    pub(crate) vault: Option<String>,
    /// pamiec projektu (.octocode/*.md): czytanie i automatyczny zapis
    pub(crate) memory: bool,
}

/// Skutki zdarzen rozmowy, ktore obsluguje aplikacja (maskotka, panel boczny).
pub(crate) enum Effect {
    Updated,
    Mood(theme::Mood),
    RefreshSessions,
    ChatsChanged,
    /// odpowiedz sie skonczyla (do oznaczenia rozmowy w tle jako nowej)
    Finished,
    /// opencode odrzucil wariant modelu (model, wariant) - chip ma zniknac
    VariantRejected(String, String),
}

/// Jedna rozmowa: wiadomosci, silnik, praca w tle, kolejka. Kilka moze dzialac naraz.
pub(crate) struct Conv {
    /// lokalny identyfikator (do historii z opencode i listy otwartych rozmow)
    pub(crate) uid: u64,
    pub(crate) cwd: String,
    /// silnik odpowiedzi: "opencode" albo klucz strony web ("deepseek", "qwen", "zai", "chatgpt", "kimi")
    pub(crate) engine: String,
    /// silniki web: myslenie na stronie (DeepThink itp.); None = jak ustawione na stronie
    pub(crate) web_thinking: Option<bool>,
    pub(crate) model: String,
    /// wariant modelu opencode (`model#wariant`): efort, poziom budzetu albo `thinking`/`none`
    pub(crate) effort: String,
    /// `--thinking`: pokazuj bloki rozumowania
    pub(crate) show_thinking: bool,
    /// tryb pracy: solo, planer -> wykonawca (-> recenzent), orkiestrator
    pub(crate) mode: Mode,
    /// drzewo zadan rozmowy (tury i ich podzadania)
    pub(crate) tasks: Vec<TaskInfo>,
    pub(crate) turn_no: usize,
    pub(crate) agent: String,
    pub(crate) messages: Vec<Message>,
    pub(crate) busy: bool,
    pub(crate) rx: Option<Receiver<Engine>>,
    pub(crate) run: Option<RunHandle>,
    pub(crate) stopped: bool,
    /// sesja opencode
    pub(crate) session_id: Option<String>,
    /// zapis w magazynie OctoCode (oc_... / ds_...) i data utworzenia
    pub(crate) chat_id: Option<String>,
    pub(crate) created: i64,
    /// czy w obecnym czacie na stronie poszla juz pierwsza wiadomosc
    pub(crate) ds_started: bool,
    /// agent, ktorego prompt strona ma juz w biezacym czacie
    pub(crate) ds_primed: Option<String>,
    /// pamiec projektu: czy sesja opencode zna zasady zapisu i ktore zadania rozmowa juz widziala
    pub(crate) mem_primed: bool,
    pub(crate) mem_seen: memory::Seen,
    /// ruch w czacie na stronie od ostatniego pelnego promptu agenta (znaki)
    pub(crate) ds_since_prime: usize,
    /// adres czatu na stronie i czy przy najblizszej wiadomosci na niego wrocic
    pub(crate) ds_chat_url: Option<String>,
    pub(crate) ds_goto: bool,
    /// kanal karty tej rozmowy "<site>:<nazwa>" (przydzielany przy pierwszej wiadomosci)
    pub(crate) chan: Option<String>,
    pub(crate) loop_state: Option<LoopState>,
    /// misja prowadzona w tej rozmowie (/mission)
    pub(crate) mission: Option<mission::Live>,
    /// zalaczniki czekajace na wyslanie z nastepna wiadomoscia
    pub(crate) attachments: Vec<Attachment>,
    /// widok: pierwsza widoczna wiadomosc (/clear) i filtr tekstu (/search)
    pub(crate) view_from: usize,
    pub(crate) chat_filter: Option<String>,
    /// trwa /compact: po odpowiedzi podsumowanie przechodzi do nowego czatu
    pub(crate) compacting: bool,
    /// podsumowanie do dolaczenia do pierwszej wiadomosci w nowym czacie na stronie
    pub(crate) carry: Option<String>,
    pub(crate) queue: VecDeque<Queued>,
    /// kolejka wstrzymana (po Stop), az uzytkownik ja wznowi
    pub(crate) queue_paused: bool,
    /// "wyslij teraz" przerwalo odpowiedz - po Stop kolejka idzie dalej
    pub(crate) resume_after_stop: bool,
    /// niewyslany tekst pola wpisywania (przy przelaczaniu rozmow)
    pub(crate) draft: String,
    pub(crate) status: String,
    pub(crate) err_banner: Option<String>,
    pub(crate) start: Instant,
    pub(crate) last_tokens: (u64, u64),
    /// suma tokenow (wejscie, wyjscie) i kosztu tej rozmowy oraz zajetosc kontekstu po ostatnim kroku
    pub(crate) tokens_total: (u64, u64),
    pub(crate) cost_total: f64,
    pub(crate) ctx_used: u64,
    /// ostatnio wyslana wiadomosc (do ponowienia bez odrzuconego wariantu)
    pub(crate) last_prompt: Option<Queued>,
    /// sesja powstala w biezacym przebiegu (przy ponowieniu zaczynamy od nowa)
    pub(crate) fresh_session: bool,
    /// wariant odrzucony przez opencode w biezacym przebiegu
    pub(crate) rejected: Option<(String, String)>,
    /// zmiana silnika: obserwacja narzedzi tury, powod zapetlenia (czeka na koniec przebiegu),
    /// silniki juz probowane w tej turze, ponowienia na biezacym, czy wysylka to ponowienie
    pub(crate) watch: fallback::Watch,
    pub(crate) fb_reason: Option<String>,
    pub(crate) fb_tried: Vec<EngineSpec>,
    pub(crate) fb_retries: usize,
    pub(crate) fb_resend: bool,
    pub(crate) loading_history: bool,
    /// skonczyla odpowiedz w tle i nie byla jeszcze ogladana
    pub(crate) unseen: bool,
}

impl Conv {
    pub(crate) fn new(uid: u64, cwd: &str, engine: &str, model: &str, effort: &str, agent: &str) -> Self {
        Conv {
            uid,
            cwd: cwd.to_string(),
            engine: engine.to_string(),
            web_thinking: None,
            model: model.to_string(),
            effort: effort.to_string(),
            show_thinking: true,
            mode: Mode::Solo,
            tasks: Vec::new(),
            turn_no: 0,
            agent: agent.to_string(),
            messages: Vec::new(),
            busy: false,
            rx: None,
            run: None,
            stopped: false,
            session_id: None,
            chat_id: None,
            created: 0,
            ds_started: false,
            ds_primed: None,
            mem_primed: false,
            mem_seen: Default::default(),
            ds_since_prime: 0,
            ds_chat_url: None,
            ds_goto: false,
            chan: None,
            loop_state: None,
            mission: None,
            attachments: Vec::new(),
            view_from: 0,
            chat_filter: None,
            compacting: false,
            carry: None,
            queue: VecDeque::new(),
            queue_paused: false,
            resume_after_stop: false,
            draft: String::new(),
            status: "gotowa".into(),
            err_banner: None,
            start: Instant::now(),
            last_tokens: (0, 0),
            tokens_total: (0, 0),
            cost_total: 0.0,
            ctx_used: 0,
            last_prompt: None,
            fresh_session: false,
            rejected: None,
            watch: Default::default(),
            fb_reason: None,
            fb_tried: Vec::new(),
            fb_retries: 0,
            fb_resend: false,
            loading_history: false,
            unseen: false,
        }
    }

    /// Pusta i bezczynna: mozna ja wykorzystac zamiast otwierac nowa.
    pub(crate) fn is_blank(&self) -> bool {
        self.messages.is_empty()
            && !self.busy
            && !self.loading_history
            && self.session_id.is_none()
            && self.chat_id.is_none()
            && self.queue.is_empty()
    }

    /// Id do panelu bocznego i nazw (zapis OctoCode albo sesja opencode).
    pub(crate) fn list_id(&self) -> Option<&str> {
        self.chat_id.as_deref().or(self.session_id.as_deref())
    }

    /// Tytul: wlasna nazwa, pierwsza wiadomosc uzytkownika albo "Nowy czat".
    pub(crate) fn title(&self, aliases: &HashMap<String, String>) -> String {
        for id in [self.chat_id.as_ref(), self.session_id.as_ref()].into_iter().flatten() {
            if let Some(a) = aliases.get(id) {
                return a.clone();
            }
        }
        match self.messages.iter().find(|m| m.role == Role::User) {
            Some(m) => truncate(m.content.lines().next().unwrap_or("").trim(), 60),
            None if self.loading_history => "wczytuje...".into(),
            None => "Nowy czat".into(),
        }
    }

    /// Model do przekazania: model + ewentualny wariant efortu (model#effort).
    pub(crate) fn effective_model(&self) -> Option<String> {
        if self.model.trim().is_empty() {
            return None;
        }
        if self.effort.trim().is_empty() {
            Some(self.model.clone())
        } else {
            Some(format!("{}#{}", self.model, self.effort))
        }
    }

    pub(crate) fn cur_assistant(&mut self) -> Option<&mut Message> {
        self.messages.iter_mut().rev().find(|m| m.role == Role::Assistant)
    }

    /// Czysci rozmowe w miejscu (nowy czat w tej samej zakladce; kanal karty zostaje).
    pub(crate) fn reset(&mut self) {
        self.attachments.clear();
        self.messages.clear();
        self.session_id = None;
        self.chat_id = None;
        self.created = 0;
        self.ds_started = false;
        self.ds_primed = None;
        self.mem_primed = false;
        self.mem_seen = Default::default();
        self.ds_since_prime = 0;
        self.ds_chat_url = None;
        self.ds_goto = false;
        self.loop_state = None;
        self.mission = None;
        self.reset_view();
        self.queue.clear();
        self.queue_paused = false;
        self.status = "nowy czat".into();
        self.last_tokens = (0, 0);
        self.tokens_total = (0, 0);
        self.cost_total = 0.0;
        self.ctx_used = 0;
        self.tasks.clear();
        self.turn_no = 0;
        self.err_banner = None;
        self.loading_history = false;
    }

    /// Zeruje stan widoku i kompaktowania przy zmianie rozmowy.
    pub(crate) fn reset_view(&mut self) {
        self.view_from = 0;
        self.chat_filter = None;
        self.compacting = false;
        self.carry = None;
    }

    /// Wiadomosc od uzytkownika: wysylka od razu albo do kolejki, gdy trwa odpowiedz.
    pub(crate) fn submit(&mut self, text: String, display: String, opts: &RunOpts) {
        if self.busy {
            let attachments = std::mem::take(&mut self.attachments);
            self.queue.push_back(Queued { text, display, attachments });
            self.status = format!("w kolejce: {}", self.queue.len());
        } else {
            self.queue_paused = false;
            self.send_text(text, display, opts);
        }
    }

    /// Wywolywane co klatke: gdy rozmowa jest wolna - nastepna wiadomosc z kolejki,
    /// a jesli kolejka pusta - przebieg petli /loop, gdy nadszedl jego czas.
    pub(crate) fn pump(&mut self, opts: &RunOpts) {
        if self.busy {
            return;
        }
        if !self.queue_paused {
            if let Some(q) = self.queue.pop_front() {
                let draft_files = std::mem::replace(&mut self.attachments, q.attachments);
                self.send_text(q.text, q.display, opts);
                self.attachments = draft_files;
                return;
            }
        }
        if self.loop_state.as_ref().map_or(false, |l| l.next_at.map_or(false, |t| Instant::now() >= t)) {
            self.fire_loop(opts);
        }
    }

    /// "wyslij teraz": wiadomosc z kolejki na poczatek; trwajaca odpowiedz jest przerywana.
    pub(crate) fn send_now(&mut self, i: usize, opts: &RunOpts) {
        let Some(q) = self.queue.remove(i) else { return };
        self.queue.push_front(q);
        self.queue_paused = false;
        if self.busy {
            self.resume_after_stop = true;
            self.stop();
        } else {
            self.pump(opts);
        }
    }

    pub(crate) fn send_text(&mut self, text: String, display: String, opts: &RunOpts) {
        if text.is_empty() || self.busy {
            return;
        }
        self.last_prompt = Some(Queued { text: text.clone(), display: display.clone(), attachments: self.attachments.clone() });
        // nowa tura od uzytkownika zeruje licznik prob; ponowienie po bledzie go kontynuuje
        if std::mem::take(&mut self.fb_resend) {
        } else {
            self.fb_tried.clear();
            self.fb_retries = 0;
        }
        self.watch = Default::default();
        self.fb_reason = None;
        let caps = opts.caps.get(&self.model).cloned();
        // zalaczniki: tekst do promptu, obrazy/PDF do wgrania w czat na stronie
        // albo przekazania opencode (`-f`), gdy model przyjmuje taki rodzaj wejscia
        let (mut text, mut display) = (text, display);
        let mut files: Vec<serde_json::Value> = Vec::new();
        let mut paths: Vec<PathBuf> = Vec::new();
        for a in std::mem::take(&mut self.attachments) {
            display.push_str(&format!("\n[zalacznik: {}]", a.name));
            match a.kind {
                AttKind::Text(c) => {
                    let f = if c.contains("```") { "````" } else { "```" };
                    text.push_str(&format!("\n\n[PLIK: {}]\n{f}\n{c}\n{f}", a.name));
                }
                AttKind::Upload { mime, b64, path } => {
                    let kind = if mime == "application/pdf" { "pdf" } else { "image" };
                    if web::is_web(&self.engine) {
                        text.push_str(&format!("\n\n[ZALACZNIK: {} - wgrany do czatu]", a.name));
                        files.push(serde_json::json!({"name": a.name, "mime": mime, "b64": b64}));
                    } else if mime.starts_with("image/") || kind == "pdf" {
                        match &caps {
                            Some(c) if c.accepts(kind) => paths.push(path),
                            Some(_) => self.status = format!("{}: ten model nie przyjmuje plikow typu {kind}", a.name),
                            // nieznany model (np. domyslny) - niech opencode sam zdecyduje
                            None => paths.push(path),
                        }
                    } else {
                        self.status = format!("{}: ten rodzaj pliku dziala tylko na silnikach web", a.name);
                    }
                }
            }
        }
        self.err_banner = None;
        let first_line = truncate(display.lines().next().unwrap_or("").trim(), 60);
        self.messages.push(Message::user(display));
        self.messages.push(Message::empty_assistant());
        self.busy = true;
        self.stopped = false;
        self.status = "osmiorniczka pracuje...".into();
        self.start = Instant::now();

        let (tx, rx) = channel();
        self.rx = Some(rx);
        self.turn_no += 1;
        #[cfg(test)]
        if self.engine == "test" {
            drop(tx);
            return; // testy kolejki: bez prawdziwego silnika (zdarzenia wstrzykuje test)
        }
        // tura w drzewie zadan i ustawienia delegacji (subagenci, druga opinia)
        let mode = if self.compacting { Mode::Solo } else { self.mode };
        let root = if opts.memory { memory::project_root(&self.cwd) } else { None };
        let deleg = Deleg {
            default: opts.sub_engine.clone(),
            engines: opts.engines.clone(),
            max_agents: opts.max_agents,
            approve: opts.approve && self.agent != "plan",
            agent: self.agent.clone(),
            parent: None,
            prefix: String::new(),
            // instrukcje uzytkownika czytane przy kazdej wysylce (edycja OCTO.md dziala od razu)
            extra: orchestra::Extra {
                web: custom::instructions_block(std::path::Path::new(&self.cwd), true, opts.vault.as_deref()),
                oc: custom::instructions_block(std::path::Path::new(&self.cwd), false, opts.vault.as_deref()),
                memory: root.clone(),
            },
            memory: root.filter(|_| !self.compacting).map(|root| memory::Link { root, seen: self.mem_seen.clone() }),
            rules: String::new(),
        };
        let orchestrator = (mode == Mode::Orkiestra).then(|| orchestra::orchestrator_prompt(&opts.engines, opts.max_agents));
        let task = text.clone();
        let exec = if web::is_web(&self.engine) {
            // kanal z innej strony (silnik zmieniony w pustej rozmowie) - oddaj go
            if self.chan.as_deref().map_or(false, |c| web::chan_site(c) != self.engine) {
                if let Some(c) = self.chan.take() {
                    web::bridge().free(&c, true);
                }
            }
            // kazda rozmowa ma wlasna karte (kanal) na swojej stronie, wiec kilka moze pracowac naraz
            let chan = self.chan.get_or_insert_with(|| web::bridge().acquire(&self.engine, "c")).clone();
            // Prompt agenta (w tym nyx) idzie tylko do czatu na stronie - w UI widac sam tekst uzytkownika.
            // Pelny prompt agenta: nowy czat, zmiana agenta albo przypomnienie, gdy rozmowa urosla
            // (strony obcinaja poczatek dlugiego czatu i model zapomina instrukcje).
            // po /compact pierwsza wiadomosc w nowym czacie niesie podsumowanie
            let text = match (self.ds_started, self.carry.take()) {
                (false, Some(c)) => format!(
                    "[KONTEKST: podsumowanie wczesniejszej rozmowy z tym samym uzytkownikiem - uzyj go jako tla]\n{c}\n[KONIEC KONTEKSTU]\n\n{text}"
                ),
                (_, c) => {
                    self.carry = c;
                    text
                }
            };
            let text = match &orchestrator {
                Some(o) => format!("{o}\n\n{text}"),
                None => text,
            };
            let agent_changed = self.ds_primed.as_deref() != Some(self.agent.as_str());
            let reprime = !agent_changed && self.ds_since_prime > web::REPRIME_CHARS;
            let req = web::DsRequest {
                text,
                agent: self.agent.clone(),
                cwd: PathBuf::from(&self.cwd),
                new_chat: !self.ds_started,
                send_prompt: agent_changed || reprime,
                reprime,
                since_prime: self.ds_since_prime,
                // wznowiona rozmowa: rozszerzenie wraca na jej czat (tylko przy pierwszej wiadomosci)
                chat_url: if self.ds_goto { self.ds_chat_url.clone() } else { None },
                approve: opts.approve && self.agent != "plan",
                dry: self.compacting,
                files,
                max_agents: opts.max_agents,
                chan,
                thinking: self.web_thinking,
                deleg: deleg.clone(),
                ..Default::default()
            };
            self.ds_goto = false;
            self.ds_started = true;
            self.ds_primed = Some(self.agent.clone());
            orchestra::Exec::Web(req)
        } else {
            // wariant, ktorego model nie ma (np. po zmianie modelu w kolejce), nie idzie do opencode
            if let Some(c) = &caps {
                if !self.effort.is_empty() && !c.variants().contains(&self.effort) {
                    self.effort.clear();
                }
            }
            self.fresh_session = self.session_id.is_none();
            self.rejected = None;
            // ukryte instrukcje (wycinane z historii): delegacja na poczatku sesji, tryb orkiestratora
            let own = EngineSpec::of_conv(&self.engine, self.effective_model());
            let mut head = String::new();
            // nowa sesja po zmianie silnika: skrot wczesniejszej rozmowy
            if self.session_id.is_none() {
                if let Some(c) = self.carry.take() {
                    head.push_str(&orchestra::hidden(&format!(
                        "[KONTEKST: wczesniejsza czesc tej rozmowy (prowadzona innym silnikiem) - uzyj jej jako tla]\n{c}\n[KONIEC KONTEKSTU]"
                    )));
                }
            }
            if self.session_id.is_none() || orchestrator.is_some() {
                head.push_str(&orchestra::opencode_prefix(&deleg, &own));
            }
            if self.session_id.is_none() && !deleg.extra.oc.is_empty() {
                head.push_str(&orchestra::hidden(&deleg.extra.oc));
            }
            // pamiec projektu: na poczatku sesji albo gdy sesja nie zna jeszcze zasad zapisu (np. zaczeta w planie)
            let write = deleg.memory.is_some() && self.agent != "plan";
            if self.session_id.is_none() || (write && !self.mem_primed) {
                self.mem_primed = write;
                let mem = memory::prompt(deleg.extra.memory.as_deref(), deleg.memory.as_ref(), !write);
                if !mem.is_empty() {
                    head.push_str(&orchestra::hidden(&mem));
                }
            }
            if let Some(o) = &orchestrator {
                head.push_str(&orchestra::hidden(o));
            }
            orchestra::Exec::Opencode(RunRequest {
                text: format!("{head}{text}"),
                session: self.session_id.clone(),
                model: self.effective_model(),
                agent: if self.agent.trim().is_empty() { None } else { Some(self.agent.clone()) },
                cwd: PathBuf::from(&self.cwd),
                thinking: self.show_thinking,
                files: paths,
                archived: false,
            })
        };
        let own = EngineSpec::of_conv(&self.engine, self.effective_model());
        let root = TaskInfo::new(format!("t{}", self.turn_no), None, own.label(), format!("tura {}: {first_line}", self.turn_no));
        self.save();
        self.run = Some(orchestra::spawn_turn(
            orchestra::Turn {
                exec,
                mode,
                planner: opts.planner.clone(),
                reviewer: opts.reviewer.clone(),
                rounds: opts.rounds,
                task,
                deleg,
                root,
            },
            tx,
        ));
    }

    /// Przerywa biezaca odpowiedz (zabija proces opencode / anuluje zadanie na stronie).
    pub(crate) fn stop(&mut self) {
        if !self.busy {
            return;
        }
        if let Some(h) = &self.run {
            h.stop();
        }
        self.stopped = true;
        self.status = "przerywam...".into();
    }

    /// Zamykana rozmowa: przerwij prace i oddaj karte na stronie.
    pub(crate) fn close(&mut self) {
        self.loop_state = None;
        self.queue.clear();
        self.stop();
        if let Some(c) = self.chan.take() {
            web::bridge().free(&c, true);
        }
    }

    /// /loop [interwal] <prompt> | /loop stop | /loop (status)
    pub(crate) fn handle_loop(&mut self, arg: &str, opts: &RunOpts) {
        let arg = arg.trim();
        if arg.is_empty() {
            self.status = match &self.loop_state {
                Some(l) => format!("loop #{}: {}", l.runs, l.interval.map_or("dynamiczny".to_string(), fmt_dur)),
                None => "uzycie: /loop [30s|5m|1h] <prompt>  ·  /loop stop".into(),
            };
            return;
        }
        if matches!(arg, "stop" | "off" | "cancel") {
            self.loop_state = None;
            self.status = "loop zatrzymany".into();
            return;
        }
        let word = arg.split_whitespace().next().unwrap_or("");
        if word.ends_with(['s','m','h']) && word[..word.len()-1].chars().all(|c|c.is_ascii_digit()) && word.len()>1
            && (parse_interval(word).is_none() || word==arg) {
            self.status = "Podaj poprawny odstęp i treść, np. /loop 5m sprawdź testy".into();
            return;
        }
        let (interval, prompt) = match arg.split_once(char::is_whitespace) {
            Some((t, rest)) if parse_interval(t).is_some() => (parse_interval(t), rest.trim().to_string()),
            _ => (None, arg.to_string()),
        };
        if prompt.is_empty() {
            self.status = "podaj prompt: /loop 5m <prompt>".into();
            return;
        }
        // pierwszy przebieg od razu, a gdy rozmowa pracuje - zaraz po niej (i po kolejce)
        self.loop_state = Some(LoopState {
            prompt,
            interval: interval.map(|d| d.max(Duration::from_secs(10))),
            next_at: Some(Instant::now()),
            runs: 0,
        });
        if self.busy {
            self.status = "loop ruszy po biezacej odpowiedzi".into();
        } else {
            self.pump(opts);
        }
    }

    /// Jeden przebieg petli: wysyla prompt z ukryta instrukcja znacznika [LOOP: ...].
    pub(crate) fn fire_loop(&mut self, opts: &RunOpts) {
        let Some(l) = self.loop_state.as_mut() else { return };
        l.runs += 1;
        l.next_at = None;
        let (n, prompt) = (l.runs, l.prompt.clone());
        let hint = match l.interval {
            None => format!(
                "\n\n[LOOP #{n}: to petla cykliczna. Gdy skonczysz ten przebieg, dodaj na samym koncu odpowiedzi osobna linie `[LOOP: 5m]` (wstaw czas wznowienia: 30s, 5m, 1h) albo `[LOOP: stop]`, jesli zadanie jest zakonczone.]"
            ),
            Some(d) => format!(
                "\n\n[LOOP #{n}: petla co {}, ustawiona przez uzytkownika. Wykonaj ten przebieg; nastepny ruszy sam, takze gdy ten jest juz zrobiony. Linie `[LOOP: stop]` na koncu odpowiedzi dodaj tylko wtedy, gdy polecenie podaje warunek konca i jest on spelniony.]",
                fmt_dur(d)
            ),
        };
        let draft_files = if n > 1 { std::mem::take(&mut self.attachments) } else { Vec::new() };
        self.send_text(format!("{prompt}{hint}"), format!("[loop #{n}] {prompt}"), opts);
        self.attachments.extend(draft_files);
    }

    /// Po zakonczeniu przebiegu: zaplanuj nastepny albo zakoncz petle.
    fn after_run_loop(&mut self) {
        if self.loop_state.is_none() {
            return;
        }
        // Petla przerywana jest tylko swiadomie: Stop/Esc, /loop stop, nowy czat albo [LOOP: stop].
        // Blad pojedynczego przebiegu jej nie konczy - ponawiamy po przerwie.
        if self.stopped {
            self.loop_state = None;
            self.status = "loop zatrzymany (Stop)".into();
            return;
        }
        // skonczyla sie zwykla wiadomosc (np. z kolejki), a petla czeka na swoj termin
        if self.loop_state.as_ref().map_or(false, |l| l.next_at.is_some()) {
            return;
        }
        let failed = self.err_banner.is_some();
        let text = self.cur_assistant().map(|m| m.content.clone()).unwrap_or_default();
        let (marker, cleaned) = if failed { (None, text.clone()) } else { parse_loop_marker(&text) };
        if cleaned != text {
            if let Some(m) = self.cur_assistant() {
                m.content = cleaned;
            }
        }
        let l = self.loop_state.as_mut().unwrap();
        if failed {
            let retry = l.interval.unwrap_or(Duration::from_secs(60));
            l.next_at = Some(Instant::now() + retry);
            self.status = format!("loop: blad przebiegu, ponawiam za {}", fmt_dur(retry));
            return;
        }
        let delay = match (marker, l.interval) {
            (Some(None), _) => {
                self.loop_state = None;
                self.status = "loop zakonczony przez agenta".into();
                return;
            }
            // tryb dynamiczny: czas od agenta, jak w Claude Code ograniczony do 60 s - 1 h
            (Some(Some(d)), None) => d.clamp(Duration::from_secs(60), Duration::from_secs(3600)),
            (None, None) => Duration::from_secs(1200),
            (_, Some(fixed)) => fixed,
        };
        l.next_at = Some(Instant::now() + delay);
    }

    /// /compact: prosi strone o podsumowanie (bez wykonywania komend); po odpowiedzi
    /// kolejna wiadomosc zaczyna nowy czat na stronie z tym podsumowaniem.
    pub(crate) fn start_compact(&mut self, opts: &RunOpts) {
        if !web::is_web(&self.engine) {
            self.status = "/compact dziala na silnikach web (opencode kompaktuje sam)".into();
            return;
        }
        if self.busy {
            self.status = "poczekaj na koniec odpowiedzi".into();
            return;
        }
        if self.messages.iter().all(|m| m.role != Role::User) {
            self.status = "nie ma czego kompaktowac".into();
            return;
        }
        self.view_from = self.messages.len();
        self.chat_filter = None;
        self.compacting = true;
        let draft_files = std::mem::take(&mut self.attachments);
        self.send_text(COMPACT_PROMPT.to_string(), "[compact] podsumuj rozmowe".to_string(), opts);
        self.attachments = draft_files;
    }

    /// Odbiera zdarzenia silnika; zwraca skutki dla aplikacji.
    pub(crate) fn drain(&mut self, opts: &RunOpts) -> Vec<Effect> {
        let mut failed = false;
        let mut fx = Vec::new();
        let mut done = false;
        let mut events: Vec<Engine> = Vec::new();
        if let Some(rx) = &self.rx {
            while let Ok(ev) = rx.try_recv() {
                events.push(ev);
            }
        }
        if !events.is_empty() { fx.push(Effect::Updated); }
        for ev in events {
            match ev {
                Engine::Session(id) => {
                    self.session_id = Some(id);
                }
                Engine::StepStart => {
                    if !self.stopped {
                        self.status = "mysli...".into();
                    }
                }
                Engine::DsTraffic(n) => {
                    self.ds_since_prime = n;
                }
                Engine::DsChatUrl(u) => {
                    self.ds_chat_url = Some(u);
                }
                Engine::Task(t) => {
                    match self.tasks.iter_mut().find(|x| x.id == t.id) {
                        Some(x) => *x = t,
                        None => self.tasks.push(t),
                    }
                    // dlugie rozmowy: drzewo trzyma ostatnie wezly
                    if self.tasks.len() > 400 {
                        self.tasks.drain(..self.tasks.len() - 400);
                    }
                }
                Engine::Status(s) => {
                    if !self.stopped {
                        self.status = s;
                    }
                }
                Engine::Tool { id, name, status, input, output } => {
                    if let Some(m) = self.cur_assistant() {
                        // aktualizuj po id wywolania; bez id - po nazwie ostatniego
                        let pos = if !id.is_empty() {
                            m.tools.iter().position(|t| t.id == id)
                        } else {
                            m.tools.iter().rposition(|t| t.name == name && t.id.is_empty())
                        };
                        match pos {
                            Some(p) => {
                                let t = &mut m.tools[p];
                                t.status = status.clone();
                                if !input.is_null() {
                                    t.input = input.clone();
                                }
                                if !output.is_empty() {
                                    t.output = output.clone();
                                }
                            }
                            None => m.tools.push(ToolChip { id: id.clone(), name: name.clone(), status: status.clone(), input: input.clone(), output: output.clone() }),
                        }
                    }
                    // AI sie zapetla: przerwij przebieg, po jego koncu zmien silnik
                    let p = &opts.fallback;
                    if name != "memory" && p.enabled && !p.chain.is_empty() && !self.stopped && self.fb_reason.is_none() {
                        let sig = match self.cur_assistant().and_then(|m| m.tools.iter().find(|t| t.id == id && !id.is_empty())) {
                            Some(t) => fallback::tool_sig(&t.input),
                            None => fallback::tool_sig(&input),
                        };
                        let out = self
                            .cur_assistant()
                            .and_then(|m| m.tools.iter().find(|t| t.id == id && !id.is_empty()).map(|t| t.output.clone()))
                            .unwrap_or(output);
                        if let Some(r) = self.watch.tool(&id, &name, &status, &sig, &out, p.fail_streak) {
                            self.status = format!("AI sie zapetla ({r}) - zmieniam silnik...");
                            self.fb_reason = Some(r);
                            if let Some(h) = &self.run {
                                h.cancel.store(true, std::sync::atomic::Ordering::SeqCst);
                            }
                        }
                    }
                    if !self.stopped && self.fb_reason.is_none() {
                        self.status = format!("narzedzie: {name}");
                    }
                }
                Engine::Reasoning(text) => {
                    if let Some(m) = self.cur_assistant() {
                        m.reasoning.push_str(&text);
                    }
                }
                Engine::Text { id, text } => {
                    if let Some(m) = self.cur_assistant() {
                        if !m.parts.contains_key(&id) {
                            m.part_order.push(id.clone());
                        }
                        m.parts.insert(id, text);
                        m.rebuild();
                    }
                }
                Engine::StepFinish { tokens_in, tokens_out, cost, context } => {
                    self.last_tokens = (tokens_in, tokens_out);
                    self.tokens_total.0 += tokens_in;
                    self.tokens_total.1 += tokens_out;
                    self.cost_total += cost;
                    if context > 0 {
                        self.ctx_used = context;
                    }
                }
                Engine::Stderr(line) => {
                    // pokaz tylko realne bledy
                    if line.to_lowercase().contains("error") && !self.stopped {
                        self.err_banner = Some(line);
                    }
                }
                Engine::Error(e) => {
                    if let Some(r) = engine::rejected_variant(&e) {
                        self.rejected = Some(r);
                    }
                    self.watch.error(&e);
                    self.err_banner = Some(e);
                    fx.push(Effect::Mood(theme::Mood::Sad));
                }
                Engine::Done(code) => {
                    done = true;
                    let stopped = self.stopped;
                    let secs = self.start.elapsed().as_secs_f32();
                    if stopped {
                        self.status = format!("przerwano po {secs:.1}s");
                        fx.push(Effect::Mood(theme::Mood::Idle));
                    } else if code == 0 && web::is_web(&self.engine) {
                        self.status = format!("gotowe · {secs:.1}s");
                    } else if code == 0 {
                        self.status =
                            format!("gotowe · {}+{} tok · {secs:.1}s", self.last_tokens.0, self.last_tokens.1);
                    } else {
                        self.status = format!("zakonczone kodem {code}");
                    }
                    // Jesli asystent nic nie powiedzial a byl blad
                    let fallback = if stopped {
                        "(przerwano)".to_string()
                    } else {
                        match &self.err_banner {
                            Some(e) => format!("Blad: {e}"),
                            None => "(brak odpowiedzi)".into(),
                        }
                    };
                    let mut empty = false;
                    if let Some(m) = self.cur_assistant() {
                        if m.content.trim().is_empty() && m.tools.is_empty() {
                            m.content = fallback;
                            empty = true;
                        }
                    }
                    if !stopped {
                        let ok = code == 0 && !empty && self.err_banner.is_none();
                        failed = !ok;
                        fx.push(Effect::Mood(if ok { theme::Mood::Happy } else { theme::Mood::Sad }));
                    }
                }
            }
        }
        if done {
            self.busy = false;
            self.rx = None;
            self.run = None;
            if !self.retry_without_variant(&mut fx) {
                self.maybe_fallback(failed, &opts.fallback, &mut fx);
            }
            fx.push(Effect::Finished);
            if self.compacting {
                self.compacting = false;
                let summary = self
                    .messages
                    .last()
                    .filter(|m| m.role == Role::Assistant)
                    .map(|m| m.content.trim().to_string())
                    .unwrap_or_default();
                if self.stopped || self.err_banner.is_some() || summary.is_empty() {
                    self.status = "/compact nie powiodl sie - rozmowa bez zmian".into();
                    self.view_from = 0;
                } else {
                    self.carry = Some(truncate(&summary, 8000));
                    self.ds_started = false;
                    self.ds_primed = None;
                    self.ds_since_prime = 0;
                    self.ds_chat_url = None;
                    self.ds_goto = false;
                    self.status = "skompaktowano - nastepna wiadomosc otworzy nowy czat z podsumowaniem".into();
                }
            }
            // Stop wstrzymuje kolejke (chyba ze przerwalo ja "wyslij teraz")
            if self.stopped {
                if self.resume_after_stop {
                    self.resume_after_stop = false;
                } else if !self.queue.is_empty() {
                    self.queue_paused = true;
                }
            }
            if !web::is_web(&self.engine) {
                fx.push(Effect::RefreshSessions); // odswiez liste sesji w sidebarze
            }
            self.after_run_loop();
            if self.save() {
                fx.push(Effect::ChatsChanged);
            }
        }
        fx
    }

    /// opencode odrzucil wariant (`model#wariant`): zapomnij go i wyslij te sama wiadomosc
    /// jeszcze raz bez wariantu (trafia na poczatek kolejki).
    fn retry_without_variant(&mut self, fx: &mut Vec<Effect>) -> bool {
        let Some((model, variant)) = self.rejected.take() else { return false };
        fx.push(Effect::VariantRejected(model, variant.clone()));
        if self.stopped || self.effort != variant {
            return false;
        }
        self.effort.clear();
        let Some(q) = self.last_prompt.take() else { return false };
        // nieudana proba (pytanie + komunikat bledu) znika z rozmowy
        if self.messages.len() >= 2 && self.messages[self.messages.len() - 2].role == Role::User {
            self.messages.truncate(self.messages.len() - 2);
        }
        if self.fresh_session {
            self.session_id = None;
        }
        self.err_banner = None;
        self.queue.push_front(q);
        self.queue_paused = false;
        self.status = format!("wariant \"{variant}\" niedostepny - ponawiam bez niego");
        fx.push(Effect::Mood(theme::Mood::Working));
        true
    }

    /// Po nieudanym przebiegu: ponowienie na tym samym silniku (blad przejsciowy) albo przejscie
    /// na nastepny silnik z lancucha zapasowego (blad bez szans, wyczerpane ponowienia, zapetlenie).
    fn maybe_fallback(&mut self, failed: bool, p: &fallback::Policy, fx: &mut Vec<Effect>) {
        let looped = self.fb_reason.take();
        if !p.enabled || self.compacting || (self.stopped && looped.is_none()) || (!failed && looped.is_none()) {
            return;
        }
        let Some(q) = self.last_prompt.clone() else { return };
        let err = self.err_banner.clone().unwrap_or_else(|| "pusta odpowiedz".into());
        // blad przejsciowy: ponow na tym samym silniku (nieudana proba znika z rozmowy)
        if looped.is_none() && !fallback::hopeless(&err) && self.fb_retries < p.retries {
            self.fb_retries += 1;
            if self.messages.len() >= 2 && self.messages[self.messages.len() - 2].role == Role::User {
                self.messages.truncate(self.messages.len() - 2);
            }
            if self.fresh_session {
                self.session_id = None;
            }
            self.err_banner = None;
            self.fb_resend = true;
            self.queue.push_front(q);
            self.queue_paused = false;
            self.status = format!("blad silnika - ponawiam ({}/{}): {}", self.fb_retries, p.retries, truncate(&err, 80));
            fx.push(Effect::Mood(theme::Mood::Working));
            return;
        }
        let cur = EngineSpec::of_conv(&self.engine, self.effective_model());
        if !self.fb_tried.iter().any(|t| fallback::same(t, &cur)) {
            self.fb_tried.push(cur.clone());
        }
        let Some(next) = fallback::next(&p.chain, &cur, &self.fb_tried) else {
            if !p.chain.is_empty() {
                self.status = "lancuch zapasowy wyczerpany - zmien silnik recznie".into();
            }
            return;
        };
        let why = looped.clone().unwrap_or_else(|| format!("blad silnika: {}", truncate(&err, 160)));
        let note = fallback::handoff(&cur.label(), &why, &self.watch.errors);
        // chip w nieudanej odpowiedzi i wezel w drzewie zadan
        let fb_id = format!("t{}-fb", self.turn_no);
        if let Some(m) = self.cur_assistant() {
            m.tools.push(ToolChip {
                id: fb_id.clone(),
                name: "fallback".into(),
                status: "completed".into(),
                input: serde_json::json!({"engine": next.label(), "reason": why}),
                output: note.clone(),
            });
        }
        if self.turn_no > 0 {
            let mut node = TaskInfo::new(fb_id, Some(format!("t{}", self.turn_no)), next.label(), format!("zmieniono na {}: {why}", next.label()));
            node = node.finish("completed");
            self.tasks.push(node);
        }
        // silnik innego rodzaju nie zna historii: dostaje jej skrot (jak po /compact)
        let cross = self.switch_to(&next);
        if cross {
            let msgs: Vec<(bool, String)> = self
                .messages
                .iter()
                .map(|m| (m.role == Role::User, m.content.clone()))
                .collect();
            let t = fallback::transcript(&msgs, 6000);
            self.carry = Some(match self.carry.take() {
                Some(c) => format!("{c}\n\n{t}"),
                None => t,
            });
        }
        // zapetlenie: nowy silnik dostaje przekazanie; blad silnika: ta sama wiadomosc jeszcze raz
        let text = if looped.is_some() { format!("{note}\n\nZADANIE OD UZYTKOWNIKA:\n{}", q.text) } else { q.text };
        self.err_banner = None;
        self.fb_resend = true;
        self.fb_retries = 0;
        self.queue.push_front(Queued { text, display: format!("[{}] {}", next.label(), q.display), attachments: q.attachments });
        self.queue_paused = false;
        self.status = format!("zmieniono na {} ({why})", next.label());
        fx.push(Effect::Mood(theme::Mood::Working));
    }

    /// Przelacza rozmowe na `spec`. Zwraca true, gdy nowy silnik nie zna historii (inny rodzaj
    /// albo inna strona) - opencode -> opencode zostaje w tej samej sesji z nowym modelem.
    fn switch_to(&mut self, spec: &EngineSpec) -> bool {
        let was_web = web::is_web(&self.engine);
        let cross = match spec {
            EngineSpec::Opencode(m) => {
                if was_web {
                    self.engine = "opencode".into();
                    self.session_id = None;
                }
                let (model, variant) = match m {
                    Some(m) => match m.split_once('#') {
                        Some((a, b)) => (a.to_string(), b.to_string()),
                        None => (m.clone(), String::new()),
                    },
                    None => (String::new(), String::new()),
                };
                self.model = model;
                self.effort = variant;
                was_web
            }
            EngineSpec::Web(site) => {
                let cross = self.engine != *site;
                self.engine = site.clone();
                self.session_id = None;
                cross
            }
        };
        if cross {
            if let Some(c) = self.chan.take() {
                web::bridge().free(&c, true);
            }
            self.ds_started = false;
            self.ds_primed = None;
            self.ds_since_prime = 0;
            self.ds_chat_url = None;
            self.ds_goto = false;
        }
        cross
    }

    /// Suma tokenow i kosztu rozmowy oraz zajetosc kontekstu (do paska statusu).
    pub(crate) fn usage_line(&self, context_limit: u64) -> Option<String> {
        let (i, o) = self.tokens_total;
        if i + o == 0 {
            return None;
        }
        let mut s = format!("{} tok", fmt_tokens(i + o));
        if self.cost_total > 0.0 {
            s.push_str(&format!(" · ${:.4}", self.cost_total));
        }
        if self.ctx_used > 0 && context_limit > 0 {
            let pct = (self.ctx_used as f64 / context_limit as f64 * 100.0).round() as u64;
            s.push_str(&format!(" · kontekst {pct}% z {}", fmt_tokens(context_limit)));
        }
        Some(s)
    }

    /// Zapisuje rozmowe na dysk (id tworzone przy pierwszej wiadomosci). Zwraca true po zapisie.
    pub(crate) fn save(&mut self) -> bool {
        // testy rozmow nie pisza na dysk (zmienna OCTOCODE_CHATS_DIR jest wspolna dla calego procesu)
        #[cfg(test)]
        return false;
        #[allow(unreachable_code)]
        let Some(first) = self.messages.iter().find(|m| m.role == Role::User) else { return false };
        if self.chat_id.is_none() {
            self.chat_id = Some(chats::new_id());
            self.created = chats::now_secs();
        }
        let title = truncate(first.content.lines().next().unwrap_or("").trim(), 60);
        let messages: Vec<chats::SavedMsg> = self
            .messages
            .iter()
            // pusta odpowiedz (jeszcze sie pisze) nie ma sensu na dysku
            .filter(|m| !(m.role == Role::Assistant && m.content.trim().is_empty() && m.tools.is_empty()))
            .map(|m| chats::SavedMsg {
                user: m.role == Role::User,
                content: m.content.clone(),
                reasoning: m.reasoning.clone(),
                tools: m
                    .tools
                    .iter()
                    .map(|t| chats::SavedTool {
                        id: t.id.clone(),
                        name: t.name.clone(),
                        status: t.status.clone(),
                        input: t.input.clone(),
                        output: t.output.clone(),
                    })
                    .collect(),
            })
            .collect();
        let chat = chats::SavedChat {
            id: self.chat_id.clone().unwrap_or_default(),
            title,
            created: self.created,
            updated: chats::now_secs(),
            cwd: self.cwd.clone(),
            agent: self.agent.clone(),
            engine: self.engine.clone(),
            model: self.model.clone(),
            effort: self.effort.clone(),
            session: self.session_id.clone(),
            chat_url: self.ds_chat_url.clone(),
            messages,
            mode: self.mode,
            tasks: self.tasks.clone(),
        };
        match chats::save(&chat) {
            Ok(()) => true,
            Err(e) => {
                self.err_banner = Some(format!("nie udalo sie zapisac rozmowy: {e}"));
                false
            }
        }
    }

    /// Wczytuje zapisana rozmowe. Silniki web: kolejna wiadomosc wroci na jej czat na stronie.
    pub(crate) fn load_saved(&mut self, c: chats::SavedChat) {
        self.attachments.clear();
        self.messages = c
            .messages
            .into_iter()
            .map(|m| {
                let mut msg = if m.user {
                    Message::user(m.content)
                } else {
                    let mut a = Message::empty_assistant();
                    a.content = m.content;
                    a.reasoning = m.reasoning;
                    a
                };
                for t in m.tools {
                    msg.tools.push(ToolChip { id: t.id, name: t.name, status: t.status, input: t.input, output: t.output });
                }
                msg
            })
            .collect();
        self.engine = if c.engine == "opencode" || web::is_web(&c.engine) { c.engine } else { "deepseek".into() };
        if AGENTS.contains(&c.agent.as_str()) {
            self.agent = c.agent;
        }
        if !c.model.is_empty() {
            self.model = c.model;
            self.effort = c.effort;
        }
        if !c.cwd.is_empty() {
            self.cwd = c.cwd;
        }
        self.session_id = c.session;
        self.loading_history = false;
        self.err_banner = None;
        self.loop_state = None;
        self.reset_view();
        self.mission = mission::Live::load(chats::mission_file(&c.id));
        self.chat_id = Some(c.id);
        self.created = c.created;
        self.mode = c.mode;
        // wezly przerwane zamknieciem aplikacji nie "pracuja" juz
        self.tasks = c
            .tasks
            .into_iter()
            .map(|t| if matches!(t.status.as_str(), "running" | "pending") { t.finish("cancelled") } else { t })
            .collect();
        self.turn_no = self.tasks.iter().filter(|t| t.parent.is_none()).count();
        self.ds_goto = c.chat_url.is_some();
        // bez adresu czatu zaczynamy nowy czat na stronie (poprzednia tresc jest tylko w OctoCode)
        self.ds_started = c.chat_url.is_some();
        self.ds_chat_url = c.chat_url;
        // strona mogla obciac poczatek rozmowy - przy nastepnej wiadomosci przypomnij prompt agenta
        self.ds_primed = Some(self.agent.clone());
        self.mem_primed = false;
        self.mem_seen = Default::default();
        self.ds_since_prime = web::REPRIME_CHARS + 1;
        self.status = "rozmowa wczytana".into();
    }

    /// Historia sesji opencode (z `opencode session export`).
    pub(crate) fn load_history(&mut self, msgs: Vec<engine::HistMsg>) {
        self.loading_history = false;
        self.messages = msgs
            .into_iter()
            .map(|h| {
                let mut m = if h.is_user {
                    Message::user(h.text)
                } else {
                    let mut a = Message::empty_assistant();
                    a.content = h.text;
                    a.reasoning = h.reasoning;
                    a
                };
                for t in h.tools {
                    m.tools.push(ToolChip { id: t.id, name: t.name, status: t.status, input: t.input, output: t.output });
                }
                m
            })
            .collect();
        self.status = "historia wczytana".into();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn opts() -> RunOpts {
        RunOpts { approve: false, max_agents: 3, ..Default::default() }
    }

    /// Konczy biezaca odpowiedz atrapy silnika zdarzeniem Done.
    fn finish(c: &mut Conv) {
        let (tx, rx) = channel();
        c.rx = Some(rx);
        tx.send(Engine::Text { id: "t".into(), text: "ok".into() }).unwrap();
        tx.send(Engine::Done(0)).unwrap();
        c.drain(&opts());
    }

    fn users(c: &Conv) -> Vec<String> {
        c.messages.iter().filter(|m| m.role == Role::User).map(|m| m.content.clone()).collect()
    }

    #[test]
    fn queue_sends_in_order_after_each_reply() {
        let mut c = Conv::new(1, "/tmp", "test", "", "", "build");
        c.submit("a".into(), "a".into(), &opts());
        assert!(c.busy && c.queue.is_empty());
        c.submit("b".into(), "b".into(), &opts());
        c.submit("c".into(), "c".into(), &opts());
        assert_eq!(c.queue.len(), 2);
        assert_eq!(users(&c), vec!["a"]);
        finish(&mut c);
        c.pump(&opts());
        assert!(c.busy);
        assert_eq!(users(&c), vec!["a", "b"]);
        finish(&mut c);
        c.pump(&opts());
        assert_eq!(users(&c), vec!["a", "b", "c"]);
        finish(&mut c);
        c.pump(&opts());
        assert!(!c.busy && c.queue.is_empty());
    }

    #[test]
    fn stop_pauses_queue_until_resumed() {
        let mut c = Conv::new(1, "/tmp", "test", "", "", "build");
        c.submit("a".into(), "a".into(), &opts());
        c.submit("b".into(), "b".into(), &opts());
        c.stop();
        finish(&mut c);
        assert!(c.queue_paused);
        c.pump(&opts());
        assert!(!c.busy, "wstrzymana kolejka nie wysyla");
        c.queue_paused = false;
        c.pump(&opts());
        assert_eq!(users(&c), vec!["a", "b"]);
    }

    #[test]
    fn send_now_interrupts_and_jumps_the_queue() {
        let mut c = Conv::new(1, "/tmp", "test", "", "", "build");
        c.submit("a".into(), "a".into(), &opts());
        c.submit("b".into(), "b".into(), &opts());
        c.submit("pilne".into(), "pilne".into(), &opts());
        c.send_now(1, &opts());
        assert!(c.stopped);
        finish(&mut c);
        assert!(!c.queue_paused, "wyslij teraz nie wstrzymuje kolejki");
        c.pump(&opts());
        assert_eq!(users(&c), vec!["a", "pilne"]);
        assert_eq!(c.queue.front().map(|q| q.text.as_str()), Some("b"));
    }

    #[test]
    fn queued_message_keeps_its_attachments_and_loop_waits_for_queue() {
        let mut c = Conv::new(1, "/tmp", "test", "", "", "build");
        c.submit("a".into(), "a".into(), &opts());
        c.attachments.push(Attachment { name: "x.txt".into(), size: 3, kind: AttKind::Text("abc".into()) });
        c.submit("b".into(), "b".into(), &opts());
        assert!(c.attachments.is_empty() && c.queue[0].attachments.len() == 1);
        // /loop w trakcie pracy rusza dopiero po kolejce
        c.handle_loop("5m sprawdz", &opts());
        finish(&mut c);
        c.pump(&opts());
        assert_eq!(users(&c).last().unwrap(), "b\n[zalacznik: x.txt]");
        finish(&mut c);
        c.pump(&opts());
        assert!(users(&c).last().unwrap().starts_with("[loop #1] sprawdz"));
    }

    #[test]
    fn queued_turn_preserves_files_of_next_draft() {
        let mut c = Conv::new(1, "/tmp", "test", "", "", "build");
        c.submit("a".into(), "a".into(), &opts());
        c.submit("b".into(), "b".into(), &opts());
        c.attachments.push(Attachment { name: "next.txt".into(), size: 3, kind: AttKind::Text("abc".into()) });
        finish(&mut c);
        c.pump(&opts());
        assert_eq!(c.attachments[0].name,"next.txt");
        assert_eq!(users(&c).last().unwrap(),"b");
    }

    #[test]
    fn rejected_variant_is_dropped_and_message_resent() {
        let mut c = Conv::new(1, "/tmp", "test", "opencode/m", "high", "build");
        c.submit("pytanie".into(), "pytanie".into(), &opts());
        let (tx, rx) = channel();
        c.rx = Some(rx);
        tx.send(Engine::Error("Variant unavailable for opencode/m: high".into())).unwrap();
        tx.send(Engine::Done(1)).unwrap();
        let fx = c.drain(&opts());
        assert!(fx.iter().any(|e| matches!(e, Effect::VariantRejected(m, v) if m == "opencode/m" && v == "high")));
        assert!(c.effort.is_empty(), "wariant zapomniany");
        assert!(c.messages.is_empty(), "nieudana proba znika z rozmowy");
        assert!(c.err_banner.is_none());
        c.pump(&opts());
        assert!(c.busy);
        assert_eq!(users(&c), vec!["pytanie"], "ta sama wiadomosc poszla jeszcze raz");
    }

    #[test]
    fn usage_sums_steps_and_shows_context() {
        let mut c = Conv::new(1, "/tmp", "test", "", "", "build");
        assert_eq!(c.usage_line(200_000), None);
        c.submit("a".into(), "a".into(), &opts());
        let (tx, rx) = channel();
        c.rx = Some(rx);
        tx.send(Engine::StepFinish { tokens_in: 18000, tokens_out: 100, cost: 0.0, context: 18100 }).unwrap();
        tx.send(Engine::StepFinish { tokens_in: 20000, tokens_out: 900, cost: 0.0, context: 20900 }).unwrap();
        tx.send(Engine::Done(0)).unwrap();
        c.drain(&opts());
        assert_eq!(c.usage_line(200_000).unwrap(), "39k tok · kontekst 10% z 200k");
        c.cost_total = 0.0123;
        assert_eq!(c.usage_line(0).unwrap(), "39k tok · $0.0123");
    }

    fn fb_opts(chain: Vec<EngineSpec>, retries: usize) -> RunOpts {
        RunOpts {
            fallback: fallback::Policy { enabled: true, chain, retries, fail_streak: 2 },
            ..opts()
        }
    }

    /// Wysyla "pytanie" i konczy przebieg bledem.
    fn fail_with(c: &mut Conv, o: &RunOpts, err: &str) -> Vec<Effect> {
        if !c.busy {
            c.pump(o);
        }
        let (tx, rx) = channel();
        c.rx = Some(rx);
        tx.send(Engine::Error(err.into())).unwrap();
        tx.send(Engine::Done(1)).unwrap();
        c.drain(o)
    }

    #[test]
    fn hopeless_error_switches_to_next_model_in_same_session() {
        let o = fb_opts(vec![EngineSpec::Opencode(Some("opencode/b".into())), EngineSpec::Web("qwen".into())], 2);
        let mut c = Conv::new(1, "/tmp", "test", "opencode/a", "high", "build");
        c.submit("pytanie".into(), "pytanie".into(), &o);
        c.session_id = Some("ses_1".into());
        fail_with(&mut c, &o, "Free usage limit reached. Connect a provider");
        // limit: bez ponawiania, od razu nastepny model; sesja zostaje (opencode -> opencode)
        assert_eq!((c.model.as_str(), c.effort.as_str(), c.session_id.as_deref()), ("opencode/b", "", Some("ses_1")));
        let chip = c.messages.last().unwrap().tools.iter().find(|t| t.name == "fallback").expect("chip zmiany");
        assert_eq!(chip.input["engine"], "opencode/b");
        assert!(c.tasks.iter().any(|t| t.id == "t1-fb" && t.parent.as_deref() == Some("t1")), "{:?}", c.tasks);
        c.pump(&o);
        assert_eq!(users(&c), vec!["pytanie", "[opencode/b] pytanie"]);
        assert!(c.carry.is_none(), "ta sama sesja - bez skrotu rozmowy");
        // nastepny tez pada: strona web dostaje skrot rozmowy
        fail_with(&mut c, &o, "429 Too Many Requests");
        assert_eq!(c.engine, "qwen");
        assert!(c.carry.as_deref().unwrap_or("").contains("Uzytkownik: pytanie"), "{:?}", c.carry);
    }

    #[test]
    fn exhausted_chain_stops_switching() {
        let o = fb_opts(vec![EngineSpec::Opencode(Some("opencode/b".into()))], 0);
        let mut c = Conv::new(1, "/tmp", "test", "opencode/a", "", "build");
        c.submit("pytanie".into(), "pytanie".into(), &o);
        fail_with(&mut c, &o, "Free usage limit reached");
        assert_eq!(c.model, "opencode/b");
        fail_with(&mut c, &o, "Free usage limit reached");
        // a juz probowany w tej turze - nie wracamy do niego w kolko
        assert!(c.status.contains("wyczerpany"), "{}", c.status);
        assert!(c.queue.is_empty());
        // nowa wiadomosc od uzytkownika zaczyna liczenie od nowa
        c.submit("nowe".into(), "nowe".into(), &o);
        assert!(c.fb_tried.is_empty());
    }

    #[test]
    fn transient_error_is_retried_before_switching() {
        let o = fb_opts(vec![EngineSpec::Opencode(Some("opencode/b".into()))], 1);
        let mut c = Conv::new(1, "/tmp", "test", "opencode/a", "", "build");
        c.submit("pytanie".into(), "pytanie".into(), &o);
        fail_with(&mut c, &o, "socket hang up");
        assert_eq!(c.model, "opencode/a", "najpierw ponowienie na tym samym modelu");
        assert!(c.messages.is_empty(), "nieudana proba znika");
        assert_eq!(c.queue.front().map(|q| q.display.as_str()), Some("pytanie"));
        fail_with(&mut c, &o, "socket hang up");
        assert_eq!(c.model, "opencode/b", "ponowienia wyczerpane - nastepny model");
        assert_eq!(c.queue.front().map(|q| q.display.as_str()), Some("[opencode/b] pytanie"));
    }

    #[test]
    fn looping_agent_is_stopped_and_handed_over() {
        let o = fb_opts(vec![EngineSpec::Opencode(Some("opencode/b".into()))], 2);
        let mut c = Conv::new(1, "/tmp", "test", "opencode/a", "", "build");
        c.submit("napraw build".into(), "napraw build".into(), &o);
        c.run = Some(RunHandle::default());
        let h = c.run.clone().unwrap();
        let (tx, rx) = channel();
        c.rx = Some(rx);
        for (i, cmd) in ["cargo build", "cargo build --release"].iter().enumerate() {
            let input = serde_json::json!({"command": cmd});
            tx.send(Engine::Tool { id: format!("c{i}"), name: "bash".into(), status: "error".into(), input, output: "error[E0425]".into() }).unwrap();
        }
        c.drain(&o);
        assert!(h.cancel.load(std::sync::atomic::Ordering::SeqCst), "przebieg przerwany");
        assert!(c.fb_reason.is_some() && c.status.contains("zapetla"), "{}", c.status);
        tx.send(Engine::Done(130)).unwrap();
        c.drain(&o);
        assert_eq!(c.model, "opencode/b");
        let q = c.queue.front().expect("przekazanie w kolejce");
        assert!(q.text.starts_with("[PRZEKAZANIE OD OCTOCODE] Poprzedni silnik (opencode/a)"), "{}", q.text);
        assert!(q.text.contains("bash `cargo build`: error[E0425]") && q.text.ends_with("ZADANIE OD UZYTKOWNIKA:\nnapraw build"), "{}", q.text);
    }

    #[test]
    fn disabled_or_stopped_does_not_switch() {
        let mut o = fb_opts(vec![EngineSpec::Opencode(Some("opencode/b".into()))], 0);
        o.fallback.enabled = false;
        let mut c = Conv::new(1, "/tmp", "test", "opencode/a", "", "build");
        c.submit("pytanie".into(), "pytanie".into(), &o);
        fail_with(&mut c, &o, "Free usage limit reached");
        assert_eq!((c.model.as_str(), c.queue.len()), ("opencode/a", 0));
        o.fallback.enabled = true;
        c.submit("drugie".into(), "drugie".into(), &o);
        c.stopped = true;
        fail_with(&mut c, &o, "Free usage limit reached");
        assert_eq!((c.model.as_str(), c.queue.len()), ("opencode/a", 0), "Stop uzytkownika to nie blad");
    }
}
