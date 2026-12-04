//! Silnik OctoCode: steruje `opencode` przez komendy CLI (bez HTTP API).
//! Uruchamia `opencode run --format json` i parsuje strumien NDJSON na zdarzenia.

use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::Sender;
use std::sync::Arc;
use std::thread;

/// Zdarzenia plynace ze strumienia opencode do UI.
#[derive(Debug, Clone)]
pub enum Engine {
    /// Poznalismy ID sesji (z pierwszej linii strumienia).
    Session(String),
    /// Model zaczyna krok pracy.
    StepStart,
    /// Wywolanie narzedzia (np. edycja pliku, bash) - z wejsciem i wynikiem.
    Tool {
        id: String,
        name: String,
        status: String,
        input: serde_json::Value,
        output: String,
    },
    /// Blok rozumowania / "myslenia".
    Reasoning(String),
    /// Finalny tekst odpowiedzi asystenta (czesc o danym id).
    Text { id: String, text: String },
    /// Koniec kroku - statystyki (context = ile tokenow zajmuje teraz rozmowa).
    StepFinish { tokens_in: u64, tokens_out: u64, cost: f64, context: u64 },
    /// Linia z stderr (diagnostyka / blad opencode).
    Stderr(String),
    /// Proces zakonczyl sie (kod wyjscia).
    Done(i32),
    /// Blad uruchomienia procesu.
    Error(String),
    /// Biezacy status do paska (np. czekanie na rozszerzenie przegladarki).
    Status(String),
    /// Ile znakow ruchu w czacie DeepSeek od ostatniego pelnego promptu agenta.
    DsTraffic(usize),
    /// Adres biezacego czatu na chat.deepseek.com (do kontynuowania zapisanej rozmowy).
    DsChatUrl(String),
}

/// Znajdz binarke opencode: najpierw ~/.opencode/bin/opencode, potem PATH.
pub fn opencode_bin() -> PathBuf {
    if let Ok(home) = std::env::var("HOME") {
        let p = PathBuf::from(home).join(".opencode/bin/opencode");
        if p.exists() {
            return p;
        }
    }
    PathBuf::from("opencode")
}

/// Parametry pojedynczego wyslania wiadomosci.
pub struct RunRequest {
    pub text: String,
    pub session: Option<String>,
    pub model: Option<String>,
    pub agent: Option<String>,
    pub cwd: PathBuf,
    /// `--thinking`: bloki rozumowania trafiaja do strumienia
    pub thinking: bool,
    /// obrazy/PDF dla modeli, ktore je przyjmuja (`-f`)
    pub files: Vec<PathBuf>,
}

/// Uchwyt do dzialajacego `opencode run` - pozwala go przerwac.
#[derive(Clone, Default)]
pub struct RunHandle {
    pid: Arc<AtomicU32>,
    /// Flaga anulowania (silnik DeepSeek nie ma procesu do zabicia).
    pub cancel: Arc<AtomicBool>,
    /// Zabij tylko biezaca komende (silnik DeepSeek) i kontynuuj petle agenta.
    pub skip: Arc<AtomicBool>,
    /// Decyzja uzytkownika o komendzie czekajacej na zatwierdzenie (silnik DeepSeek):
    /// 0 = brak decyzji, 1 = uruchom, 2 = odrzuc.
    pub approval: Arc<std::sync::atomic::AtomicU8>,
}

impl RunHandle {
    /// Przerywa proces opencode razem z jego dziecmi (cala grupa procesow).
    pub fn stop(&self) {
        self.cancel.store(true, Ordering::SeqCst);
        let pid = self.pid.load(Ordering::SeqCst);
        if pid == 0 {
            return;
        }
        let kill = |sig: &str| {
            let _ = Command::new("kill")
                .arg(sig)
                .arg("--")
                .arg(format!("-{pid}"))
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        };
        kill("-TERM");
        // gdyby cos zignorowalo SIGTERM - dobij po chwili
        let pid_arc = self.pid.clone();
        thread::spawn(move || {
            thread::sleep(std::time::Duration::from_millis(1500));
            if pid_arc.load(Ordering::SeqCst) == pid {
                let _ = Command::new("kill")
                    .arg("-KILL")
                    .arg("--")
                    .arg(format!("-{pid}"))
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
            }
        });
    }
}

