//! Protokół procesu desktopowego. Jedna ramka JSON na linię, stdout tylko dla IPC.
//! Nie serializujemy Conv ani RunRequest (zawierają prywatne instrukcje i pliki).
use super::*;
use serde_json::{json, Value};
use std::io::{BufRead, Write};
use std::sync::atomic::Ordering;
use std::sync::mpsc::RecvTimeoutError;

/// Zgoda, na ktora czeka rozmowa: klucz, komenda i katalog, w ktorym naprawde ruszy.
fn waiting(c: &Conv) -> Option<(u64, String, String)> {
    c.run.as_ref()?.waiting.lock().ok()?.clone()
}
fn status(c: &Conv) -> &'static str {
    if waiting(c).is_some() {
        "approval"
    } else if c.busy || c.loading_history {
        "running"
    } else if c.err_banner.is_some() {
        "error"
    } else if c.loop_state.is_some() {
        "loop"
    } else {
        "ready"
    }
}

impl OctoApp {
    fn snapshot(&self) -> Value {
        let c = self.cur();
        let mut items = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for x in &self.convs {
            if x.is_blank() && x.uid != c.uid {
                continue;
            }
            seen.extend(
                [x.chat_id.clone(), x.session_id.clone()]
                    .into_iter()
                    .flatten(),
            );
            items.push(json!({"uid":x.uid,"id":x.list_id(),"title":x.title(&self.aliases),"engine":x.engine,
                "status":status(x),"cwd":x.cwd,"unseen":x.unseen,"ask":waiting(x).map(|w|w.0),
                "mission":x.mission.as_ref().map(|m|{let m=m.state.lock().unwrap_or_else(|e|e.into_inner()); json!({"status":m.status,"created":m.created,"ended":m.ended,"stuck":m.stuck})})}));
        }
        for h in &self.stored {
            if seen.contains(&h.id)
                || !chats::valid_id(&h.id)
                || h.session.as_ref().is_some_and(|s| seen.contains(s))
            {
                continue;
            }
            seen.insert(h.id.clone());
            seen.extend(h.session.clone());
            items.push(json!({"id":h.id,"title":self.aliases.get(&h.id).unwrap_or(&h.title),"engine":h.engine,"status":"ready","cwd":h.cwd,"updated":h.updated}));
        }
        for s in &self.sessions {
            if seen.insert(s.id.clone()) {
                items.push(json!({"id":s.id,"title":self.session_title(s),"engine":"opencode","status":"ready","cwd":self.cwd,"updated":s.date}));
            }
        }
        let messages:Vec<_> = c.messages.iter().skip(c.view_from)
            .filter(|m| c.chat_filter.as_ref().is_none_or(|q|msg_matches(m,q)))
            .map(|m|json!({"user":m.role==Role::User,"content":todo::split(&m.content).0.trim_start_matches('\n'),"reasoning":m.reasoning,"tools":m.tools})).collect();
        let running: Vec<_> = c
            .run
            .iter()
            .flat_map(|h| {
                h.commands
                    .lock()
                    .unwrap()
                    .iter()
                    .map(|(key, (cmd, _))| json!([key, cmd]))
                    .collect::<Vec<_>>()
            })
            .collect();
        let caps = self.caps.get(&c.model);
        let b = web::bridge();
        let mut engines = vec![json!({"key":"opencode","tag":"oc","name":"OpenCode"})];
        engines.extend(web::SITES.iter().map(
            |s| json!({"key":s.key,"name":s.name,"tag":s.tag,"online":b.site_connected(s.key)}),
        ));
        let config = json!({"approve":self.approve, "max_agents":self.max_agents,"sub_engine":self.sub_engine,
            "planner":self.planner,"reviewer":self.reviewer,"review_rounds":self.review_rounds,
            "engines":self.engines,"fallback_on":self.fallback_on,"fallback":self.fallback,"fb_retries":self.fb_retries,
            "fb_streak":self.fb_streak,"vault_on":self.vault_on,"vault_path":self.vault_path,"memory_on":self.memory_on,"mission":self.mission,"desktop":crate::pulpit::mode(),"desktop_cursor":crate::pulpit::cursor(),
            "show_thinking":c.show_thinking,"web_thinking":c.web_thinking});
        let mut data = json!({"uid":c.uid,"cwd":c.cwd,"title":c.title(&self.aliases),"items":items,
            "engines":engines,"engine":c.engine,"agent":c.agent,"mode":c.mode,"model":c.model,"models":self.models,
            "effort":c.effort,"variants":caps.map(ModelCaps::variants).unwrap_or_default(),
            "usage":c.usage_line(caps.map_or(0,|x|x.context)),"history":self.history,"commands":self.slash_items,
            "busy":c.busy,"loading":c.loading_history,"status":c.status,"error":c.err_banner,"config":config,
            "messages":messages,"tasks":c.tasks,"filter":c.chat_filter,"waiting":waiting(c),"running":running,
            "connected":b.connected(),"bridgeError":b.error(),"recent":self.recent});
        data["attachments"] = json!(c.attachments.iter().map(|a| &a.name).collect::<Vec<_>>());
        data["queue"] = json!(c.queue.iter().map(|q| &q.display).collect::<Vec<_>>());
        let root = memory::project_root(&c.cwd);
        data["memory"] = json!({"project":root.is_some(),"files":root.map(|r| memory::view(&r)).unwrap_or_default()});
        data["paused"] = json!(c.queue_paused);
        data["probe"] = self.probe.view(self.models.len());
        data["todo"] = json!(todo::current(&c.messages));
        data["mission"] = json!(c.mission.as_ref().map(|m| mission::view(m, self.max_agents)));
        let ladder = ladder::Ladder::build(&self.mission, &self.found(), &self.board.table());
        data["ladder"] = json!(ladder.labels().iter().map(|l| (l.len(), &l[..l.len().min(8)], ladder.moved.iter().filter(|m| l.contains(&m.0)).collect::<Vec<_>>())).collect::<Vec<_>>());
        data["ranking"] = json!(self.board.rows());
        data["loop"]=json!(c.loop_state.as_ref().map(|l|json!({"runs":l.runs,"seconds":l.next_at.map(|t|t.saturating_duration_since(Instant::now()).as_secs()),"dynamic":l.interval.is_none()})));
        data
    }

