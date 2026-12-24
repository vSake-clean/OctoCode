use super::*;
use serde_json::json;
use std::os::unix::fs::symlink;

struct Dir(PathBuf);
impl Dir {
    fn new(name: &str) -> Self {
        let d = std::env::temp_dir().join(format!("octo-punkty-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join("app")).unwrap();
        Dir(d.canonicalize().unwrap())
    }
    fn app(&self) -> PathBuf {
        self.0.join("app")
    }
    fn store(&self) -> Store {
        Store::new(self.0.join("stan/oc_1.punkty"))
    }
    fn put(&self, p: &str, t: &str) {
        let f = self.app().join(p);
        fs::create_dir_all(f.parent().unwrap()).unwrap();
        fs::write(f, t).unwrap();
    }
    fn get(&self, p: &str) -> Option<String> {
        fs::read_to_string(self.app().join(p)).ok()
    }
    /// Wszystko, co jest w projekcie: sciezka, prawa i tresc albo cel dowiazania.
    fn all(&self) -> All {
        fn walk(d: &Path, out: &mut All) {
            for e in fs::read_dir(d).unwrap().flatten() {
                let (p, m) = (e.path(), e.path().symlink_metadata().unwrap());
                if m.is_dir() {
                    out.push((p.clone(), 0, vec![]));
                    walk(&p, out);
                } else {
                    let data = if m.is_symlink() { fs::read_link(&p).unwrap().as_os_str().as_bytes().to_vec() } else { fs::read(&p).unwrap_or_default() };
                    out.push((p, m.mode(), data));
                }
            }
        }
        let mut v = vec![];
        walk(&self.app(), &mut v);
        v.sort();
        v
    }
    fn git(&self, args: &[&str]) -> String {
        let mut c = git();
        c.current_dir(self.app()).env("HOME", &self.0).args(["-c", "user.name=T", "-c", "user.email=t@example.invalid"]).args(args);
        String::from_utf8(output(c, &AtomicBool::new(false)).unwrap()).unwrap()
    }
}
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

type All = Vec<(PathBuf, u32, Vec<u8>)>;
/// Roznice miedzy stanami, czytelne w komunikacie testu.
fn diff(a: &All, b: &All) -> Vec<String> {
    let only = |x: &All, y: &All, s: &str| x.iter().filter(|e| !y.contains(e)).map(|e| format!("{s} {} {:o} {}", e.0.display(), e.1, show(&e.2[..e.2.len().min(60)]))).collect::<Vec<_>>();
    [only(a, b, "-"), only(b, a, "+")].concat()
}

/// Projekt, w ktorym jest wszystko, co mogloby sprawic klopot.
fn project(d: &Dir) {
    d.put(".gitignore", ".env\n*.log\ndane/\n");
    d.put(".gitattributes", "*.txt text eol=crlf ident\n*.bin filter=brak\n");
    d.put(".env", "KLUCZ=1");
    d.put("dane/baza.db", "baza");
    d.put("node_modules/x/i.js", "paczka");
    d.put(".octocode/memory.md", "pamiec");
    d.put("src/a.js", "stare");
    d.put("src/zostaje.js", "bez zmian");
    d.put("zażółć gęślą jaźń.txt", "$Id$ raz\r\ndwa\ntrzy\r\n");
    d.put("skrypt.sh", "echo 1");
    fs::set_permissions(d.app().join("skrypt.sh"), fs::Permissions::from_mode(0o755)).unwrap();
    d.put("klucz.pem", "tajne");
    fs::set_permissions(d.app().join("klucz.pem"), fs::Permissions::from_mode(0o600)).unwrap();
    d.put("z\nnowa linia i \"cudzyslow\"", "x");
    fs::write(d.app().join(OsStr::from_bytes(b"nie-utf8-\xff\xfe")), [0u8, 255, 10, 13]).unwrap();
    symlink("src/a.js", d.app().join("link")).unwrap();
    fs::create_dir(d.app().join("pusty")).unwrap();
}

/// Zmiany, jakie moze zrobic zadanie misji.
fn mess(d: &Dir) {
    d.put("src/a.js", "nowe");
    d.put("src/nowy plik ą.js", "nowy");
    d.put("lib/gleboko/n.js", "nowy");
    d.put("pusty/juz-nie", "x");
    for f in ["zażółć gęślą jaźń.txt", "klucz.pem", "link", "skrypt.sh"] {
        fs::remove_file(d.app().join(f)).unwrap();
    }
    fs::remove_file(d.app().join(OsStr::from_bytes(b"nie-utf8-\xff\xfe"))).unwrap();
    symlink("/etc/hostname", d.app().join("skrypt.sh")).unwrap();
    d.put("node_modules/y/i.js", "nowa paczka");
    d.put(".env", "KLUCZ=2");
    d.put("src/nowy.log", "log");
}

fn round(git: bool) {
    let d = Dir::new(if git { "git" } else { "bez" });
    project(&d);
    if git {
        d.git(&["init", "-q", "-b", "main"]);
        d.git(&["add", "."]);
        d.git(&["commit", "-qm", "start"]);
        d.put("src/a.js", "w indeksie");
        d.git(&["add", "src/a.js"]);
        d.put("src/a.js", "stare");
        d.put("schowek", "x");
        d.git(&["stash", "push", "-q", "-u", "--", "schowek"]);
    }
    let look = |d: &Dir| {
        if git {
            let raw = |f: &str| fs::read(d.app().join(".git").join(f)).unwrap();
            // status na koncu, bo sam odswieza indeks
            format!("{:?}{:?}{}{}{}", raw("index"), raw("HEAD"), d.git(&["log", "--all", "--oneline"]), d.git(&["stash", "list"]), d.git(&["status", "--porcelain", "-uall", "--ignored"]))
        } else {
            String::new()
        }
    };
    let (s, before, was) = (d.store(), d.all(), look(&d));
    let p = s.save(&d.app(), json!({"a": 1})).unwrap();
    assert_eq!(diff(&before, &d.all()), [""; 0], "sam punkt niczego nie zmienia");
    assert_eq!(was, look(&d), "Git uzytkownika bez zmian");
    assert_eq!(fs::metadata(&s.dir).unwrap().mode() & 0o777, 0o700);
    mess(&d);
    let dirty = d.all();
    let now = s.save(&d.app(), json!({})).unwrap();
    let r = s.restore(&d.app(), &p.id, &now).unwrap();
    assert_eq!((r.left.len(), r.failed.len(), r.removed), (0, 0, 3), "{r:?}");
    // ignorowane i pomijane zostaja takie, jak je zostawiono
    assert_eq!((d.get(".env").unwrap(), d.get("src/nowy.log").unwrap(), d.get("node_modules/y/i.js").unwrap(), d.get("dane/baza.db").unwrap()), ("KLUCZ=2".into(), "log".into(), "nowa paczka".into(), "baza".into()));
    d.put(".env", "KLUCZ=1");
    fs::remove_file(d.app().join("src/nowy.log")).unwrap();
    fs::remove_dir_all(d.app().join("node_modules/y")).unwrap();
    assert_eq!(diff(&before, &d.all()), [""; 0], "wszystko jak przed zadaniem, z prawami, dowiazaniem, CRLF i pustym katalogiem");
    assert!(!Path::new("/etc/hostname").is_symlink());
    if git {
        // sam indeks sie nie zmienil, a status po odswiezeniu jest taki sam
        assert_eq!(was, look(&d), "Git uzytkownika bez zmian po cofnieciu");
    }
    // i z powrotem
    let undo = s.save(&d.app(), json!({})).unwrap();
    let r = s.restore(&d.app(), &now.id, &undo).unwrap();
    assert!(r.left.is_empty() && r.failed.is_empty(), "{r:?}");
    d.put(".env", "KLUCZ=2");
    d.put("src/nowy.log", "log");
    d.put("node_modules/y/i.js", "nowa paczka");
    assert_eq!(diff(&dirty, &d.all()), [""; 0], "cofniecie cofniecia");
    assert_eq!(s.extra(&p.id).unwrap(), json!({"a": 1}));
}

#[test]
fn restores_every_kind_of_file_without_git() {
    round(false);
}

#[test]
fn restores_every_kind_of_file_and_leaves_user_git_alone() {
    round(true);
}

#[test]
fn changed_ignore_rules_never_cost_a_file() {
    let d = Dir::new("reguly");
    d.put(".gitignore", ".env\n");
    d.put(".env", "stary sekret");
    d.put("config.json", "v1");
    let s = d.store();
    let p = s.save(&d.app(), json!({})).unwrap();
    // .env przestaje byc ignorowany, a config.json zaczyna
    d.put(".gitignore", "config.json\n");
    d.put(".env", "nowy sekret");
    d.put("config.json", "v2");
    let now = s.save(&d.app(), json!({})).unwrap();
    let r = s.restore(&d.app(), &p.id, &now).unwrap();
    assert_eq!((d.get(".env").unwrap(), d.get("config.json").unwrap(), d.get(".gitignore").unwrap()), ("nowy sekret".into(), "v2".into(), ".env\n".into()));
    assert_eq!((r.restored, r.removed, r.failed.len()), (1, 0, 0));
    assert_eq!(r.left.iter().collect::<BTreeSet<_>>(), BTreeSet::from([&".env".to_string(), &"config.json".to_string()]), "powiedziane wprost");
}

#[test]
fn links_and_foreign_folders_are_not_followed() {
    let d = Dir::new("linki");
    let out = d.0.join("poza");
    fs::create_dir_all(&out).unwrap();
    fs::write(out.join("a.txt"), "cudze").unwrap();
    d.put("dane2/a.txt", "moje");
    d.put("dane2/b.txt", "moje");
    d.put("sub/w.txt", "w podkatalogu");
    let s = d.store();
    let p = s.save(&d.app(), json!({})).unwrap();
    // katalog zamieniony na dowiazanie poza projekt
    fs::remove_dir_all(d.app().join("dane2")).unwrap();
    symlink(&out, d.app().join("dane2")).unwrap();
    // podkatalog, ktory stal sie osobnym repozytorium
    d.put("sub/w.txt", "zmienione");
    let mut c = git();
    c.args(["init", "-q"]).arg(d.app().join("sub"));
    output(c, &AtomicBool::new(false)).unwrap();
    let now = s.save(&d.app(), json!({})).unwrap();
    let r = s.restore(&d.app(), &p.id, &now).unwrap();
    assert!(!d.app().join("dane2").is_symlink());
    assert_eq!((d.get("dane2/a.txt").unwrap(), d.get("dane2/b.txt").unwrap()), ("moje".into(), "moje".into()));
    assert_eq!((fs::read_to_string(out.join("a.txt")).unwrap(), fs::read_dir(&out).unwrap().count()), ("cudze".into(), 1), "poza projektem nic sie nie zmienia");
    assert_eq!((d.get("sub/w.txt").unwrap(), r.left), ("zmienione".into(), vec!["sub/w.txt".to_string()]), "osobne repozytorium zostaje");
    // ignorowane dowiazanie na drodze: plik zostaje w punkcie, nic nie wychodzi poza projekt
    let d = Dir::new("linki2");
    d.put("x/a.txt", "moje");
    let s = d.store();
    let p = s.save(&d.app(), json!({})).unwrap();
    fs::remove_dir_all(d.app().join("x")).unwrap();
    symlink(&d.0, d.app().join("x")).unwrap();
    d.put(".gitignore", "x\n");
    let now = s.save(&d.app(), json!({})).unwrap();
    let r = s.restore(&d.app(), &p.id, &now).unwrap();
    assert_eq!((r.left, d.0.join("a.txt").exists()), (vec!["x/a.txt".to_string()], false));
}

#[test]
fn file_changed_after_the_snapshot_stays() {
    let d = Dir::new("wyscig");
    d.put("a", "1");
    d.put("b", "1");
    let s = d.store();
    let p = s.save(&d.app(), json!({})).unwrap();
    d.put("a", "2");
    d.put("nowy", "2");
    fs::remove_file(d.app().join("b")).unwrap();
    d.put("b/w", "katalog zamiast pliku");
    let now = s.save(&d.app(), json!({})).unwrap();
    d.put("a", "zapisane przez uzytkownika przed chwila");
    d.put("nowy", "i to tez");
    let r = s.restore(&d.app(), &p.id, &now).unwrap();
    assert_eq!((d.get("a").unwrap(), d.get("nowy").unwrap(), d.get("b").unwrap()), ("zapisane przez uzytkownika przed chwila".into(), "i to tez".into(), "1".into()));
    assert_eq!((r.left.len(), r.removed, r.restored), (2, 1, 1));
}

#[test]
fn limits_and_subfolder_of_a_repository() {
    let d = Dir::new("limit");
    d.put("a", &"x".repeat(3000));
    d.put("b", "x");
    let s = Store { max: (1, 1 << 20), ..d.store() };
    assert!(s.save(&d.app(), json!({})).err().unwrap().contains("limit to 1 plików"));
    let s = Store { max: (10, 2000), ..d.store() };
    assert!(s.save(&d.app(), json!({})).err().unwrap().contains("limit"));
    let s = d.store();
    s.stop.store(true, Ordering::SeqCst);
    assert!(s.save(&d.app(), json!({})).is_err(), "zatrzymanie misji przerywa zapis punktu");
    assert!(Store::new(d.app().join("stan")).save(&d.app(), json!({})).is_err(), "kopie nie trafiaja do projektu");
    // reguly z katalogu wyzej i plik sledzony mimo reguly
    let d = Dir::new("mono");
    d.git(&["init", "-q"]);
    d.put(".gitignore", ".env\n*.lock\n");
    d.put("web/.env", "1");
    d.put("web/a", "1");
    d.put("web/x.lock", "1");
    d.git(&["add", "-f", "web/x.lock"]);
    let (s, web) = (d.store(), d.app().join("web"));
    let p = s.save(&web, json!({})).unwrap();
    for f in ["web/.env", "web/a", "web/x.lock"] {
        d.put(f, "22");
    }
    let now = s.save(&web, json!({})).unwrap();
    s.restore(&web, &p.id, &now).unwrap();
    assert_eq!((d.get("web/.env").unwrap(), d.get("web/a").unwrap(), d.get("web/x.lock").unwrap()), ("22".into(), "1".into(), "1".into()));
}