/// Wynik narzedzia: `state.output`, `state.metadata.output` albo tekst z `state.content`.
fn tool_output(state: &serde_json::Value) -> String {
    if let Some(o) = state.get("output").and_then(|x| x.as_str()) {
        return o.to_string();
    }
    if let Some(o) = state
        .get("metadata")
        .and_then(|m| m.get("output"))
        .and_then(|x| x.as_str())
    {
        return o.to_string();
    }
    let mut out = String::new();
    if let Some(arr) = state.get("content").and_then(|c| c.as_array()) {
        for c in arr {
            if let Some(t) = c.get("text").and_then(|x| x.as_str()) {
                out.push_str(t);
            }
        }
    }
    if out.is_empty() {
        if let Some(e) = state.get("error").and_then(|x| x.as_str()) {
            out = e.to_string();
        }
    }
    out
}

/// Uruchamia `opencode run` w osobnym watku i strumieniuje zdarzenia kanalem.
pub fn spawn_run(req: RunRequest, tx: Sender<Engine>) -> RunHandle {
    let handle = RunHandle::default();
    let pid_slot = handle.pid.clone();
    thread::spawn(move || {
        let bin = opencode_bin();
        let mut cmd = Command::new(bin);
        cmd.arg("run")
            .arg("--format")
            .arg("json")
            .arg("--auto");

        if let Some(ref m) = req.model {
            if !m.trim().is_empty() {
                cmd.arg("-m").arg(m);
            }
        }
        if let Some(ref a) = req.agent {
            if !a.trim().is_empty() {
                cmd.arg("--agent").arg(a);
            }
        }
        if let Some(ref s) = req.session {
            cmd.arg("-s").arg(s);
        }
        if req.thinking {
            cmd.arg("--thinking");
        }
        for f in &req.files {
            cmd.arg("-f").arg(f);
        }
        // "--" chroni tresc zaczynajaca sie od "-" przed potraktowaniem jej jak flagi
        cmd.arg("--").arg(&req.text);
        cmd.current_dir(&req.cwd);
        cmd.stdout(Stdio::piped());
        cmd.stderr(Stdio::piped());
        // Upewnij sie, ze opencode nie probuje trybu interaktywnego.
        cmd.env("CI", "1");
        // Wlasna grupa procesow - Stop zabija opencode razem z dziecmi.
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            cmd.process_group(0);
        }

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                let _ = tx.send(Engine::Error(format!(
                    "Nie udalo sie uruchomic opencode: {e}"
                )));
                return;
            }
        };
        pid_slot.store(child.id(), Ordering::SeqCst);

        // Watek czytajacy stderr.
        if let Some(err) = child.stderr.take() {
            let tx_err = tx.clone();
            thread::spawn(move || {
                let reader = BufReader::new(err);
                for line in reader.lines().map_while(Result::ok) {
                    let t = line.trim();
                    if t.is_empty() {
                        continue;
                    }
                    let _ = tx_err.send(Engine::Stderr(t.to_string()));
                }
            });
        }

        // Glowny strumien: stdout NDJSON.
        if let Some(out) = child.stdout.take() {
            let reader = BufReader::new(out);
            let mut sent_session = false;
            for line in reader.lines().map_while(Result::ok) {
                let line = line.trim();
                if line.is_empty() {
                    continue;
                }
                let v: serde_json::Value = match serde_json::from_str(line) {
                    Ok(v) => v,
                    Err(_) => continue,
                };

                if !sent_session {
                    if let Some(sid) = v.get("sessionID").and_then(|x| x.as_str()) {
                        let _ = tx.send(Engine::Session(sid.to_string()));
                        sent_session = true;
                    }
                }

                let typ = v.get("type").and_then(|x| x.as_str()).unwrap_or("");
                let part = v.get("part").cloned().unwrap_or(serde_json::Value::Null);
                let part_type = part.get("type").and_then(|x| x.as_str()).unwrap_or("");

                match (typ, part_type) {
                    ("step_start", _) | (_, "step-start") => {
                        let _ = tx.send(Engine::StepStart);
                    }
                    ("text", _) | (_, "text") => {
                        let id = part
                            .get("id")
                            .and_then(|x| x.as_str())
                            .unwrap_or("text")
                            .to_string();
                        let text = part
                            .get("text")
                            .and_then(|x| x.as_str())
                            .unwrap_or("")
                            .to_string();
                        let _ = tx.send(Engine::Text { id, text });
                    }
                    ("reasoning", _) | (_, "reasoning") | (_, "thinking") => {
                        let text = part
                            .get("text")
                            .and_then(|x| x.as_str())
                            .unwrap_or("")
                            .to_string();
                        if !text.is_empty() {
                            let _ = tx.send(Engine::Reasoning(text));
                        }
                    }
                    ("step_finish", _) | (_, "step-finish") => {
                        let _ = tx.send(step_finish(&part));
                    }
                    ("error", _) => {
                        let _ = tx.send(Engine::Error(error_message(&v)));
                    }
                    _ => {
                        // Wykryj wszystko, co wyglada na narzedzie.
                        if part_type.contains("tool") || typ.contains("tool") {
                            let name = part
                                .get("tool")
                                .and_then(|x| x.as_str())
                                .or_else(|| part.get("name").and_then(|x| x.as_str()))
                                .unwrap_or("tool")
                                .to_string();
                            let state = part.get("state").cloned().unwrap_or_default();
                            let status = state
                                .get("status")
                                .and_then(|x| x.as_str())
                                .or_else(|| part.get("status").and_then(|x| x.as_str()))
                                .unwrap_or("")
                                .to_string();
                            let id = part
                                .get("callID")
                                .and_then(|x| x.as_str())
                                .or_else(|| part.get("id").and_then(|x| x.as_str()))
                                .unwrap_or("")
                                .to_string();
                            let input = state.get("input").cloned().unwrap_or_default();
                            let output = tool_output(&state);
                            let _ = tx.send(Engine::Tool { id, name, status, input, output });
                        }
                    }
                }
            }
        }

        let code = child.wait().map(|s| s.code().unwrap_or(-1)).unwrap_or(-1);
        pid_slot.store(0, Ordering::SeqCst);
        let _ = tx.send(Engine::Done(code));
    });
    handle
}