    fn desktop_action(&mut self, ctx: &egui::Context, v: Value) -> Result<(), String> {
        let action = v["action"].as_str().ok_or("Brak akcji")?;
        let text = v["text"].as_str().unwrap_or("");
        let key = v["key"].as_u64().unwrap_or(u64::MAX);
        let i = key as usize;
        if v["uid"].as_u64().is_some_and(|id| id != self.cur().uid) {
            return Err("Zmieniono aktywną rozmowę".into());
        }
        match action {
            "send" => {
                if self.cur().loading_history {
                    return Err("Trwa wczytywanie historii".into());
                }
                self.input = text.to_string();
                self.send(ctx);
            }
            "new" => self.new_chat(),
            "stop" => {
                self.run_slash(ctx, "/stop");
            }
            "open" => {
                if let Some(idx) = self.convs.iter().position(|x| x.uid == key) {
                    self.activate(idx)
                } else if self.stored.iter().any(|h| h.id == text)
                    || self.sessions.iter().any(|s| s.id == text)
                {
                    self.open_session(text)
                }
            }
            "close" => {
                if self.convs.len() == 1 {
                    self.push_conv();
                }
                self.close_conv(self.active);
            }
            "delete" => {
                if self.cur().busy || self.cur().list_id() != Some(text) {
                    return Err("Nie można teraz usunąć rozmowy".into());
                }
                if chats::valid_id(text) {
                    chats::delete(text);
                    if chats::load(text).is_some() {
                        return Err("Nie udało się usunąć pliku".into());
                    }
                    self.aliases.remove(text);
                    self.persist();
                    self.reload_chats();
                } else if text.starts_with("ses") {
                    delete_session(
                        text.into(),
                        self.cur().cwd.clone().into(),
                        self.meta_tx.clone(),
                    );
                } else {
                    return Err("Nieznany identyfikator".into());
                }
                if self.convs.len() == 1 {
                    self.push_conv();
                }
                self.close_conv(self.active);
            }
            "refresh" => {
                self.reload_chats();
                self.refresh_sessions();
                self.reload_commands();
            }
            "dismiss" => self.cur_mut().err_banner = None,
            "lang" => lang::set(text),
            "model" => {
                let c = self.cur_mut();
                c.model = text.trim().into();
                c.effort.clear();
                self.remember_settings();
            }
            "effort" => {
                self.cur_mut().effort = text.into();
                self.remember_settings();
            }
            "probeCards" => self.probe_cards(),
            "probeAsk" => self.probe.ask(&text.split(',').collect::<Vec<_>>(), &self.cur().model)?,
            "probeStop" => self.probe.stop(),
            a if a.starts_with("mission") => self.mission_act(a, text)?,
            "attach" => self.add_attachment(std::path::Path::new(text)),
            "detach" => {
                if i < self.cur().attachments.len() {
                    self.cur_mut().attachments.remove(i);
                }
            }
            "dropQueue" => {
                self.cur_mut().queue.remove(i);
            }
            "editQueue" => {
                if let Some(mut q) = self.cur_mut().queue.remove(i) {
                    self.cur_mut().attachments.append(&mut q.attachments);
                }
            }
            "now" => {
                let opts = self.opts();
                self.cur_mut().send_now(i, &opts);
            }
            "resume" => self.cur_mut().queue_paused = false,
            "allow" | "deny" => {
                let h = self.cur().run.as_ref().ok_or("Zakończono zadanie")?;
                let gate = h.waiting.lock().unwrap();
                if gate.as_ref().is_some_and(|(k, ..)| *k == key) {
                    let _ = h.approval.compare_exchange(
                        0,
                        if action == "allow" { 1 } else { 2 },
                        Ordering::SeqCst,
                        Ordering::SeqCst,
                    );
                }
            }
            "skip" => {
                if let Some(h) = &self.cur().run {
                    if let Some((_, flag)) = h.commands.lock().unwrap().get(&key) {
                        flag.store(true, Ordering::SeqCst);
                    }
                }
            }
            "configure" => {
                let p: Persisted =
                    serde_json::from_value(v["config"].clone()).map_err(|e| e.to_string())?;
                for s in [&p.sub_engine, &p.planner, &p.reviewer]
                    .into_iter()
                    .chain(p.fallback.iter())
                {
                    if !s.is_empty() && EngineSpec::parse(s).is_none() {
                        return Err(format!("Nieznany silnik: {s}"));
                    }
                }
                self.approve = p.approve;
                self.max_agents = p.max_agents.clamp(1, web::MAX_AGENTS);
                self.engines = p.engines;
                self.sub_engine = p.sub_engine;
                self.planner = p.planner;
                self.reviewer = p.reviewer;
                self.review_rounds = p.review_rounds.clamp(1, 5);
                self.fallback_on = p.fallback_on;
                self.fallback = p.fallback;
                self.fb_retries = p.fb_retries.min(5);
                self.fb_streak = p.fb_streak.clamp(2, 20);
                self.vault_on = p.vault_on.unwrap_or(false);
                self.vault_path = p.vault_path;
                self.set_memory(p.memory_on);
                if let Some(m) = v["config"]["desktop"].as_str() {
                    let cursor = v["config"]["desktop_cursor"].as_bool().unwrap_or_else(crate::pulpit::cursor);
                    if m != crate::pulpit::mode() || cursor != crate::pulpit::cursor() {
                        crate::pulpit::set(m, cursor)?;
                        // agenci dostana nowy opis narzedzi przy nastepnej wiadomosci
                        for c in &mut self.convs {
                            c.ds_primed = None;
                        }
                    }
                }
                self.mission = p.mission.clamped();
                self.cur_mut().show_thinking = p.show_thinking;
                self.cur_mut().web_thinking = p.web_thinking;
                self.remember_settings();
            }
            "instructions" => {
                let path = custom::global_instructions();
                if let Some(dir) = path.parent() {
                    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
                }
                std::fs::write(path, text).map_err(|e| e.to_string())?;
            }
            _ => return Err("Nieznana akcja".into()),
        }
        if self.cwd != self.cur().cwd {
            self.cwd = self.cur().cwd.clone();
            self.persist();
            self.sessions.clear();
            self.reload_commands();
            self.refresh_sessions();
        }
        Ok(())
    }
}

