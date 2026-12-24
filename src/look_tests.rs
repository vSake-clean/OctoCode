use super::*;

struct Dir(PathBuf);
impl Dir {
    fn new(name: &str) -> Self {
        let d = std::env::temp_dir().join(format!("octo-wzor-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join(".octocode/zdjecia")).unwrap();
        Dir(d.canonicalize().unwrap())
    }
    fn png(&self, name: &str, w: u32, h: u32) -> String {
        let p = self.0.join(".octocode/zdjecia").join(name);
        std::fs::write(&p, [b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".as_slice(), &w.to_be_bytes(), &h.to_be_bytes()].concat()).unwrap();
        p.to_string_lossy().into_owned()
    }
}
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn free() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port()
}

#[test]
fn command_splits_path_and_goal() {
    let d = Dir::new("cel");
    for f in ["wzór strony.png", "wzór", "a.html", "notatki.txt"] {
        std::fs::write(d.0.join(f), "x").unwrap();
    }
    let full = |f: &str| d.0.join(f).to_string_lossy().into_owned();
    let ok = |a: &str| split(a, &d.0).unwrap();
    assert_eq!(ok("wzór strony.png  Sklep z butami"), (full("wzór strony.png"), "Sklep z butami".into()));
    assert_eq!(ok("„wzór strony.png” Sklep"), (full("wzór strony.png"), "Sklep".into()));
    assert_eq!(ok("'a.html'"), (full("a.html"), String::new()));
    assert_eq!(ok("https://example.com/a?b=1 Blog"), ("https://example.com/a?b=1".into(), "Blog".into()));
    assert!(split("umowy najmu", &d.0).unwrap_err().contains("nie ma pliku „umowy”"));
    assert!(split("notatki.txt cel", &d.0).unwrap_err().contains("musi być obrazem"));
    assert!(split("\"a.html cel", &d.0).unwrap_err().contains("cudzysłowu"));
    assert!(split("", &d.0).is_err());
}

#[test]
fn only_local_pages_are_photographed() {
    for (t, s) in [("index.html", ""), ("dist/a b.html", ""), ("http://localhost:3000/x?y=1", "npm start"), ("http://127.0.0.1", "x")] {
        assert_eq!(check_target(t, s), Ok(()), "{t}");
    }
    for (t, s) in [("", ""), ("../a.html", ""), ("/etc/passwd", ""), ("--cala", ""), ("file:///etc/passwd", ""), ("https://example.com", "x"), ("http://localhost.example.com:80", "x"), ("http://localhost@example.com", "x"), ("http://localhost:3000", " ")] {
        assert!(check_target(t, s).is_err(), "{t}");
    }
    assert_eq!([window((1280, 800)), window((2880, 1800)), window((1170, 2532)), window((390, 844)), window((1280, 9000)), window((60, 40))], [(1280, 800), (1440, 900), (390, 844), (390, 844), (1280, 3000), (200, 200)]);
}

#[test]
fn server_lives_only_for_the_photo() {
    let d = Dir::new("serwer");
    std::fs::write(d.0.join("index.html"), "<h1>ok</h1>").unwrap();
    let (pattern, photo) = (d.png("zdjecie-91-1.png", 1280, 800), d.png("zdjecie-1-1.png", 1280, 800));
    let port = free();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let (s, p) = (seen.clone(), photo.clone());
    let cam = move |a: &[String], _: &Path, _: &RunHandle| {
        s.lock().unwrap().push((a[0].clone(), a[2].clone(), a[4].clone(), answers(port)));
        Ok(format!("[ZDJECIE] {p}\nObraz: 1280x800"))
    };
    let h = RunHandle::default();
    let look = |target: &str, start: &str| Look { pattern: pattern.clone(), target: target.into(), start: start.into(), ..Default::default() };
    let go = |l: &Look| shoot(l, &d.0, false, &cam, &h, &mut |_| {});
    // serwer w tle, potomek powloki: tez znika
    let url = format!("http://localhost:{port}/index.html");
    let web = look(&url, &format!("python3 -m http.server {port} --bind 127.0.0.1 & wait"));
    assert_eq!(go(&web), Ok(PathBuf::from(&photo)));
    assert!(!answers(port), "serwer zatrzymany po zdjęciu");
    assert_eq!(go(&look("index.html", "")), Ok(PathBuf::from(&photo)));
    assert_eq!(*seen.lock().unwrap(), [(url.clone(), "1280".into(), "800".into(), true), (d.0.join("index.html").to_string_lossy().into_owned(), "1280".into(), "800".into(), false)]);
    // aplikacja do naprawy: serwer pada albo nie ma pliku
    assert!(matches!(go(&look(&url, "echo brak modułu; exit 3")), Err(Miss::Broken(e)) if e.contains("brak modułu")));
    assert!(matches!(go(&look("brak.html", "")), Err(Miss::Broken(e)) if e.contains("brak.html")));
    std::os::unix::fs::symlink("/etc/hostname", d.0.join("zly.html")).unwrap();
    assert!(matches!(go(&look("zly.html", "")), Err(Miss::Broken(_))), "dowiązanie poza projekt");
    // cudzy program na tym porcie zostaje nietkniety
    let other = std::net::TcpListener::bind(("127.0.0.1", port)).unwrap();
    assert!(matches!(go(&web), Err(Miss::Skip(e)) if e.contains("zajęty")));
    drop(other);
    h.cancel.store(true, Ordering::SeqCst);
    assert_eq!(go(&look(&url, "sleep 30")), Err(Miss::Cancelled));
    assert_eq!(seen.lock().unwrap().len(), 2, "bez dodatkowych zdjęć");
}

#[test]
fn closing_the_program_waits_for_live_groups() {
    let d = Dir::new("zamykanie");
    let mut c = Command::new("bash");
    c.args(["-c", "sleep 60 & wait"]);
    let g = Group::spawn(c, &d.0).unwrap();
    let pid = g.child.id();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(400));
        drop(g);
    });
    crate::engine::wait_stopped();
    assert!(!Path::new(&format!("/proc/{pid}")).exists(), "program wyszedł przed zabiciem grupy");
}