/// Statystyki kroku z czesci `step-finish`.
fn step_finish(part: &serde_json::Value) -> Engine {
    let tok = |path: &[&str]| {
        let mut v = part.get("tokens");
        for k in path {
            v = v.and_then(|x| x.get(k));
        }
        v.and_then(|x| x.as_u64()).unwrap_or(0)
    };
    let (ti, to) = (tok(&["input"]), tok(&["output"]));
    // zajetosc kontekstu liczona jak w opencode: wszystko, co model widzial i wypisal w tym kroku
    let context = ti + to + tok(&["reasoning"]) + tok(&["cache", "read"]) + tok(&["cache", "write"]);
    let cost = part.get("cost").and_then(|x| x.as_f64()).unwrap_or(0.0);
    Engine::StepFinish { tokens_in: ti, tokens_out: to, cost, context }
}

/// Tresc zdarzenia `{"type":"error"}` (np. niedostepny model lub wariant).
fn error_message(v: &serde_json::Value) -> String {
    let e = v.get("error");
    e.and_then(|e| e.get("message"))
        .or_else(|| e.and_then(|e| e.get("data")).and_then(|d| d.get("message")))
        .and_then(|m| m.as_str())
        .map(String::from)
        .or_else(|| e.and_then(|e| e.as_str()).map(String::from))
        .unwrap_or_else(|| "blad opencode".to_string())
}

/// Wariant odrzucony przez opencode: "Variant unavailable for <model>: <wariant>".
pub fn rejected_variant(err: &str) -> Option<(String, String)> {
    let rest = &err[err.find("Variant unavailable for ")? + "Variant unavailable for ".len()..];
    let (model, variant) = rest.rsplit_once(": ")?;
    Some((model.trim().to_string(), variant.trim().to_string()))
}