/// Pytanie pluginu albo testu stron do wybranego silnika. Odpowiedź jest tylko tekstem: bloki poleceń nie są wykonywane.
/// OpenCode dostaje osobny katalog i agenta z zakazem wszystkich narzędzi, bo treść pochodzi z zewnątrz.
pub(super) fn plugin_ask(engine: &str, chan: Option<&str>, text: String, h: &engine::RunHandle) -> Result<String, String> {
    let spec = EngineSpec::parse(engine).ok_or(format!("Nieznany silnik: {engine}"))?;
    let dir = chats::ask_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let deny = json!({"*":"deny"});
    let conf = json!({"$schema":"https://opencode.ai/config.json","permission":deny,"agent":{"octo-ask":{
        "description":"Odpowiedzi tekstowe dla pluginów OctoCode","mode":"primary","permission":deny,
        "prompt":"Odpowiadasz wyłącznie tekstem. Nie używasz narzędzi."}}});
    std::fs::write(dir.join("opencode.json"), conf.to_string()).map_err(|e| e.to_string())?;
    let req = orchestra::TaskReq {
        text,
        agent: "octo-ask".into(),
        cwd: dir,
        dry: true,
        prompt: false,
        approve: true,
        chan,
        extra: Default::default(),
        deleg: None,
        shots: Vec::new(),
    };
    orchestra::run_task(&spec, req, h, &mut |_| {})
}

