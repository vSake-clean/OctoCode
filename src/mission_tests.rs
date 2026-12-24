use super::*;
use std::sync::atomic::AtomicUsize;

struct Dir(PathBuf);
impl Dir {
    fn new(name: &str) -> Self {
        let d = std::env::temp_dir().join(format!("octo-misja-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("app")).unwrap();
        Dir(d)
    }
    fn app(&self) -> PathBuf {
        self.0.join("app")
    }
    fn live(&self) -> Live {
        Live::new(State::new("zbuduj licznik", &self.app().to_string_lossy()), Some(self.0.join("stan/misja.json")))
    }
}
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

type Log = Arc<Mutex<Vec<(String, String)>>>;

/// Atrapa modeli: `f(silnik, prompt)` zwraca odpowiedz; dziennik pamieta kolejnosc wywolan.
fn ctx(engines: &[&str], f: impl Fn(&str, &str) -> Result<String, String> + Send + Sync + 'static) -> (Ctx, Log) {
    let log: Log = Default::default();
    let l = log.clone();
    let found: Vec<EngineSpec> = engines.iter().map(|e| EngineSpec::parse(e).unwrap()).collect();
    let set = Settings { tries: 3, secs: 5, ..Default::default() };
    let c = Ctx {
        ladder: Ladder::build(&set, &found, &Default::default()),
        board: Default::default(),
        sees: Arc::new(|_| false),
        camera: Arc::new(|_, _, _| Err("brak aparatu".into())),
        agents: 4,
        approve: false,
        agent: "build".into(),
        plan_only: false,
        set,
        root: "t1".into(),
        exec: Arc::new(move |spec, job, _h, _on| {
            let what = job.text.lines().find_map(|x| x.strip_prefix("ZADANIE: ")).unwrap_or("PLAN").to_string();
            l.lock().unwrap().push((spec.label(), what));
            f(&spec.label(), &job.text)
        }),
    };
    (c, log)
}

fn go(live: &Live, c: &Ctx) -> State {
    let (tx, _rx) = channel();
    run(live, c, &tx, &RunHandle::default());
    live.get()
}

fn plan(tasks: Value, criteria: Value) -> String {
    format!("Oto plan:\n```json\n{}\n```", json!({"summary": "s", "run": "sh app.sh", "tasks": tasks, "criteria": criteria}))
}

fn t(id: &str, deps: &[&str], files: &[&str]) -> Value {
    json!({"id": id, "title": id, "stage": "Backend", "desc": "zrob", "deps": deps, "files": files})
}

fn parse(tasks: Value) -> Result<Vec<Task>, String> {
    from_reply::<Plan>(&plan(tasks, json!([{"text": "ok", "cmd": "test -f a"}]))).and_then(accept_plan).map(|x| x.0)
}

/// Zwykle odpowiedzi: plan, README i pusta recenzja; reszta przez `f`.
fn usual(app: PathBuf, p: String, f: impl Fn(&str, &str) -> Result<String, String> + Send + Sync + 'static) -> impl Fn(&str, &str) -> Result<String, String> + Send + Sync + 'static {
    move |e, text| {
        if text.contains("ANALIZA WYMAGAŃ") {
            return Ok(p.clone());
        }
        if text.contains("ZADANIE: README") {
            std::fs::write(app.join("README.md"), "# Licznik\nUruchom: sh app.sh").unwrap();
            return Ok("README gotowe".into());
        }
        if text.contains("ZADANIE: RECENZJA") {
            return Ok("Jest dobrze.\n```json\n{\"problems\": [], \"criteria\": []}\n```".into());
        }
        f(e, text)
    }
}

fn names(log: &Log) -> Vec<String> {
    log.lock().unwrap().iter().map(|x| x.1.clone()).collect()
}

#[test]
fn plan_is_validated_by_program() {
    let ok = parse(json!([t("a", &[], &["a"]), t("b", &["a"], &["b"])])).unwrap();
    assert_eq!((ok[1].level, ok[1].stage.as_str(), ok[1].status.as_str()), (2, "Backend", "pending"));
    let err = |v| parse(v).unwrap_err();
    assert!(err(json!([t("a", &["c"], &[]), t("b", &["a"], &[]), t("c", &["b"], &[])])).contains("cykl: a, b, c"));
    assert!(err(json!([t("a", &["a"], &[])])).contains("cykl"));
    assert!(err(json!([t("a", &["brak"], &[])])).contains("nieistniejącego „brak”"));
    assert!(err(json!([t("a", &[], &[]), t("a", &[], &[])])).contains("powtórzone id"));
    assert!(err(json!([t("recenzja", &[], &[])])).contains("zajęta"));
    assert!(err(json!([t("a", &[], &["../x"])])).contains("poza projektem"));
    assert!(err(json!([])).contains("nie ma zadań"));
    let many: Vec<Value> = (0..41).map(|i| t(&format!("z{i}"), &[], &[])).collect();
    assert!(err(json!(many)).contains("za dużo zadań: 41"));
    let crit = |c| from_reply::<Plan>(&plan(json!([t("a", &[], &[])]), c)).and_then(accept_plan).unwrap_err();
    assert!(crit(json!([{"text": "ładnie", "cmd": ""}])).contains("żadne kryterium"));
    assert!(crit(json!([{"text": "x", "cmd": "npm test || true"}])).contains("niczego nie sprawdza"));
    assert!(crit(json!([{"text": "x", "cmd": "git push origin main"}])).contains("git push"));
    assert!(from_reply::<Plan>("bez planu").is_err());
}

#[test]
fn weak_and_publishing_commands_are_recognised() {
    for c in ["true", "npm test; echo ok", "npm test || true", "echo ok", "npm test | tail -5", "npm test\ntrue"] {
        assert!(proves_nothing(c), "{c}");
    }
    for c in ["npm test", "npm test && echo ok", "sh a.sh | grep -q 3", "test -f a"] {
        assert!(!proves_nothing(c), "{c}");
    }
    for c in ["git push", "cd x && git -C . push origin", "npm run build; npx vercel --prod", "A=1 sudo rm x", "cargo publish --dry-run", "if true; then docker push a; fi"] {
        assert!(publishes(c).is_some(), "{c}");
    }
    for c in ["git status", "npm test", "cat > README.md <<'EOF'\ngit push\nssh host\nEOF\nls", "echo push", "npm run deploy-check"] {
        assert_eq!(publishes(c), None, "{c}");
    }
    assert!(publishes("bash <<EOF\ngit push\nEOF").is_some());
}

#[test]
fn opencode_gets_the_same_bans_after_user_rules() {
    let v = |own: Option<&str>| serde_json::from_str::<Value>(&deny_config(own)).unwrap();
    let c = v(None);
    for r in ["git push*", "git -* push*", "npx vercel *", "sudo *", "cargo publish*"] {
        assert_eq!(c["permission"]["bash"][r], "deny", "{r}");
    }
    assert!(c["permission"]["bash"].get("git status*").is_none());
    let c = v(Some(r#"{"model":"a/b","permission":{"edit":"ask","bash":{"git push*":"allow","sudo apt*":"allow","ls*":"allow"}}}"#));
    assert_eq!((c["model"].as_str(), c["permission"]["edit"].as_str()), (Some("a/b"), Some("ask")));
    assert_eq!((c["permission"]["bash"]["git push*"].as_str(), c["permission"]["bash"]["ls*"].as_str()), (Some("deny"), Some("allow")));
    assert!(c["permission"]["bash"].get("sudo apt*").is_none());
    for own in ["{zle", r#"{"permission":"allow"}"#, r#"{"permission":{"bash":"allow"}}"#, "[]"] {
        assert_eq!(v(Some(own))["permission"]["bash"]["git push*"], "deny", "{own}");
    }
    assert_eq!(v(Some(r#"{"permission":{"bash":"allow"}}"#))["permission"]["bash"]["*"], "allow");
}

#[test]
fn file_clashes_and_dependencies_decide_what_runs() {
    let v = |x: &[&str]| x.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    assert!(clash(&v(&["src/a.js"]), &v(&["./src/a.js"])) && clash(&v(&["src/**"]), &v(&["src/a.js"])) && clash(&v(&["src"]), &v(&["src/b/c.js"])));
    assert!(!clash(&v(&["src/a.js"]), &v(&["src/ab.js", "srcs/a.js"])));
    let mut s = State::new("x", "/tmp");
    s.tasks = parse(json!([t("a", &[], &["src/a"]), t("b", &[], &["src"]), t("c", &[], &["lib"]), t("d", &["a"], &["x"]), t("e", &[], &[])])).unwrap();
    let mut next = |st: Option<(&str, &str)>| {
        if let Some((id, x)) = st {
            s.task(id).status = x.into();
        }
        s.ready().map(|i| s.tasks[i].id.clone())
    };
    assert_eq!(next(None).as_deref(), Some("a"));
    assert_eq!(next(Some(("a", "running"))).as_deref(), Some("c"), "b koliduje z a");
    assert_eq!(next(Some(("c", "running"))), None, "d czeka na a, e bez plików idzie samo");
    assert_eq!(next(Some(("a", "completed"))).as_deref(), Some("b"));
    assert_eq!(next(Some(("b", "running"))).as_deref(), Some("d"));
    next(Some(("b", "completed")));
    next(Some(("c", "completed")));
    assert_eq!(next(Some(("d", "completed"))).as_deref(), Some("e"));
}

/// Od celu do raportu: slaby model psuje test, wyzszy poziom naprawia, najmocniejszy konczy.
#[test]
fn whole_mission_with_failure_and_escalation() {
    let d = Dir::new("calosc");
    let app = d.app();
    let p = plan(
        json!([
            {"id": "a", "title": "rdzen", "stage": "Architektura", "desc": "x", "deps": [], "files": ["app.sh"], "level": 1, "check": ["test \"$(sh app.sh)\" = 3"]},
            {"id": "b", "title": "test", "stage": "Testy", "desc": "x", "deps": ["a"], "files": ["test.sh"], "level": 1}]),
        json!([{"text": "Testy przechodzą", "cmd": "sh test.sh"}, {"text": "Wygląd jest czytelny", "cmd": ""}]),
    );
    let a2 = app.clone();
    let (c, log) = ctx(&["x/m-free", "qwen", "gemini", "claude"], usual(app.clone(), p, move |e, text| {
        if text.contains("ZADANIE: rdzen") {
            // slaby model klamie, ze gotowe
            std::fs::write(a2.join("app.sh"), if e == "x/m-free" { "echo 2" } else { "echo 3" }).unwrap();
            assert_eq!(text.contains("POPRZEDNIA PRÓBA (x/m-free)"), e == "qwen", "{e}: {text}");
        } else {
            std::fs::write(a2.join("test.sh"), "test \"$(sh app.sh)\" = 3").unwrap();
        }
        Ok("GOTOWE, wszystko działa!".into())
    }));
    let live = d.live();
    let s = go(&live, &c);
    assert_eq!((s.status.as_str(), s.progress(), s.errors()), ("done", (7, 7), 0), "{s:#?}");
    let calls: Vec<(String, String)> = log.lock().unwrap().clone();
    let calls: Vec<(&str, &str)> = calls.iter().map(|x| (x.0.as_str(), x.1.as_str())).collect();
    assert_eq!(calls, [("x/m-free", "PLAN"), ("x/m-free", "rdzen"), ("qwen", "rdzen"), ("x/m-free", "test"), ("claude", "RECENZJA I POPRAWKI"), ("claude", "README i wykończenie")]);
    let r = std::fs::read_to_string(app.join(".octocode/raport-misji.md")).unwrap();
    assert!(r.contains("Stan: gotowa i sprawdzona") && r.contains("- [x] Testy przechodzą: przeszło, kod 0") && r.contains("Tego OctoCode nie sprawdził") && r.contains("- Wygląd jest czytelny"), "{r}");
    assert!(r.contains("x/m-free · Podstawa: `test") && r.contains("Misja niczego nie opublikowała"), "{r}");
    let v = view(&live, 8);
    assert_eq!((v["percent"].as_u64(), v["max"].as_u64()), (Some(100), Some(8)));
    let st: Vec<&str> = v["stages"].as_array().unwrap().iter().map(|x| x["name"].as_str().unwrap()).collect();
    assert_eq!(st, ["Analiza wymagań", "Architektura", "Testy", "Recenzja", "Dokumentacja", "Odbiór"], "tylko etapy z zadaniami");
}

#[test]
fn lying_model_never_gets_done_and_limits_stop_the_mission() {
    let d = Dir::new("klamca");
    let p = plan(json!([t("a", &[], &["a"])]), json!([{"text": "test", "cmd": "test -f nigdy"}]));
    let app = d.app();
    let (c, log) = ctx(&["x/m-free", "claude"], usual(d.app(), p, move |_, _| {
        std::fs::write(app.join("a"), "").unwrap();
        Ok("Gotowe w 100%, wszystkie testy zielone".into())
    }));
    let live = d.live();
    let s = go(&live, &c);
    assert_eq!(s.status, "blocked", "{s:#?}");
    assert!(s.reason.contains("nie przeszło sprawdzenia mimo 3 prób") && s.errors() > 0, "{}", s.reason);
    assert_eq!(names(&log).iter().filter(|n| n.starts_with("Naprawa")).count(), 3, "limit prób");
    assert!(report(&s, false).contains("nie przeszło, kod 1"));
    // wznowienie daje nowa pule, ale nadal nie "gotowe"
    let s = go(&live, &c);
    assert_eq!(s.status, "blocked");
    // nieistniejace pliki tez nie przechodza
    let d = Dir::new("pliki");
    let p = plan(json!([t("a", &[], &["brak.txt"])]), json!([{"text": "test", "cmd": "test -d ."}]));
    let (c, _) = ctx(&["qwen"], usual(d.app(), p, |_, _| Ok("Gotowe".into())));
    let s = go(&d.live(), &c);
    assert!(s.tasks.iter().any(|t| t.error.contains("Nie powstał żaden")), "{s:#?}");
}

#[test]
fn engine_limit_moves_work_and_single_engine_is_enough() {
    let d = Dir::new("limit");
    let p = plan(json!([t("a", &[], &["a"])]), json!([{"text": "plik", "cmd": "test -f a"}]));
    let app = d.app();
    let make = move |p: String, app: PathBuf| {
        let a2 = app.clone();
        usual(app, p, move |_, _| {
            std::fs::write(a2.join("a"), "").unwrap();
            Ok("ok".into())
        })
    };
    let ok = make(p.clone(), app.clone());
    let (c, log) = ctx(&["x/one-free", "x/two-free", "claude"], move |e, t| if e == "x/one-free" { Err("Free usage limit reached".into()) } else { ok(e, t) });
    let s = go(&d.live(), &c);
    assert_eq!(s.status, "done", "{s:#?}");
    let first: Vec<String> = log.lock().unwrap().iter().take(3).map(|x| x.0.clone()).collect();
    assert_eq!(first, ["x/one-free", "x/two-free", "claude"], "limit: drugi silnik z tego samego poziomu; pusty poziom zadania: następny wyższy");
    assert!(s.notes.iter().any(|n| n.starts_with("x/one-free: wyłączony")));
    // jeden silnik robi wszystko
    let d = Dir::new("jeden");
    let (c, _) = ctx(&["qwen"], make(p, d.app()));
    assert_eq!(go(&d.live(), &c).status, "done");
    // wszystkie silniki padly: pauza z powodem, praca zostaje
    let d = Dir::new("zero");
    let (c, log) = ctx(&["qwen", "claude"], |_, _| Err("socket hang up".into()));
    let s = go(&d.live(), &c);
    assert_eq!((s.status.as_str(), s.tasks[0].status.as_str(), log.lock().unwrap().len()), ("paused", "pending", 4));
    assert!(s.reason.contains("Żaden silnik"));
}

#[test]
fn bad_plan_goes_to_better_engine() {
    let d = Dir::new("plan");
    let good = plan(json!([t("a", &[], &["a"])]), json!([{"text": "plik", "cmd": "test -d ."}]));
    let ok = usual(d.app(), good, |_, _| Ok("ok".into()));
    let (mut c, log) = ctx(&["x/m-free", "claude"], move |e, t| {
        if e == "x/m-free" { Ok(plan(json!([{"id": "a", "title": "a", "deps": ["a"]}]), json!([]))) } else { ok(e, t) }
    });
    c.plan_only = true;
    let s = go(&d.live(), &c);
    assert_eq!((s.status.as_str(), log.lock().unwrap().len(), s.progress()), ("planned", 2, (1, 6)), "{s:#?}");
    assert!(s.tasks[0].history[0].result.contains("Plan odrzucony"));
    assert!(std::fs::read_dir(d.app()).unwrap().next().is_none(), "sam plan niczego nie tworzy");
}

#[test]
fn pause_stop_and_resume_after_restart() {
    let d = Dir::new("pauza");
    let p = plan(json!([t("a", &[], &["a"]), t("b", &["a"], &["b"])]), json!([{"text": "pliki", "cmd": "test -f a && test -f b"}]));
    let app = d.app();
    let live = d.live();
    let (seen, l2) = (Arc::new(AtomicUsize::new(0)), live.clone());
    let n = seen.clone();
    let (c, _) = ctx(&["qwen"], usual(d.app(), p, move |_, text| {
        // pauza w trakcie pierwszego zadania: ono sie konczy, nastepne nie rusza
        if n.fetch_add(1, Ordering::SeqCst) == 0 {
            l2.pause.store(true, Ordering::SeqCst);
            assert_eq!(view(&l2, 4)["status"], "pausing");
        }
        std::fs::write(app.join(if text.contains("ZADANIE: a") { "a" } else { "b" }), "").unwrap();
        Ok("ok".into())
    }));
    let s = go(&live, &c);
    let st = |s: &State, id: &str| s.tasks.iter().find(|t| t.id == id).unwrap().status.clone();
    assert_eq!((s.status.as_str(), st(&s, "a").as_str(), st(&s, "b").as_str(), seen.load(Ordering::SeqCst)), ("paused", "completed", "pending", 1));
    // zamkniecie programu w trakcie: na dysku "running"
    live.change(|s| {
        s.status = "running".into();
        s.task("b").status = "running".into();
    });
    let back = Live::load(d.0.join("stan/misja.json")).unwrap();
    let s = back.get();
    assert_eq!((s.status.as_str(), st(&s, "b").as_str()), ("paused", "pending"), "po restarcie sama nie rusza");
    assert!(s.reason.contains("zamknięto"));
    // stop przerywa komende sprawdzajaca i zwraca zadanie do kolejki
    let h = RunHandle::default();
    let (h2, slow) = (h.clone(), back.clone());
    slow.change(|s| s.criteria[0].cmd = "sleep 30 && test -f a".into());
    let (tx, _rx) = channel();
    let started = Instant::now();
    let w = std::thread::spawn(move || {
        while h2.commands.lock().unwrap().is_empty() {
            std::thread::sleep(Duration::from_millis(20));
        }
        h2.stop();
    });
    run(&back, &c, &tx, &h);
    w.join().unwrap();
    let s = back.get();
    assert_eq!((s.status.as_str(), st(&s, "sprawdzenie").as_str()), ("stopped", "pending"));
    assert!(started.elapsed() < Duration::from_secs(10), "przerwane, nie doczekane");
    back.change(|s| s.criteria[0].cmd = "test -f a && test -f b".into());
    assert_eq!(go(&back, &c).status, "done");
}

#[test]
fn review_adds_criteria_and_repairs_and_timeout_is_a_failure() {
    let d = Dir::new("recenzja");
    let app = d.app();
    let p = plan(json!([t("a", &[], &["a"])]), json!([{"text": "plik", "cmd": "test -f a"}]));
    let ok = usual(d.app(), p, {
        let app = app.clone();
        move |_, text| {
            std::fs::write(app.join(if text.contains("Naprawa uwag") { "log" } else { "a" }), "").unwrap();
            Ok("ok".into())
        }
    });
    let (mut c, log) = ctx(&["claude"], move |e, t| {
        if t.contains("ZADANIE: RECENZJA") {
            return Ok("```json\n{\"problems\": [\"brak logu\"], \"criteria\": [{\"text\": \"log\", \"cmd\": \"test -f log\"}, {\"text\": \"zle\", \"cmd\": \"git push\"}]}\n```".into());
        }
        ok(e, t)
    });
    let s = go(&d.live(), &c);
    assert_eq!(s.status, "done", "{s:#?}");
    assert!(names(&log).contains(&"Naprawa uwag z recenzji".to_string()));
    assert_eq!(s.criteria.iter().map(|c| c.text.as_str()).collect::<Vec<_>>(), ["plik", "README z instrukcją uruchomienia", "log"]);
    c.set.secs = 1;
    let r = run_check("sleep 20", &app, &c, &RunHandle::default());
    assert!(matches!(&r, Check::Fail(None, o) if o.contains("limit 1 s")), "{r:?}");
    // zgoda: bez decyzji komenda czeka, odmowa oznacza brak dowodu, a nie sukces
    c.approve = true;
    let h = RunHandle::default();
    let h2 = h.clone();
    let w = std::thread::spawn(move || {
        while h2.waiting.lock().unwrap().is_none() {
            std::thread::sleep(Duration::from_millis(20));
        }
        h2.approval.store(2, Ordering::SeqCst);
    });
    assert_eq!(run_check("touch nie", &app, &c, &h), Check::Skipped);
    w.join().unwrap();
    assert!(!app.join("nie").exists());
}

#[test]
fn home_and_root_are_refused() {
    let home = PathBuf::from(std::env::var("HOME").unwrap());
    for d in [Path::new("/"), &home, home.parent().unwrap()] {
        assert!(allowed(d).is_err(), "{d:?}");
    }
    let d = Dir::new("ok");
    assert!(allowed(&d.app()).is_ok());
    assert!(allowed(&d.0.join("brak")).is_err());
}

/// Pliki projektu bez raportow misji: (nazwa, tresc).
fn files(app: &Path) -> Vec<(String, String)> {
    let mut v: Vec<(String, String)> = std::fs::read_dir(app).unwrap().flatten().filter(|e| e.path().is_file()).map(|e| (e.file_name().to_string_lossy().into(), std::fs::read_to_string(e.path()).unwrap())).collect();
    v.sort();
    v
}

#[test]
fn undo_returns_files_and_queue_and_can_be_undone() {
    let d = Dir::new("cofanie");
    let app = d.app();
    std::fs::write(app.join("moje.txt"), "uzytkownik").unwrap();
    let p = plan(json!([t("a", &[], &["a"]), t("b", &["a"], &["b"])]), json!([{"text": "pliki", "cmd": "grep -q dobre b"}]));
    let a2 = app.clone();
    let (c, log) = ctx(&["x/one-pro", "x/two-pro"], usual(app.clone(), p, move |e, text| {
        let f = if text.contains("ZADANIE: a") { "a" } else { "b" };
        std::fs::write(a2.join(f), if text.contains("Naprawa") { "dobre" } else { e }).unwrap();
        std::fs::write(a2.join("moje.txt"), "nadpisane").unwrap();
        Ok("ok".into())
    }));
    let live = d.live();
    let s = go(&live, &c);
    assert_eq!((s.status.as_str(), s.progress(), s.notes.len()), ("done", (8, 8), 0), "{s:#?}");
    let with: Vec<&str> = s.tasks.iter().filter(|t| !t.point.id.is_empty()).map(|t| t.id.as_str()).collect();
    assert_eq!(with, ["a", "b", "naprawa-1", "recenzja", "dokumentacja"], "punkt tylko przed zadaniem, ktore moze pisac");
    let (end, end_state) = (files(&app), s.clone());
    let v = view(&live, 4);
    assert_eq!(v["tasks"][2]["undo"], json!({"back": ["b", "Kryteria ukończenia po budowie", "Recenzja i poprawki całości", "README i wykończenie", "Odbiór: wszystkie kryteria od nowa"], "gone": 1, "repos": []}));
    assert!(v["tasks"][0]["undo"].is_null() && v["undone"].is_null());
    // przed zadaniem b
    std::fs::write(app.join("dopisane.txt"), "przez uzytkownika po misji").unwrap();
    let said = live.restore(Some("b")).unwrap();
    assert!(said.contains("„b”: pliki przywrócone 0, usunięte 3"), "{said}");
    assert_eq!(files(&app), [("a".to_string(), "x/one-pro".to_string()), ("moje.txt".into(), "nadpisane".into())]);
    let s = live.get();
    let st = |s: &State| s.tasks.iter().map(|t| format!("{}:{}", t.id, t.status)).collect::<Vec<_>>();
    assert_eq!(st(&s), ["plan:completed", "a:completed", "b:pending", "sprawdzenie:pending", "recenzja:pending", "dokumentacja:pending", "odbior:pending"]);
    assert_eq!((s.status.as_str(), s.repairs, s.criteria.iter().all(|c| c.state.is_empty()), s.reason.contains("„b”")), ("paused", 0, true, true));
    // stan przezywa ponowne uruchomienie programu, a cofniecie wraca co do pliku
    let live = Live::load(d.0.join("stan/misja.json")).unwrap();
    assert_eq!(view(&live, 4)["undone"], "b");
    live.restore(None).unwrap();
    let s = live.get();
    assert_eq!((s.status.as_str(), &s.tasks, &s.criteria), ("done", &end_state.tasks, &end_state.criteria));
    std::fs::remove_file(app.join("dopisane.txt")).unwrap();
    assert_eq!(files(&app), end);
    // przed pierwszym zadaniem, potem misja robi to od nowa innym silnikiem
    live.restore(Some("a")).unwrap();
    assert_eq!(files(&app), [("moje.txt".to_string(), "uzytkownik".to_string())]);
    log.lock().unwrap().clear();
    let s = go(&live, &c);
    assert_eq!(s.status, "done", "{s:#?}");
    assert_eq!(log.lock().unwrap()[0], ("x/two-pro".to_string(), "a".to_string()));
    assert_eq!(s.tasks[1].history.iter().map(|h| h.result.as_str()).collect::<Vec<_>>(), ["ok, potem cofnięte", "ok"]);
    assert!(live.restore(Some("sprawdzenie")).unwrap_err().contains("nie ma punktu"));
    assert!(live.restore(Some("brak")).is_err());
}

#[test]
fn every_undo_can_be_reversed_step_by_step() {
    let d = Dir::new("kroki");
    let app = d.app();
    let p = plan(json!([t("a", &[], &["a"]), t("b", &["a"], &["b"]), t("c", &["b"], &["c"])]), json!([{"text": "plik", "cmd": "test -f c"}]));
    let a2 = app.clone();
    let (c, _) = ctx(&["qwen"], usual(app.clone(), p, move |_, text| {
        let f = ["a", "b", "c"].into_iter().find(|f| text.contains(&format!("ZADANIE: {f}\n"))).unwrap();
        std::fs::write(a2.join(f), f).unwrap();
        Ok("ok".into())
    }));
    let live = d.live();
    assert_eq!(go(&live, &c).status, "done");
    let mine = |t: &str| std::fs::write(app.join("moje.txt"), t).unwrap();
    let all = |l: &Live| {
        let s = l.get();
        (files(&app), s.status, s.tasks, s.criteria)
    };
    // miedzy cofnieciami uzytkownik pisze dalej
    mine("po misji");
    let first = all(&live);
    live.restore(Some("c")).unwrap();
    mine("po pierwszym cofnięciu");
    let second = all(&live);
    assert_eq!(second.0.iter().map(|f| f.0.as_str()).collect::<Vec<_>>(), ["a", "b", "moje.txt"]);
    live.restore(Some("a")).unwrap();
    assert!(files(&app).is_empty());
    mine("po drugim cofnięciu");
    let third = all(&live);
    // kolejnosc przezywa ponowne uruchomienie programu
    let live = Live::load(d.0.join("stan/misja.json")).unwrap();
    assert_eq!(view(&live, 4)["undone"], "a");
    live.restore(None).unwrap();
    assert_eq!(all(&live), second);
    assert_eq!(view(&live, 4)["undone"], "c");
    live.restore(None).unwrap();
    assert_eq!(all(&live), first);
    // samo odwrocenie tez niczego nie gubi
    live.restore(None).unwrap();
    assert_eq!(all(&live), third);
}

#[test]
fn undo_names_folders_with_their_own_git() {
    let d = Dir::new("osobne");
    let app = d.app();
    let repo = |app: &Path, name: &str| {
        std::fs::create_dir_all(app.join(name)).unwrap();
        assert!(Command::new("git").args(["init", "-q", name]).current_dir(app).status().unwrap().success());
        std::fs::write(app.join(name).join("x"), "przed").unwrap();
    };
    repo(&app, "stare");
    repo(&app, "kasowane");
    let p = plan(json!([t("a", &[], &["a"])]), json!([{"text": "plik", "cmd": "test -f a"}]));
    let a2 = app.clone();
    let (c, _) = ctx(&["qwen"], usual(app.clone(), p, move |_, _| {
        std::fs::write(a2.join("a"), "").unwrap();
        std::fs::write(a2.join("stare/x"), "po").unwrap();
        std::fs::remove_dir_all(a2.join("kasowane")).unwrap();
        repo(&a2, "nowe");
        Ok("ok".into())
    }));
    let live = d.live();
    assert_eq!(go(&live, &c).status, "done");
    // przed potwierdzeniem: takze to, czego juz nie ma, bo cofniecie tego nie odda
    assert_eq!(view(&live, 4)["tasks"][1]["undo"]["repos"], json!(["kasowane", "nowe", "stare"]));
    let said = live.restore(Some("a")).unwrap();
    assert!(said.contains("z osobnych repozytoriów") && said.contains(": kasowane, nowe, stare."), "{said}");
    assert!(!app.join("a").exists() && !app.join("kasowane").exists());
    assert_eq!((std::fs::read_to_string(app.join("stare/x")).unwrap(), app.join("nowe/x").exists()), ("po".into(), true));
    let v = view(&live, 4);
    assert_eq!((&v["undone_repos"], v["notes"].as_array().unwrap().len()), (&json!(["nowe", "stare"]), 1), "{v}");
    let said = live.restore(None).unwrap();
    assert!(said.contains(": nowe, stare.") && app.join("a").exists(), "{said}");
}

#[test]
fn mission_that_stopped_by_itself_is_marked() {
    // znacznik z zapisanego stanu, ten sam dostaja pluginy
    let stuck = |s: &State| (s.status.clone(), json!(s)["stuck"].clone());
    let d = Dir::new("sama");
    let (c, _) = ctx(&["qwen"], |_, _| Err("Free usage limit reached".into()));
    let live = d.live();
    assert_eq!(stuck(&go(&live, &c)), ("paused".into(), json!(true)));
    live.change(|s| s.look = Some(Look { source: "/brak.png".into(), ..Default::default() }));
    let mut s = go(&live, &c);
    assert!(s.reason.contains("przygotować wzoru"), "{}", s.reason);
    assert_eq!(stuck(&s), ("paused".into(), json!(true)));
    s.rewind(State::new("", ""), "a");
    assert_eq!(stuck(&s), ("paused".into(), json!(false)), "cofnięcie to decyzja użytkownika");
    // pauza i zatrzymanie przez uzytkownika
    live.change(|s| s.look = None);
    live.pause.store(true, Ordering::SeqCst);
    assert_eq!(stuck(&go(&live, &c)), ("paused".into(), json!(false)));
    let h = RunHandle::default();
    h.stop();
    run(&live, &c, &channel().0, &h);
    assert_eq!(stuck(&live.get()), ("stopped".into(), json!(false)));
}

#[test]
fn undo_requeues_work_that_was_unfinished_at_that_moment() {
    let d = Dir::new("rownolegle");
    let app = d.app();
    let p = plan(json!([t("a", &[], &["a"]), t("b", &[], &["b"])]), json!([{"text": "pliki", "cmd": "test -f a && test -f b"}]));
    let (a2, started) = (app.clone(), Arc::new(AtomicUsize::new(0)));
    let (c, _) = ctx(&["qwen", "kimi"], usual(app.clone(), p, move |_, text| {
        let a = text.contains("ZADANIE: a");
        if a {
            std::fs::write(a2.join("a"), "polowa").unwrap();
        }
        // a konczy dopiero, gdy b juz ruszylo
        started.fetch_add(1, Ordering::SeqCst);
        while started.load(Ordering::SeqCst) < 2 {
            std::thread::sleep(Duration::from_millis(10));
        }
        std::fs::write(a2.join(if a { "a" } else { "b" }), "cale").unwrap();
        Ok("ok".into())
    }));
    let live = d.live();
    assert_eq!(go(&live, &c).status, "done");
    let v = view(&live, 4);
    assert_eq!(v["tasks"][2]["undo"]["back"].as_array().unwrap()[..2], [json!("a"), json!("b")], "potwierdzenie wymienia oba");
    live.restore(Some("b")).unwrap();
    let s = live.get();
    assert_eq!((s.tasks[1].status.as_str(), s.tasks[2].status.as_str()), ("pending", "pending"));
    assert!(!app.join("b").exists());
}

#[test]
fn mission_goes_on_without_a_point() {
    let d = Dir::new("bezpunktu");
    let app = d.app();
    std::fs::create_dir_all(d.0.join("stan")).unwrap();
    std::fs::write(d.0.join("stan/misja.punkty"), "plik zamiast katalogu").unwrap();
    let p = plan(json!([t("a", &[], &["a"])]), json!([{"text": "plik", "cmd": "test -f a"}]));
    let (c, _) = ctx(&["qwen"], usual(d.app(), p, move |_, _| {
        std::fs::write(app.join("a"), "").unwrap();
        Ok("ok".into())
    }));
    let live = d.live();
    let s = go(&live, &c);
    assert_eq!((s.status.as_str(), s.notes.len()), ("done", 1), "{s:#?}");
    assert!(s.notes[0].starts_with("Bez punktu przywracania: ") && view(&live, 4)["tasks"][1]["undo"].is_null(), "{:?}", s.notes);
    assert!(live.restore(Some("a")).is_err());
}

#[test]
fn board_counts_only_checked_work() {
    let d = Dir::new("ranking");
    let app = d.app();
    let p = plan(
        json!([
            {"id": "a", "title": "a", "stage": "Backend", "desc": "x", "deps": [], "files": ["a"], "level": 1, "check": ["grep -q dobre a"]},
            {"id": "b", "title": "b", "stage": "Backend", "desc": "x", "deps": ["a"], "files": ["b"], "level": 1},
            {"id": "c", "title": "c", "stage": "Backend", "desc": "x", "deps": ["b"], "files": ["c"], "level": 1, "check": ["test -f c"]}]),
        json!([{"text": "plik", "cmd": "test -f a"}]),
    );
    let limit = AtomicUsize::new(0);
    let (c, _) = ctx(&["x/m-free", "qwen", "claude"], usual(app.clone(), p, move |e, text| {
        let f = ["a", "b", "c"].into_iter().find(|x| text.contains(&format!("ZADANIE: {x}\n"))).unwrap();
        if f == "c" && limit.fetch_add(1, Ordering::SeqCst) == 0 {
            return Err("timeout".into());
        }
        std::fs::write(app.join(f), if e == "qwen" { "dobre" } else { "zle" }).unwrap();
        Ok("wszystko gotowe".into())
    }));
    let s = go(&d.live(), &c);
    assert_eq!(s.status, "done", "{s:#?}");
    let t = c.board.table();
    let n = |e: &str, l: usize| t.get(e).and_then(|x| x.get(&l)).map_or((0, 0, 0, 0), |s| (s.first, s.fixed, s.failed, s.crashes));
    // plan i c za pierwszym razem, a nieudane, awaria przy c; b bez sprawdzenia sie nie liczy
    assert_eq!((n("x/m-free", 1), n("qwen", 2)), ((2, 0, 1, 1), (0, 1, 0, 0)), "{t:?}");
    assert_eq!(t.get("claude"), None, "recenzja i README nie podnosza oceny");
    // odmowa uzytkownika: ani zaliczone, ani nieudane
    let done = |checks: &[&str]| Task { check: checks.iter().map(|c| c.to_string()).collect(), ..Default::default() };
    assert_eq!((mark(&done(&["x"]), &Out::Done(String::new(), false)), mark(&done(&[]), &Out::Cancelled)), (None, None));
    let d = Dir::new("odmowa");
    let (app, p) = (d.app(), plan(json!([{"id": "a", "title": "a", "stage": "Backend", "desc": "x", "files": ["a"], "level": 1, "check": ["test -f a"]}]), json!([{"text": "x", "cmd": "test -f a"}])));
    let answer = usual(app.clone(), p, move |_, _| {
        std::fs::write(app.join("a"), "").unwrap();
        Ok("ok".into())
    });
    let (mut c, _) = ctx(&["x/m-free"], |_, _| Ok(String::new()));
    c.exec = Arc::new(move |spec, job, _h, on| {
        if job.text.contains("ZADANIE: a") {
            on(Engine::Tool { id: "1".into(), name: "bash".into(), status: "error".into(), input: json!({"command": "ls"}), output: web::REFUSED.into() });
        }
        answer(&spec.label(), &job.text)
    });
    assert_eq!(go(&d.live(), &c).status, "done");
    let s = c.board.table()["x/m-free"][&1];
    assert_eq!((s.first, s.failed), (1, 0), "sam plan");
}

#[test]
fn picture_is_compared_and_repaired_at_most_three_times() {
    // (czy ktos widzi obrazy, ile razy ocena znajduje roznice) -> (rundy, sedzia, uwaga)
    for (eyes, bad, rounds, judge, note) in [(true, 1, 1, "x/m-free", ""), (true, 9, 3, "x/m-free", "Po 3 rundach"), (false, 0, 0, "", "żaden dostępny model nie widzi")] {
        let d = Dir::new(&format!("wzor-{eyes}-{bad}"));
        let app = d.app();
        let shots = app.join(".octocode/zdjecia");
        std::fs::create_dir_all(&shots).unwrap();
        let mut p: Value = from_reply(&plan(json!([{"id": "a", "title": "a", "stage": "Frontend", "desc": "x", "files": ["index.html"], "level": 1}]), json!([{"text": "plik", "cmd": "test -f index.html"}]))).unwrap();
        p["shot"] = json!({"target": "index.html"});
        let asked = Arc::new(AtomicUsize::new(0));
        let (n, a) = (asked.clone(), app.clone());
        let answer = usual(app.clone(), format!("```json\n{p}\n```"), move |_, _| {
            std::fs::write(a.join("index.html"), "x").unwrap();
            Ok("ok".into())
        });
        let (mut c, _) = ctx(&["x/m-free"], |_, _| Ok(String::new()));
        c.sees = Arc::new(move |_| eyes);
        let sent = Arc::new(Mutex::new(Vec::new()));
        let log = sent.clone();
        c.exec = Arc::new(move |spec, job, _h, _on| {
            if job.text.contains("PORÓWNANIE ZE WZOREM") {
                assert!(job.dry && job.text.contains("40 na 100"));
                log.lock().unwrap().push(("ocena", job.shots.len()));
                let diff: &[&str] = if n.fetch_add(1, Ordering::SeqCst) < bad { &["nagłówek: ma być granatowy"] } else { &[] };
                return Ok(format!("```json\n{}\n```", json!({"sees": true, "differences": diff})));
            }
            if job.text.contains("ZADANIE: Poprawki do wzoru") {
                assert!(job.text.contains("ma być granatowy"));
                log.lock().unwrap().push(("poprawki", job.shots.len()));
            } else if job.text.contains("ANALIZA WYMAGAŃ") {
                assert!(job.text.contains("\"shot\"") && job.text.contains("WZÓR WYGLĄDU"));
                log.lock().unwrap().push(("plan", job.shots.len()));
            }
            answer(&spec.label(), &job.text)
        });
        let count = AtomicUsize::new(1);
        c.camera = Arc::new(move |a, _, _| {
            if a[0] == "--porownaj" {
                return Ok("[PODOBIENSTWO] 40".into());
            }
            let f = shots.join(format!("zdjecie-{}-1.png", count.fetch_add(1, Ordering::SeqCst)));
            std::fs::write(&f, [b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".as_slice(), &1280u32.to_be_bytes(), &800u32.to_be_bytes()].concat()).unwrap();
            Ok(format!("[ZDJECIE] {}", f.display()))
        });
        let live = d.live();
        live.change(|s| s.look = Some(Look { source: "/wzor.png".into(), ..Default::default() }));
        let s = go(&live, &c);
        assert_eq!(s.status, "done", "{s:#?}");
        let l = s.look.clone().unwrap();
        assert_eq!((l.rounds, l.judge.as_str(), l.score, s.repairs), (rounds, judge, Some(40), 0));
        assert!(l.note.contains(note) && l.note.is_empty() == note.is_empty(), "{}", l.note);
        let mut want = vec![("plan", usize::from(eyes))];
        if eyes {
            want.push(("ocena", 2));
            want.extend([("poprawki", 2), ("ocena", 2)].repeat(rounds));
        }
        assert_eq!(*sent.lock().unwrap(), want);
        assert!(report(&s, false).contains("## Zgodność ze wzorem") && report(&s, false).contains("40 na 100"));
    }
}

/// Misja, w ktorej kazda czesc raportu cos zawiera. Slowa modelu i uzytkownika sa po polsku i trafiaja w klucze slownika.
fn full_state() -> State {
    let mut s = State::new("Zbuduj licznik gości", "/tmp/x");
    let task = |id: &str, title: &str, st: usize, status: &str, history: Vec<(usize, &str)>| Task {
        id: id.into(),
        title: title.into(),
        stage: STAGES[st].into(),
        status: status.into(),
        history: history.into_iter().map(|(level, r)| Try { engine: "qwen".into(), level, result: r.into() }).collect(),
        ..Default::default()
    };
    let mut core = task("rdzen", "Testy", 3, "error", vec![(2, "`sh a.sh` → kod 2\nTesty\nZapisano plik"), (3, "`sh a.sh` → bez kodu wyjścia\nczekam\n[przekroczono limit 5 s]"), (4, "silnik: przekroczono czas tury")]);
    core.helpers = [("completed", "pytanie: Testy"), ("error", "subagent: napisz łatkę"), ("cancelled", "pytanie: co dalej"), ("running", "pytanie: jak")]
        .map(|(st, title)| Helper { id: title.into(), engine: "claude".into(), title: title.into(), status: st.into() })
        .to_vec();
    s.tasks[0].status = "completed".into();
    s.tasks[0].history = vec![Try { engine: "x/m-free".into(), level: 1, result: "Plan odrzucony:\nzadanie a: powtórzone id\nplan nie ma zadań".into() }, Try { engine: "x/m-free".into(), level: 1, result: "ok, potem cofnięte".into() }];
    s.tasks.push(core);
    s.tasks.extend(closing(&[], true));
    s.tasks.extend([
        task("naprawa-1", "Naprawa po sprawdzeniu", 6, "running", vec![]),
        task("naprawa-2", "Naprawa uwag z recenzji", 8, "pending", vec![]),
        task("naprawa-3", "Poprawki do wzoru, runda 2", 4, "pending", vec![]),
    ]);
    (s.status, s.reason) = ("blocked".into(), "Zadanie „Testy” nie przeszło sprawdzenia mimo 3 prób.".into());
    (s.summary, s.run) = ("Założenia modelu: jedna strona.".into(), "sh a.sh".into());
    let crit = |text: &str, cmd: &str, state: &str, code: Option<i32>, output: &str| Criterion { text: text.into(), cmd: cmd.into(), state: state.into(), code, output: output.into(), ..Default::default() };
    s.criteria = vec![
        crit("Testy", "sh t.sh", "ok", Some(0), ""),
        crit("Licznik działa", "sh l.sh", "fail", Some(1), "Testy\nZapisano plik"),
        crit("Serwer odpowiada", "sh s.sh", "fail", None, "czekam\n[przekroczono limit 5 s]"),
        crit("Styl", "sh c.sh", "skipped", None, ""),
        crit("Wygląd jest czytelny", "", "", None, ""),
        Criterion { last: true, ..crit("README z instrukcją uruchomienia", README, "", None, "") },
    ];
    let note = "Po 3 rundach poprawek aplikacja nadal różni się od wzoru: Testy".to_string();
    s.look = Some(Look { source: "/wzór.png".into(), pattern: "/w.png".into(), shot: "/z.png".into(), score: Some(40), judge: "gemini".into(), differences: vec!["Testy".into()], rounds: 3, note: note.clone(), ..Default::default() });
    s.notes = vec![
        note,
        "qwen: wyłączony w tym przebiegu (przekroczono czas tury)".into(),
        "Nie udało się pokazać aplikacji: serwer „sh a.sh” nie odpowiada na porcie 3000 po 30 s\nTesty".into(),
        "Recenzent nie podał listy problemów w wymaganym formacie.".into(),
    ];
    s
}

#[test]
fn report_speaks_the_language_of_the_window() {
    let mut s = full_state();
    let pl = report(&s, false);
    let heads = |r: &str| r.lines().filter(|l| l.starts_with('#')).map(String::from).collect::<Vec<_>>();
    assert_eq!(heads(&pl), ["# Raport misji", "## Założenia", "## Uruchomienie", "## Kryteria sprawdzone komendami", "## Tego OctoCode nie sprawdził", "## Zadania", "## Zgodność ze wzorem", "## Uwagi", "## Wydanie"]);
    let en = report(&s, true);
    assert_eq!(heads(&en), ["# Mission report", "## Requirements and decisions", "## How to run it", "## Criteria checked by commands", "## Not checked by OctoCode", "## Tasks", "## Match with the reference", "## Notes", "## Release"]);
    assert_eq!(pl.lines().count(), en.lines().count());
    for x in [
        "**Status: interrupted: needs attention.** The task “Testy” failed its check after 3 attempts.",
        "**Goal:** Zbuduj licznik gości",
        "- [x] Testy: passed, exit code 0. `sh t.sh`",
        "- [ ] Licznik działa: failed, exit code 1. `sh l.sh`\n\n````text\nTesty\nZapisano plik\n````",
        "````text\nczekam\n[time limit of 5 s exceeded]\n````",
        "- [ ] README with start instructions: not checked yet.",
        "- [ ] Backend: Testy (failed)",
        "qwen · Development: `sh a.sh` → exit code 2 Testy Zapisano plik\n",
        "qwen · Hard parts: `sh a.sh` → no exit code czekam [time limit of 5 s exceeded]\n",
        "qwen · Finishing: engine: the turn took too long",
        "x/m-free · Foundation: Plan rejected: task a: duplicate id the plan has no tasks\n",
        "- called claude · question: Testy (answered)",
        "- called claude · subagent: napisz łatkę (error)",
        "- [ ] Tests: Repair after the check (in progress)",
        "- Look judged by: gemini, differences: 1. Fix rounds: 3 of 3.\n  - Testy\n",
        "- After 3 fix rounds the application still differs from the reference: Testy\n",
        "- qwen: turned off for this run (the turn took too long)",
        "- Could not show the application: the server “sh a.sh” does not answer on port 3000 after 30 s\nTesty\n",
    ] {
        assert!(en.contains(x), "brak: {x}\n{en}");
    }
    // po usunieciu cudzych slow nie zostaje zaden polski znak
    let mut own = en;
    for x in ["Zbuduj licznik gości", "Założenia modelu", "Licznik działa", "Wygląd jest czytelny", "napisz łatkę", "/wzór.png"] {
        assert!(own.contains(x) && pl.contains(x), "{x}");
        own = own.replace(x, "");
    }
    let polish = |r: &str| r.chars().find(|c| "ąćęłńóśźżĄĆĘŁŃÓŚŹŻ„".contains(*c));
    assert_eq!(polish(&own), None, "{own}");
    // kazdy stan misji, etap i poziom ma odpowiednik
    for x in ["running", "paused", "stopped", "planned", "blocked", "unverified", "done", ""].map(status_name).iter().chain(&ladder::NAMES).chain(STAGES.iter().filter(|x| !x.ends_with("end"))) {
        assert_ne!(lang::english(x), *x);
    }
    s.look.as_mut().unwrap().judge.clear();
    s.look.as_mut().unwrap().score = None;
    let none = report(&s, true);
    assert!(none.contains("Look judged by: no model. Fix rounds: 3 of 3.") && none.contains("not available. This is a hint"), "{none}");
}