/// Usuwa znaczniki modelu w rodzaju wiodacego "[N]" z tekstu odpowiedzi.
pub fn clean_text(s: &str) -> String {
    let trimmed = s.trim_start();
    // niektore modele (np. big-pickle) prefiksuja odpowiedz tagiem [X]
    if let Some(rest) = trimmed.strip_prefix('[') {
        if let Some(close) = rest.find(']') {
            if close <= 3 {
                let after = &rest[close + 1..];
                return after.trim_start_matches('\n').to_string();
            }
        }
    }
    s.to_string()
}

// ===================== META: modele, sesje, historia (CLI) =====================

/// Informacja o sesji z `opencode session list`.
#[derive(Debug, Clone)]
pub struct SessionInfo {
    pub id: String,
    pub title: String,
    pub date: String,
}

/// Wywolanie narzedzia z historii sesji.
#[derive(Debug, Clone)]
pub struct HistTool {
    pub id: String,
    pub name: String,
    pub status: String,
    pub input: serde_json::Value,
    pub output: String,
}

/// Jedna wiadomosc z historii sesji.
#[derive(Debug, Clone)]
pub struct HistMsg {
    pub is_user: bool,
    pub text: String,
    pub tools: Vec<HistTool>,
    pub reasoning: String,
}

/// Zdarzenia meta dostarczane do UI.
#[derive(Debug, Clone)]
pub enum Meta {
    Models(Vec<String>),
    Sessions(Vec<SessionInfo>),
    /// Mapa "provider/model" -> pokretla modelu (efort, myslenie, budzet, kontekst).
    Caps(HashMap<String, ModelCaps>),
    /// Historia sesji dla rozmowy o danym uid.
    History(u64, Vec<HistMsg>),
    HistoryError(u64, String),
    /// Wynik `opencode session delete` (Ok(id) albo blad).
    Deleted(Result<String, String>),
}

/// Usuwa sesje (`opencode session delete <id>`).
pub fn delete_session(id: String, cwd: PathBuf, tx: Sender<Meta>) {
    thread::spawn(move || {
        let res = Command::new(opencode_bin())
            .arg("session")
            .arg("delete")
            .arg(&id)
            .current_dir(&cwd)
            .output();
        let msg = match res {
            Ok(o) if o.status.success() => Ok(id),
            Ok(o) => Err(format!(
                "nie udalo sie usunac sesji: {}",
                String::from_utf8_lossy(&o.stderr).trim()
            )),
            Err(e) => Err(format!("nie udalo sie usunac sesji: {e}")),
        };
        let _ = tx.send(Meta::Deleted(msg));
    });
}

/// Pokretla modelu z katalogu opencode (`reasoning_options`, `limit`, `modalities`).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ModelCaps {
    /// wartosci efortu (warianty `#low`, `#high`...); puste = model nie ma efortu
    pub efforts: Vec<String>,
    /// myslenie wl./wyl. (warianty `thinking` i `none`)
    pub toggle: bool,
    /// budzet tokenow myslenia (min, max) - opencode wystawia z niego warianty `high` i `max`
    pub budget: Option<(u64, u64)>,
    /// rodzaje wejscia (text, image, pdf, audio, video)
    pub input: Vec<String>,
    /// okno kontekstu i limit odpowiedzi w tokenach (0 = nieznane)
    pub context: u64,
    pub output: u64,
}

impl ModelCaps {
    fn from_json(mv: &serde_json::Value) -> Self {
        let mut c = ModelCaps::default();
        let num = |v: Option<&serde_json::Value>| v.and_then(|x| x.as_u64());
        for o in mv.get("reasoning_options").and_then(|o| o.as_array()).into_iter().flatten() {
            match o.get("type").and_then(|t| t.as_str()) {
                Some("effort") => {
                    let vals = o.get("values").and_then(|x| x.as_array());
                    c.efforts = vals
                        .into_iter()
                        .flatten()
                        .filter_map(|v| v.as_str())
                        .filter(|v| *v != "default")
                        .map(String::from)
                        .collect();
                }
                Some("toggle") => c.toggle = true,
                Some("budget_tokens") => {
                    c.budget = Some((num(o.get("min")).unwrap_or(0), num(o.get("max")).unwrap_or(0)));
                }
                _ => {}
            }
        }
        let limit = mv.get("limit");
        c.context = num(limit.and_then(|l| l.get("context"))).unwrap_or(0);
        c.output = num(limit.and_then(|l| l.get("output"))).unwrap_or(0);
        c.input = mv
            .get("modalities")
            .and_then(|m| m.get("input"))
            .and_then(|x| x.as_array())
            .into_iter()
            .flatten()
            .filter_map(|v| v.as_str().map(String::from))
            .collect();
        c
    }

