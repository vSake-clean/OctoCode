//! Rozmowa: wiadomosci, zalaczniki, petla /loop.

use crate::*;

#[derive(Clone, PartialEq)]
pub(crate) enum Role {
    User,
    Assistant,
}

#[derive(Clone)]
pub(crate) struct ToolChip {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) status: String,
    pub(crate) input: serde_json::Value,
    pub(crate) output: String,
}

/// Zalacznik do nastepnej wiadomosci: tekst wchodzi do promptu, reszta (obrazy, PDF...) jest
/// wgrywana do czatu DeepSeek przez rozszerzenie.
#[derive(Clone)]
pub(crate) struct Attachment {
    pub(crate) name: String,
    pub(crate) size: usize,
    pub(crate) kind: AttKind,
}

#[derive(Clone)]
pub(crate) enum AttKind {
    Text(String),
    Upload { mime: String, b64: String },
}

pub(crate) const MAX_TEXT_ATT: usize = 200_000;
pub(crate) const MAX_UPLOAD_ATT: usize = 8_000_000;


/// Wczytuje plik jako zalacznik: tekst (UTF-8, do 200 KB) trafia do promptu, reszta do wgrania.
pub(crate) fn load_attachment(path: &std::path::Path) -> Result<Attachment, String> {
    let name = path.file_name().map_or("plik".to_string(), |n| n.to_string_lossy().to_string());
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
        kind: AttKind::Upload { mime: mime_for(&name).to_string(), b64: base64(&bytes) },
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
pub(crate) struct RunOpts {
    pub(crate) approve: bool,
    pub(crate) max_agents: usize,
}

/// Skutki zdarzen rozmowy, ktore obsluguje aplikacja (maskotka, panel boczny).
pub(crate) enum Effect {
    Mood(theme::Mood),
    RefreshSessions,
    ChatsChanged,
    /// odpowiedz sie skonczyla (do oznaczenia rozmowy w tle jako nowej)
    Finished,
}

/// Jedna rozmowa: wiadomosci, silnik, praca w tle, kolejka. Kilka moze dzialac naraz.
pub(crate) struct Conv {
    /// lokalny identyfikator (do historii z opencode i listy otwartych rozmow)
    pub(crate) uid: u64,
    pub(crate) cwd: String,
    /// silnik odpowiedzi: "opencode" albo "deepseek"
    pub(crate) engine: String,
    pub(crate) model: String,
    pub(crate) effort: String,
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
    /// czy w obecnej rozmowie DeepSeek poszla juz pierwsza wiadomosc
    pub(crate) ds_started: bool,
    /// agent, ktorego prompt DeepSeek ma juz w biezacym czacie
    pub(crate) ds_primed: Option<String>,
    /// ruch w czacie DeepSeek od ostatniego pelnego promptu agenta (znaki)
    pub(crate) ds_since_prime: usize,
    /// adres czatu na stronie i czy przy najblizszej wiadomosci na niego wrocic
    pub(crate) ds_chat_url: Option<String>,
    pub(crate) ds_goto: bool,
    /// kanal karty DeepSeek tej rozmowy (przydzielany przy pierwszej wiadomosci)
    pub(crate) chan: Option<String>,
    pub(crate) loop_state: Option<LoopState>,
    /// zalaczniki czekajace na wyslanie z nastepna wiadomoscia
    pub(crate) attachments: Vec<Attachment>,
    /// widok: pierwsza widoczna wiadomosc (/clear) i filtr tekstu (/search)
    pub(crate) view_from: usize,
    pub(crate) chat_filter: Option<String>,
    /// trwa /compact: po odpowiedzi podsumowanie przechodzi do nowego czatu
    pub(crate) compacting: bool,
    /// podsumowanie do dolaczenia do pierwszej wiadomosci w nowym czacie DeepSeek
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
            model: model.to_string(),
            effort: effort.to_string(),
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
            ds_since_prime: 0,
            ds_chat_url: None,
            ds_goto: false,
            chan: None,
            loop_state: None,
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
        self.messages.clear();
        self.session_id = None;
        self.chat_id = None;
        self.created = 0;
        self.ds_started = false;
        self.ds_primed = None;
        self.ds_since_prime = 0;
        self.ds_chat_url = None;
        self.ds_goto = false;
        self.loop_state = None;
        self.reset_view();
        self.queue.clear();
        self.queue_paused = false;
        self.status = "nowy czat".into();
        self.last_tokens = (0, 0);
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
                self.attachments = q.attachments;
                self.send_text(q.text, q.display, opts);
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
        // zalaczniki: tekst do promptu, obrazy/PDF do wgrania w czat DeepSeek
        let (mut text, mut display) = (text, display);
        let mut files: Vec<serde_json::Value> = Vec::new();
        for a in std::mem::take(&mut self.attachments) {
            display.push_str(&format!("\n[zalacznik: {}]", a.name));
            match a.kind {
                AttKind::Text(c) => {
                    let f = if c.contains("```") { "````" } else { "```" };
                    text.push_str(&format!("\n\n[PLIK: {}]\n{f}\n{c}\n{f}", a.name));
                }
                AttKind::Upload { mime, b64 } => {
                    if self.engine == "deepseek" {
                        text.push_str(&format!("\n\n[ZALACZNIK: {} - wgrany do czatu]", a.name));
                        files.push(serde_json::json!({"name": a.name, "mime": mime, "b64": b64}));
                    } else {
                        self.status = format!("{}: obrazy i PDF tylko na silniku DeepSeek", a.name);
                    }
                }
            }
        }
        self.err_banner = None;
        self.messages.push(Message::user(display));
        self.messages.push(Message::empty_assistant());
        self.busy = true;
        self.stopped = false;
        self.status = "osmiorniczka pracuje...".into();
        self.start = Instant::now();

        let (tx, rx) = channel();
        self.rx = Some(rx);
        #[cfg(test)]
        if self.engine == "test" {
            drop(tx);
            return; // testy kolejki: bez prawdziwego silnika (zdarzenia wstrzykuje test)
        }
        if self.engine == "deepseek" {
            // kazda rozmowa DeepSeek ma wlasna karte (kanal), wiec kilka moze pracowac naraz
            let chan = self.chan.get_or_insert_with(|| deepseek::bridge().acquire("c")).clone();
            // Prompt agenta (w tym nyx) idzie tylko do czatu DeepSeek - w UI widac sam tekst uzytkownika.
            // Pelny prompt agenta: nowy czat, zmiana agenta albo przypomnienie, gdy rozmowa urosla
            // (DeepSeek obcina poczatek dlugiego czatu i model zapomina instrukcje).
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
            let agent_changed = self.ds_primed.as_deref() != Some(self.agent.as_str());
            let reprime = !agent_changed && self.ds_since_prime > deepseek::REPRIME_CHARS;
            let req = deepseek::DsRequest {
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
                ..Default::default()
            };
            self.ds_goto = false;
            self.ds_started = true;
            self.ds_primed = Some(self.agent.clone());
            self.save();
            self.run = Some(deepseek::spawn_run(req, tx));
            return;
        }
        let req = RunRequest {
            text,
            session: self.session_id.clone(),
            model: self.effective_model(),
            agent: if self.agent.trim().is_empty() { None } else { Some(self.agent.clone()) },
            cwd: PathBuf::from(&self.cwd),
        };
        self.save();
        self.run = Some(spawn_run(req, tx));
    }

    /// Przerywa biezaca odpowiedz (zabija proces opencode / anuluje zadanie DeepSeek).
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

    /// Zamykana rozmowa: przerwij prace i oddaj karte DeepSeek.
    pub(crate) fn close(&mut self) {
        self.loop_state = None;
        self.queue.clear();
        self.stop();
        if let Some(c) = self.chan.take() {
            deepseek::bridge().free(&c, true);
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
                "\n\n[LOOP #{n}: petla co {}. Jesli zadanie jest zakonczone i dalsze przebiegi nie maja sensu, dodaj na koncu odpowiedzi linie `[LOOP: stop]`.]",
                fmt_dur(d)
            ),
        };
        self.send_text(format!("{prompt}{hint}"), format!("[loop #{n}] {prompt}"), opts);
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

    /// /compact: prosi DeepSeeka o podsumowanie (bez wykonywania komend); po odpowiedzi
    /// kolejna wiadomosc zaczyna nowy czat DeepSeek z tym podsumowaniem.
    pub(crate) fn start_compact(&mut self, opts: &RunOpts) {
        if self.engine != "deepseek" {
            self.status = "/compact dziala na silniku DeepSeek (opencode kompaktuje sam)".into();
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
        self.send_text(COMPACT_PROMPT.to_string(), "[compact] podsumuj rozmowe".to_string(), opts);
    }

    /// Odbiera zdarzenia silnika; zwraca skutki dla aplikacji.
    pub(crate) fn drain(&mut self) -> Vec<Effect> {
        let mut fx = Vec::new();
        let mut done = false;
        let mut events: Vec<Engine> = Vec::new();
        if let Some(rx) = &self.rx {
            while let Ok(ev) = rx.try_recv() {
                events.push(ev);
            }
        }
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
                                t.status = status;
                                if !input.is_null() {
                                    t.input = input;
                                }
                                if !output.is_empty() {
                                    t.output = output;
                                }
                            }
                            None => m.tools.push(ToolChip { id, name: name.clone(), status, input, output }),
                        }
                    }
                    if !self.stopped {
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
                Engine::StepFinish { tokens_in, tokens_out, .. } => {
                    self.last_tokens = (tokens_in, tokens_out);
                }
                Engine::Stderr(line) => {
                    // pokaz tylko realne bledy
                    if line.to_lowercase().contains("error") && !self.stopped {
                        self.err_banner = Some(line);
                    }
                }
                Engine::Error(e) => {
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
                    } else if code == 0 && self.engine == "deepseek" {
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
                        fx.push(Effect::Mood(if ok { theme::Mood::Happy } else { theme::Mood::Sad }));
                    }
                }
            }
        }
        if done {
            self.busy = false;
            self.rx = None;
            self.run = None;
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
            if self.engine != "deepseek" {
                fx.push(Effect::RefreshSessions); // odswiez liste sesji w sidebarze
            }
            self.after_run_loop();
            if self.save() {
                fx.push(Effect::ChatsChanged);
            }
        }
        fx
    }

    /// Zapisuje rozmowe na dysk (id tworzone przy pierwszej wiadomosci). Zwraca true po zapisie.
    pub(crate) fn save(&mut self) -> bool {
        #[cfg(test)]
        if self.engine == "test" {
            return false;
        }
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
        };
        match chats::save(&chat) {
            Ok(()) => true,
            Err(e) => {
                self.err_banner = Some(format!("nie udalo sie zapisac rozmowy: {e}"));
                false
            }
        }
    }

    /// Wczytuje zapisana rozmowe. DeepSeek: kolejna wiadomosc wroci na jej czat na stronie.
    pub(crate) fn load_saved(&mut self, c: chats::SavedChat) {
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
        self.engine = if c.engine == "opencode" { "opencode".into() } else { "deepseek".into() };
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
        self.chat_id = Some(c.id);
        self.created = c.created;
        self.ds_goto = c.chat_url.is_some();
        // bez adresu czatu zaczynamy nowy czat DeepSeek (poprzednia tresc jest tylko w OctoCode)
        self.ds_started = c.chat_url.is_some();
        self.ds_chat_url = c.chat_url;
        // DeepSeek mogl obciac poczatek rozmowy - przy nastepnej wiadomosci przypomnij prompt agenta
        self.ds_primed = Some(self.agent.clone());
        self.ds_since_prime = deepseek::REPRIME_CHARS + 1;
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
        RunOpts { approve: false, max_agents: 3 }
    }

    /// Konczy biezaca odpowiedz atrapy silnika zdarzeniem Done.
    fn finish(c: &mut Conv) {
        let (tx, rx) = channel();
        c.rx = Some(rx);
        tx.send(Engine::Text { id: "t".into(), text: "ok".into() }).unwrap();
        tx.send(Engine::Done(0)).unwrap();
        c.drain();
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
}
