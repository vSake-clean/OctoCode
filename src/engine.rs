//! Silnik OctoCode: steruje `opencode` przez komendy CLI (bez HTTP API).
//! Uruchamia `opencode run --format json` i parsuje strumien NDJSON na zdarzenia.

use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::mpsc::Sender;
use std::thread;

/// Zdarzenia plynace ze strumienia opencode do UI.
#[derive(Debug, Clone)]
pub enum Engine {
    /// Poznalismy ID sesji (z pierwszej linii strumienia).
    Session(String),
    /// Model zaczyna krok pracy.
    StepStart,
    /// Wywolanie narzedzia (np. edycja pliku, bash).
    Tool { name: String, status: String },
    /// Blok rozumowania / "myslenia".
    Reasoning(String),
    /// Finalny tekst odpowiedzi asystenta (czesc o danym id).
    Text { id: String, text: String },
    /// Koniec kroku - statystyki.
    StepFinish { tokens_in: u64, tokens_out: u64, cost: f64 },
    /// Linia z stderr (diagnostyka / blad opencode).
    Stderr(String),
    /// Proces zakonczyl sie (kod wyjscia).
    Done(i32),
    /// Blad uruchomienia procesu.
    Error(String),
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
}

/// Uruchamia `opencode run` w osobnym watku i strumieniuje zdarzenia kanalem.
pub fn spawn_run(req: RunRequest, tx: Sender<Engine>) {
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
        cmd.arg(&req.text);
        cmd.current_dir(&req.cwd);
        cmd.stdout(Stdio::piped());
        cmd.stderr(Stdio::piped());
        // Upewnij sie, ze opencode nie probuje trybu interaktywnego.
        cmd.env("CI", "1");

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                let _ = tx.send(Engine::Error(format!(
                    "Nie udalo sie uruchomic opencode: {e}"
                )));
                return;
            }
        };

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
                        let tokens = part.get("tokens");
                        let ti = tokens
                            .and_then(|t| t.get("input"))
                            .and_then(|x| x.as_u64())
                            .unwrap_or(0);
                        let to = tokens
                            .and_then(|t| t.get("output"))
                            .and_then(|x| x.as_u64())
                            .unwrap_or(0);
                        let cost = part.get("cost").and_then(|x| x.as_f64()).unwrap_or(0.0);
                        let _ = tx.send(Engine::StepFinish {
                            tokens_in: ti,
                            tokens_out: to,
                            cost,
                        });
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
                            let status = part
                                .get("state")
                                .and_then(|s| s.get("status"))
                                .and_then(|x| x.as_str())
                                .or_else(|| part.get("status").and_then(|x| x.as_str()))
                                .unwrap_or("")
                                .to_string();
                            let _ = tx.send(Engine::Tool { name, status });
                        }
                    }
                }
            }
        }

        let code = child.wait().map(|s| s.code().unwrap_or(-1)).unwrap_or(-1);
        let _ = tx.send(Engine::Done(code));
    });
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

/// Jedna wiadomosc z historii sesji.
#[derive(Debug, Clone)]
pub struct HistMsg {
    pub is_user: bool,
    pub text: String,
    pub tools: Vec<String>,
}

/// Zdarzenia meta dostarczane do UI.
#[derive(Debug, Clone)]
pub enum Meta {
    Models(Vec<String>),
    Sessions(Vec<SessionInfo>),
    /// Mapa "provider/model" -> lista dostepnych effortow (pusta = model nie ma efortu).
    Efforts(HashMap<String, Vec<String>>),
    History(Vec<HistMsg>),
    HistoryError(String),
}

/// Czyta lokalny katalog modeli opencode (~/.cache/opencode/models.json) i buduje
/// mape model -> dostepne efforty (z pola reasoning_options typu "effort").
fn load_effort_map() -> Option<HashMap<String, Vec<String>>> {
    let home = std::env::var("HOME").ok()?;
    let p = PathBuf::from(home).join(".cache/opencode/models.json");
    let s = std::fs::read_to_string(p).ok()?;
    let v: serde_json::Value = serde_json::from_str(&s).ok()?;
    let obj = v.as_object()?;
    let mut map = HashMap::new();
    for (prov, pv) in obj {
        let models = match pv.get("models").and_then(|m| m.as_object()) {
            Some(m) => m,
            None => continue,
        };
        for (mid, mv) in models {
            let key = format!("{prov}/{mid}");
            let mut efforts = Vec::new();
            if let Some(opts) = mv.get("reasoning_options").and_then(|o| o.as_array()) {
                for o in opts {
                    if o.get("type").and_then(|t| t.as_str()) == Some("effort") {
                        if let Some(vals) = o.get("values").and_then(|x| x.as_array()) {
                            for val in vals {
                                if let Some(vs) = val.as_str() {
                                    efforts.push(vs.to_string());
                                }
                            }
                        }
                    }
                }
            }
            map.insert(key, efforts);
        }
    }
    Some(map)
}

/// Pobiera liste modeli (`opencode models`) i liste sesji (`opencode session list`).
pub fn fetch_meta(cwd: PathBuf, tx: Sender<Meta>) {
    // Efforty: lokalny plik - w osobnym watku (parsowanie duzego JSON).
    let tx_eff = tx.clone();
    thread::spawn(move || {
        if let Some(map) = load_effort_map() {
            let _ = tx_eff.send(Meta::Efforts(map));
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

/// Wczytuje historie wiadomosci sesji (`opencode session export <id>`).
pub fn fetch_history(id: String, cwd: PathBuf, tx: Sender<Meta>) {
    thread::spawn(move || {
        let bin = opencode_bin();
        match Command::new(&bin)
            .arg("session")
            .arg("export")
            .arg(&id)
            .current_dir(&cwd)
            .output()
        {
            Ok(o) => {
                let s = String::from_utf8_lossy(&o.stdout);
                match parse_history(&s) {
                    Some(msgs) => {
                        let _ = tx.send(Meta::History(msgs));
                    }
                    None => {
                        let _ = tx.send(Meta::HistoryError(
                            "nie udalo sie odczytac historii sesji".into(),
                        ));
                    }
                }
            }
            Err(e) => {
                let _ = tx.send(Meta::HistoryError(format!("export nieudany: {e}")));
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
        if let Some(content) = m.get("content").and_then(|c| c.as_array()) {
            for p in content {
                let pt = p.get("type").and_then(|x| x.as_str()).unwrap_or("");
                if pt == "text" {
                    if let Some(t) = p.get("text").and_then(|x| x.as_str()) {
                        text.push_str(t);
                    }
                } else if pt.contains("tool") {
                    let name = p
                        .get("tool")
                        .and_then(|x| x.as_str())
                        .or_else(|| p.get("name").and_then(|x| x.as_str()))
                        .unwrap_or("tool");
                    tools.push(name.to_string());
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
        });
    }
    Some(out)
}