    /// Poziomy myslenia (efort albo budzet), jak buduje je opencode: efort ma
    /// pierwszenstwo, budzet daje dwa warianty `high` (polowa) i `max`.
    pub fn levels(&self) -> Vec<String> {
        if !self.efforts.is_empty() {
            self.efforts.clone()
        } else if self.budget.is_some() {
            vec!["high".into(), "max".into()]
        } else {
            Vec::new()
        }
    }

    /// Wszystkie warianty `#...` przyjmowane przez opencode dla tego modelu.
    pub fn variants(&self) -> Vec<String> {
        let levels = self.levels();
        let mut v: Vec<String> = Vec::new();
        if self.toggle {
            v.push("none".into());
            if levels.is_empty() {
                v.push("thinking".into());
            }
        }
        for l in levels {
            if !v.contains(&l) {
                v.push(l);
            }
        }
        v
    }

    /// Ile tokenow myslenia daje wariant budzetu (jak liczy opencode), do podpisu w UI.
    pub fn budget_tokens(&self, variant: &str) -> Option<u64> {
        let (min, max) = self.budget?;
        if !self.efforts.is_empty() || self.output == 0 {
            return None;
        }
        let top = if max > 0 { max.min(self.output - 1) } else { self.output - 1 };
        match variant {
            "max" => Some(top),
            "high" => Some(min.max((top + 1) / 2).min(top)),
            _ => None,
        }
    }

    pub fn accepts(&self, kind: &str) -> bool {
        self.input.iter().any(|i| i == kind)
    }
}

/// Buduje mape "provider/model" -> pokretla z zawartosci models.json.
pub fn parse_caps(v: &serde_json::Value) -> HashMap<String, ModelCaps> {
    let mut map = HashMap::new();
    for (prov, pv) in v.as_object().into_iter().flatten() {
        for (mid, mv) in pv.get("models").and_then(|m| m.as_object()).into_iter().flatten() {
            map.insert(format!("{prov}/{mid}"), ModelCaps::from_json(mv));
        }
    }
    map
}

/// Czyta lokalny katalog modeli opencode (~/.cache/opencode/models.json).
fn load_caps() -> Option<HashMap<String, ModelCaps>> {
    let home = std::env::var("HOME").ok()?;
    let s = std::fs::read_to_string(PathBuf::from(home).join(".cache/opencode/models.json")).ok()?;
    Some(parse_caps(&serde_json::from_str(&s).ok()?))
}

/// Pobiera liste modeli (`opencode models`) i liste sesji (`opencode session list`).
pub fn fetch_meta(cwd: PathBuf, tx: Sender<Meta>) {
    // Pokretla modeli: lokalny plik - w osobnym watku (parsowanie duzego JSON).
    let tx_caps = tx.clone();
    thread::spawn(move || {
        if let Some(map) = load_caps() {
            let _ = tx_caps.send(Meta::Caps(map));
        }
    });
    // Sesje (to glowna zawartosc sidebara) - najpierw, w osobnym watku.
    let tx_sess = tx.clone();
    let cwd_sess = cwd.clone();
    thread::spawn(move || {
        let bin = opencode_bin();
        if let Ok(out) = Command::new(&bin)
            .arg("session")
            .arg("list")
            .current_dir(&cwd_sess)
            .output()
        {
            let s = String::from_utf8_lossy(&out.stdout);
            let mut v = Vec::new();
            for line in s.lines() {
                let line = line.trim_end();
                if line.is_empty() {
                    continue;
                }
                let mut parts = line.split('\t');
                let id = parts.next().unwrap_or("").trim().to_string();
                let title = parts.next().unwrap_or("").trim().to_string();
                let date = parts.next().unwrap_or("").trim().to_string();
                if id.starts_with("ses") {
                    v.push(SessionInfo { id, title, date });
                }
            }
            let _ = tx_sess.send(Meta::Sessions(v));
        }
    });
    // Modele - osobny watek (najwolniejsze, nie blokuje sesji).
    thread::spawn(move || {
        let bin = opencode_bin();
        if let Ok(out) = Command::new(&bin).arg("models").current_dir(&cwd).output() {
            let s = String::from_utf8_lossy(&out.stdout);
            let models: Vec<String> = s
                .lines()
                .map(|l| l.trim().to_string())
                .filter(|l| !l.is_empty() && l.contains('/'))
                .collect();
            if !models.is_empty() {
                let _ = tx.send(Meta::Models(models));
            }
        }
    });
}