pub(super) fn run() {
    let ctx = egui::Context::default();
    let mut app = OctoApp::new();
    let (tx, rx) = channel();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines().map_while(Result::ok) {
            if let Ok(v) = serde_json::from_str::<Value>(&line) {
                if tx.send(v).is_err() {
                    break;
                }
            }
        }
    });
    let (reply_tx, reply_rx) = channel::<(String, Result<String, String>)>();
    let mut asks: std::collections::HashMap<String, engine::RunHandle> = Default::default();
    let mut last = String::new();
    let mut first = true;
    let mut dirty = true;
    let mut heartbeat = Instant::now();
    let mut out = std::io::stdout().lock();
    loop {
        dirty |= app.drain_meta();
        let active = app.probe.running()
            || app
                .convs
                .iter()
                .any(|c| c.busy || !c.queue.is_empty() || c.loop_state.is_some());
        if active {
            dirty |= app.drain(&ctx);
        }
        if dirty || heartbeat.elapsed() >= Duration::from_millis(if active { 750 } else { 3000 }) {
            let mut view = app.snapshot();
            if first {
                view["initial"] = json!(std::mem::take(&mut app.input));
                view["instructions"] = json!(
                    std::fs::read_to_string(custom::global_instructions()).unwrap_or_default()
                );
                first = false;
            }
            let frame = view.to_string();
            if frame != last {
                if writeln!(out, "{frame}").and_then(|_| out.flush()).is_err() {
                    break;
                }
                last = frame;
            }
            dirty = false;
            heartbeat = Instant::now();
        }
        while let Ok((id, r)) = reply_rx.try_recv() {
            asks.remove(&id);
            let ok = r.is_ok();
            let frame = json!({"reply":id,"ok":ok,"text":r.unwrap_or_else(|e| e)});
            if writeln!(out, "{frame}").and_then(|_| out.flush()).is_err() {
                break;
            }
        }
        match rx.recv_timeout(Duration::from_millis(if active { 100 } else { 250 })) {
            Ok(v) if v["action"] == "pluginAsk" => {
                let get = |k: &str| v[k].as_str().unwrap_or("").to_string();
                let (id, name, text) = (get("id"), get("engine"), get("text"));
                let (h, tx) = (engine::RunHandle::default(), reply_tx.clone());
                asks.insert(id.clone(), h.clone());
                std::thread::spawn(move || {
                    let _ = tx.send((id, plugin_ask(&name, None, text, &h)));
                });
            }
            Ok(v) if v["action"] == "pluginCancel" => {
                if let Some(h) = asks.get(v["id"].as_str().unwrap_or("")) {
                    h.stop();
                }
            }
            Ok(v) => {
                if let Err(e) = app.desktop_action(&ctx, v) {
                    app.cur_mut().err_banner = Some(e);
                }
                dirty = true;
            }
            Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) => {}
        }
    }
    app.probe.stop();
    for h in asks.values() {
        h.stop();
    }
    for c in &mut app.convs {
        c.close();
    }
    std::thread::sleep(Duration::from_millis(200));
    engine::wait_stopped();
}