/// Wczytuje historie wiadomosci sesji (`opencode session export <id>`) dla rozmowy `uid`.
pub fn fetch_history(id: String, cwd: PathBuf, tx: Sender<Meta>, uid: u64) {
    thread::spawn(move || {
        let bin = opencode_bin();
        // Eksport do pliku, nie do potoku: przy duzych sesjach opencode konczy
        // proces zanim oprozni bufor potoku i JSON jest uciety.
        let tmp = std::env::temp_dir().join(format!(
            "octocode-export-{}-{}.json",
            std::process::id(),
            id
        ));
        let file = match std::fs::File::create(&tmp) {
            Ok(f) => f,
            Err(e) => {
                let _ = tx.send(Meta::HistoryError(uid, format!("export nieudany: {e}")));
                return;
            }
        };
        let res = Command::new(&bin)
            .arg("session")
            .arg("export")
            .arg(&id)
            .current_dir(&cwd)
            .stdout(Stdio::from(file))
            .stderr(Stdio::null())
            .status();
        let data = std::fs::read_to_string(&tmp);
        let _ = std::fs::remove_file(&tmp);
        match res.and(data) {
            Ok(s) => {
                match parse_history(&s) {
                    Some(msgs) => {
                        let _ = tx.send(Meta::History(uid, msgs));
                    }
                    None => {
                        let _ = tx.send(Meta::HistoryError(
                            uid,
                            "nie udalo sie odczytac historii sesji".into(),
                        ));
                    }
                }
            }
            Err(e) => {
                let _ = tx.send(Meta::HistoryError(uid, format!("export nieudany: {e}")));
            }
        }
    });
}

fn parse_history(s: &str) -> Option<Vec<HistMsg>> {
    let v: serde_json::Value = serde_json::from_str(s).ok()?;
    let msgs = v.get("messages")?.as_array()?;
    let mut out = Vec::new();
    for m in msgs {
        let typ = m.get("type").and_then(|x| x.as_str()).unwrap_or("");
        let is_user = typ == "user";
        let mut text = String::new();
        let mut tools = Vec::new();
        let mut reasoning = String::new();
        if let Some(content) = m.get("content").and_then(|c| c.as_array()) {
            for p in content {
                let pt = p.get("type").and_then(|x| x.as_str()).unwrap_or("");
                if pt == "text" {
                    if let Some(t) = p.get("text").and_then(|x| x.as_str()) {
                        text.push_str(t);
                    }
                } else if pt == "reasoning" || pt == "thinking" {
                    if let Some(t) = p.get("text").and_then(|x| x.as_str()) {
                        if !reasoning.is_empty() {
                            reasoning.push_str("\n\n");
                        }
                        reasoning.push_str(t);
                    }
                } else if pt.contains("tool") {
                    let name = p
                        .get("tool")
                        .and_then(|x| x.as_str())
                        .or_else(|| p.get("name").and_then(|x| x.as_str()))
                        .unwrap_or("tool");
                    let state = p.get("state").cloned().unwrap_or_default();
                    tools.push(HistTool {
                        id: p.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                        name: name.to_string(),
                        status: state
                            .get("status")
                            .and_then(|x| x.as_str())
                            .unwrap_or("")
                            .to_string(),
                        input: state.get("input").cloned().unwrap_or_default(),
                        output: tool_output(&state),
                    });
                }
            }
        }
        // Wiadomosci uzytkownika trzymaja tekst w polu top-level "text".
        if text.trim().is_empty() {
            if let Some(t) = m.get("text").and_then(|x| x.as_str()) {
                text = t.to_string();
            }
        }
        let text = clean_text(&text);
        if text.trim().is_empty() && tools.is_empty() {
            continue;
        }
        out.push(HistMsg {
            is_user,
            text,
            tools,
            reasoning,
        });
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> HashMap<String, ModelCaps> {
        let j = serde_json::json!({
            "opencode": {"models": {
                "eff": {"reasoning_options": [{"type": "effort", "values": ["low", "high", "max", "default"]}],
                        "limit": {"context": 200000, "output": 32000},
                        "modalities": {"input": ["text", "image"], "output": ["text"]}},
                "tog": {"reasoning_options": [{"type": "toggle"}], "limit": {"context": 204800, "output": 131072}},
                "tog-eff": {"reasoning_options": [{"type": "toggle"}, {"type": "effort", "values": ["low", "medium", "high"]}]},
                "tog-bud": {"reasoning_options": [{"type": "toggle"}, {"type": "budget_tokens", "max": 81920}],
                            "limit": {"context": 262144, "output": 65536}},
                "plain": {"reasoning_options": [], "limit": {"context": 200000, "output": 32000}}
            }},
            "inny": {"name": "bez modeli"}
        });
        parse_caps(&j)
    }

    #[test]
    fn caps_from_models_json() {
        let m = sample();
        assert_eq!(m.len(), 5);
        let eff = &m["opencode/eff"];
        assert_eq!(eff.efforts, vec!["low", "high", "max"], "\"default\" to nie wariant");
        assert!(!eff.toggle && eff.budget.is_none());
        assert_eq!((eff.context, eff.output), (200000, 32000));
        assert!(eff.accepts("image") && !eff.accepts("pdf"));
        assert_eq!(m["opencode/tog-bud"].budget, Some((0, 81920)));
        assert_eq!(m["opencode/plain"], ModelCaps { context: 200000, output: 32000, ..Default::default() });
    }

    #[test]
    fn variants_follow_opencode_naming() {
        let m = sample();
        assert_eq!(m["opencode/eff"].variants(), vec!["low", "high", "max"]);
        assert_eq!(m["opencode/tog"].variants(), vec!["none", "thinking"]);
        assert_eq!(m["opencode/tog-eff"].variants(), vec!["none", "low", "medium", "high"]);
        assert_eq!(m["opencode/tog-bud"].variants(), vec!["none", "high", "max"]);
        assert!(m["opencode/plain"].variants().is_empty());
        // budzet jak w opencode: max = min(max, output-1), high = polowa
        let b = &m["opencode/tog-bud"];
        assert_eq!(b.budget_tokens("max"), Some(65535));
        assert_eq!(b.budget_tokens("high"), Some(32768));
        assert_eq!(m["opencode/eff"].budget_tokens("high"), None);
    }

    #[test]
    fn variant_rejection_and_error_events() {
        assert_eq!(
            rejected_variant("Variant unavailable for opencode/big-pickle: bogus"),
            Some(("opencode/big-pickle".into(), "bogus".into()))
        );
        assert_eq!(rejected_variant("Model unavailable: x"), None);
        let v: serde_json::Value = serde_json::from_str(
            r#"{"type":"error","error":{"type":"provider.no-route","message":"Variant unavailable for a/b: high"}}"#,
        )
        .unwrap();
        assert_eq!(error_message(&v), "Variant unavailable for a/b: high");
        let part = serde_json::json!({"cost": 0.5, "tokens": {"input": 100, "output": 5, "reasoning": 7, "cache": {"read": 50, "write": 3}}});
        match step_finish(&part) {
            Engine::StepFinish { tokens_in, tokens_out, cost, context } => {
                assert_eq!((tokens_in, tokens_out, context), (100, 5, 165));
                assert_eq!(cost, 0.5);
            }
            e => panic!("{e:?}"),
        }
    }
}
