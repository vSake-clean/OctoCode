//! Punkty przywracania misji: migawki plikow projektu w osobnym repozytorium Git obok stanu misji.
//! Repozytorium uzytkownika jest tylko czytane (lista plikow), wiec jego historia, indeks, galezie i stash
//! zostaja nietkniete. Cofniecie zmienia wylacznie to, co zapisala migawka obecnego stanu, dlatego kazde
//! da sie odwrocic, a plikow pomijanych i ignorowanych nie rusza.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::ffi::OsStr;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// Wiekszego projektu nie kopiujemy: punkt trwalby za dlugo i zajal za duzo miejsca.
const MAX_BYTES: u64 = 200 << 20;
const MAX_FILES: usize = 20_000;
/// Katalogi pomijane zawsze, niezaleznie od .gitignore.
const SKIP: [&str; 7] = [".git", "node_modules", "target", "dist", ".octocode", ".venv", "__pycache__"];

/// Zapis punktu obok migawki. Sciezki sa wzgledem projektu.
#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Meta {
    tree: String,
    /// co istnialo, ale nie weszlo do migawki (ignorowane, osobne repozytoria, bez prawa odczytu)
    skipped: Vec<String>,
    /// puste katalogi, ktorych Git nie zapisuje
    empty: Vec<String>,
    /// prawa nowego pliku tego uzytkownika i pliki, ktore maja inne; Git pamieta tylko bit wykonywania
    base: u32,
    modes: Vec<(String, u32)>,
    extra: Value,
}

pub struct Point {
    pub id: String,
    tree: String,
    /// podkatalogi z wlasnym .git: migawka ich nie obejmuje i cofniecie ich nie rusza
    pub repos: Vec<String>,
    /// stan plikow w chwili migawki; zmieniony od tamtej pory plik zostaje
    seen: HashMap<Vec<u8>, Seen>,
}
type Seen = (u64, u64, i64, i64);

/// Wynik cofniecia.
#[derive(Debug, Default, PartialEq)]
pub struct Done {
    pub restored: usize,
    pub removed: usize,
    /// pliki, ktorych cofniecie swiadomie nie ruszylo
    pub left: Vec<String>,
    pub failed: Vec<String>,
}

pub struct Store {
    dir: PathBuf,
    pub stop: Arc<AtomicBool>,
    max: (usize, u64),
}

/// Nazwa pliku jako tekst JSON; nazwy spoza UTF-8 ida szesnastkowo po znaku NUL.
fn enc(p: &[u8]) -> String {
    match std::str::from_utf8(p) {
        Ok(s) => s.into(),
        Err(_) => format!("\0{}", p.iter().map(|b| format!("{b:02x}")).collect::<String>()),
    }
}
fn dec(s: &str) -> Vec<u8> {
    match s.strip_prefix('\0') {
        Some(h) => h.as_bytes().chunks(2).filter_map(|c| u8::from_str_radix(std::str::from_utf8(c).ok()?, 16).ok()).collect(),
        None => s.as_bytes().to_vec(),
    }
}

fn at(root: &Path, rel: &[u8]) -> PathBuf {
    root.join(OsStr::from_bytes(rel))
}
fn show(rel: &[u8]) -> String {
    String::from_utf8_lossy(rel).into_owned()
}
fn usual(base: u32, run: bool) -> u32 {
    if run { base | (base & 0o444) >> 2 } else { base }
}
fn seen(m: &fs::Metadata) -> Seen {
    (m.ino(), m.size(), m.mtime(), m.mtime_nsec())
}
fn split(out: &[u8]) -> impl Iterator<Item = &[u8]> {
    out.split(|b| *b == 0).filter(|p| !p.is_empty())
}
/// Czy sciezka jest na liscie albo wewnatrz katalogu z listy.
fn under(list: &HashSet<Vec<u8>>, rel: &[u8]) -> bool {
    list.contains(rel) || rel.iter().enumerate().any(|(i, b)| *b == b'/' && list.contains(&rel[..i]))
}
fn safe(rel: &[u8]) -> bool {
    !rel.is_empty() && rel.split(|b| *b == b'/').all(|c| !c.is_empty() && c != b"." && c != b"..")
}

/// Podkatalogi z wlasnym .git wsrod tego, co nie weszlo do migawki.
fn repos(root: &Path, skipped: &HashSet<Vec<u8>>) -> Vec<String> {
    let mut v: Vec<String> = skipped.iter().filter(|p| at(root, p).join(".git").exists()).map(|p| show(p)).collect();
    v.sort();
    v
}

/// Git bez zmiennych srodowiska, ktore moglyby wskazac mu inne repozytorium.
fn git() -> Command {
    let mut c = Command::new("git");
    for (k, _) in std::env::vars_os().filter(|(k, _)| k.as_bytes().starts_with(b"GIT_")) {
        c.env_remove(k);
    }
    c.env("GIT_OPTIONAL_LOCKS", "0").env("GIT_TERMINAL_PROMPT", "0").env("LC_ALL", "C").stdin(Stdio::null()).args(["-c", "core.fsmonitor=false"]);
    c
}

/// Wynik polecenia; `stop` przerywa zapis duzego projektu.
fn output(mut c: Command, stop: &AtomicBool) -> Result<Vec<u8>, String> {
    let mut p = c.stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("nie udało się uruchomić Gita: {e}"))?;
    fn all(p: Option<impl Read + Send + 'static>) -> std::thread::JoinHandle<Vec<u8>> {
        std::thread::spawn(move || {
            let mut v = Vec::new();
            let _ = p.map(|mut p| p.read_to_end(&mut v));
            v
        })
    }
    let (out, err) = (all(p.stdout.take()), all(p.stderr.take()));
    let ok = loop {
        if stop.load(Ordering::SeqCst) {
            let _ = p.kill();
        }
        match p.try_wait().map_err(|e| e.to_string())? {
            Some(s) => break s.success(),
            None => std::thread::sleep(Duration::from_millis(3)),
        }
    };
    let (out, err) = (out.join().unwrap_or_default(), err.join().unwrap_or_default());
    if ok {
        return Ok(out);
    }
    Err(format!("Git: {}", String::from_utf8_lossy(&err).lines().next().unwrap_or("przerwano")))
}

const BLOCKED: &str = "na drodze stoi plik albo dowiązanie";
/// Katalog nadrzedny pliku. Nie przechodzi przez dowiazania, brakujace katalogi tworzy.
fn parent(root: &Path, rel: &[u8]) -> Result<PathBuf, String> {
    let mut dir = root.to_path_buf();
    let mut parts: Vec<&[u8]> = rel.split(|b| *b == b'/').collect();
    parts.pop();
    for p in parts {
        dir.push(OsStr::from_bytes(p));
        match fs::symlink_metadata(&dir) {
            Ok(m) if m.is_dir() => {}
            Ok(_) => return Err(BLOCKED.into()),
            Err(_) => fs::create_dir(&dir).map_err(|e| e.to_string())?,
        }
    }
    Ok(dir)
}

impl Store {
    pub fn new(dir: PathBuf) -> Self {
        Store { dir, stop: Default::default(), max: (MAX_FILES, MAX_BYTES) }
    }

    /// Git na wlasnym repozytorium: bez konfiguracji, atrybutow i hookow uzytkownika.
    fn own(&self, root: &Path) -> Command {
        let mut c = git();
        c.current_dir(root).env("GIT_CONFIG_GLOBAL", "/dev/null").env("GIT_CONFIG_NOSYSTEM", "1").env("GIT_ATTR_NOSYSTEM", "1");
        c.env("GIT_INDEX_FILE", self.dir.join("indeks")).env("GIT_DIR", self.dir.join("git")).env("GIT_WORK_TREE", root);
        for x in ["bare=false", "fileMode=true", "symlinks=true", "autocrlf=false", "hooksPath=/dev/null", "protectHFS=false", "protectNTFS=false", "ignoreCase=false", "compression=1"] {
            c.arg("-c").arg(format!("core.{x}"));
        }
        c
    }

    fn init(&self, root: &Path) -> Result<(), String> {
        let e = |e: std::io::Error| format!("nie udało się przygotować katalogu punktów: {e}");
        if self.dir.starts_with(root) {
            return Err("katalog punktów leży w projekcie".into());
        }
        // kopie plikow projektu sa tylko dla uzytkownika
        fs::DirBuilder::new().recursive(true).mode(0o700).create(&self.dir).map_err(e)?;
        if !self.dir.join("git/HEAD").exists() {
            let mut c = git();
            c.env("GIT_CONFIG_GLOBAL", "/dev/null").env("GIT_CONFIG_NOSYSTEM", "1");
            c.args(["init", "-q", "--bare", "--template="]).arg(self.dir.join("git"));
            output(c, &self.stop)?;
        }
        // tresc wchodzi i wraca bajt w bajt, takze przy .gitattributes projektu
        fs::create_dir_all(self.dir.join("git/info")).map_err(e)?;
        fs::write(self.dir.join("git/info/attributes"), "* -text -ident -filter -working-tree-encoding\n").map_err(e)
    }

    /// Pliki do migawki i to, co istnieje, ale do niej nie wchodzi.
    fn list(&self, root: &Path) -> Result<(BTreeSet<Vec<u8>>, HashSet<Vec<u8>>), String> {
        // w repozytorium uzytkownika pyta jego Gita: zna pliki sledzone i wszystkie reguly ignorowania
        let user = |args: &[&str]| {
            let mut c = git();
            c.arg("-C").arg(root).args(args);
            c
        };
        let inside = output(user(&["rev-parse", "--is-inside-work-tree"]), &self.stop).is_ok_and(|o| o.starts_with(b"true"))
            && !user(&["check-ignore", "-q", "."]).status().is_ok_and(|s| s.success());
        let ls = |args: &[&str]| {
            let mut c = if inside { user(&[]) } else { self.own(root) };
            c.args(["ls-files", "-z", "-o", "--exclude-standard"]).args(args);
            for x in SKIP {
                c.arg("-x").arg(x);
            }
            output(c, &self.stop)
        };
        let mut skipped: HashSet<Vec<u8>> = split(&ls(&["-i", "--directory"])?).map(|p| p.strip_suffix(b"/").unwrap_or(p).to_vec()).collect();
        let mut files = BTreeSet::new();
        for p in split(&ls(if inside { &["-c"] } else { &[] })?) {
            let rel = p.strip_suffix(b"/").unwrap_or(p);
            if !safe(rel) || rel.split(|b| *b == b'/').any(|c| SKIP.iter().any(|s| s.as_bytes() == c)) {
                continue;
            }
            let path = at(root, rel);
            match fs::symlink_metadata(&path) {
                Ok(m) if m.is_symlink() => files.insert(rel.to_vec()),
                Ok(m) if m.is_file() && fs::File::open(&path).is_ok() => files.insert(rel.to_vec()),
                // osobne repozytorium, gniazdo, kolejka albo plik bez prawa odczytu
                Ok(_) => skipped.insert(rel.to_vec()),
                Err(_) => false,
            };
        }
        Ok((files, skipped))
    }

    /// Podkatalogi z wlasnym .git, bez zapisywania punktu.
    pub fn repos(&self, root: &Path) -> Result<Vec<String>, String> {
        self.init(root)?;
        Ok(repos(root, &self.list(root)?.1))
    }

    /// Zapisuje migawke projektu. `extra` wraca z `extra()`.
    pub fn save(&self, root: &Path, extra: Value) -> Result<Point, String> {
        self.init(root)?;
        // rownolegle zadanie moze skasowac albo ucinac plik w trakcie zapisu
        let mut last = String::new();
        for _ in 0..3 {
            match self.snap(root, &extra) {
                Err(e) if e.starts_with("Git") && !self.stop.load(Ordering::SeqCst) => last = e,
                r => return r,
            }
        }
        Err(last)
    }

    fn snap(&self, root: &Path, extra: &Value) -> Result<Point, String> {
        // pusty indeks: wszystkie pliki sa "nowe"; blokada mogla zostac po przerwanym procesie
        for x in ["indeks", "indeks.lock"] {
            let _ = fs::remove_file(self.dir.join(x));
        }
        let (files, skipped) = self.list(root)?;
        let e = |e: std::io::Error| format!("nie udało się zapisać punktu: {e}");
        let list = self.dir.join("lista");
        let _ = fs::remove_file(&list);
        fs::write(&list, files.iter().flat_map(|f| f.iter().copied().chain([0])).collect::<Vec<u8>>()).map_err(e)?;
        let (mut meta, mut stats, mut size) = (Meta { extra: extra.clone(), ..Default::default() }, HashMap::new(), 0);
        meta.base = fs::metadata(&list).map_err(e)?.mode() & 0o777;
        for f in &files {
            let Ok(m) = fs::symlink_metadata(at(root, f)) else { continue };
            size += m.size();
            stats.insert(f.clone(), seen(&m));
            let mode = m.mode() & 0o777;
            if m.is_file() && mode != usual(meta.base, mode & 0o100 != 0) {
                meta.modes.push((enc(f), mode));
            }
        }
        if files.len() > self.max.0 || size > self.max.1 {
            return Err(format!("projekt ma {} plików i {} MB poza .gitignore, limit to {} plików i {} MB", files.len(), size >> 20, self.max.0, self.max.1 >> 20));
        }
        fn empty(root: &Path, dir: &Path, skipped: &HashSet<Vec<u8>>, out: &mut Vec<String>) {
            let mut n = 0;
            for e in fs::read_dir(dir).into_iter().flatten().flatten() {
                n += 1;
                let (p, name) = (e.path(), e.file_name());
                let rel = p.strip_prefix(root).unwrap_or(&p).as_os_str().as_bytes().to_vec();
                if e.file_type().is_ok_and(|t| t.is_dir()) && !SKIP.iter().any(|s| OsStr::new(s) == name) && !skipped.contains(&rel) {
                    empty(root, &p, skipped, out);
                }
            }
            if n == 0 && dir != root {
                out.push(enc(dir.strip_prefix(root).unwrap_or(dir).as_os_str().as_bytes()));
            }
        }
        empty(root, root, &skipped, &mut meta.empty);
        let mut c = self.own(root);
        c.args(["update-index", "-z", "--add", "--remove", "--stdin"]).stdin(fs::File::open(&list).map_err(e)?);
        output(c, &self.stop)?;
        let mut c = self.own(root);
        c.arg("write-tree");
        meta.tree = String::from_utf8_lossy(&output(c, &self.stop)?).trim().to_string();
        meta.skipped = skipped.iter().map(|p| enc(p)).collect();
        meta.skipped.sort();
        let id = (1..).map(|n| format!("p{n}")).find(|n| !self.dir.join(format!("{n}.json")).exists()).unwrap_or_default();
        let tmp = self.dir.join("zapis.tmp");
        fs::write(&tmp, serde_json::to_vec(&meta).map_err(|e| e.to_string())?).map_err(e)?;
        fs::rename(&tmp, self.dir.join(format!("{id}.json"))).map_err(e)?;
        Ok(Point { id, tree: meta.tree, repos: repos(root, &skipped), seen: stats })
    }

    fn meta(&self, id: &str) -> Result<Meta, String> {
        fs::read(self.dir.join(format!("{id}.json"))).ok().and_then(|b| serde_json::from_slice(&b).ok()).ok_or_else(|| "punkt przywracania zniknął albo jest uszkodzony".into())
    }

    pub fn extra(&self, id: &str) -> Result<Value, String> {
        Ok(self.meta(id)?.extra)
    }

    /// Przywraca pliki z punktu `to`. `now` to migawka zrobiona przed chwila: czego w niej nie ma, tego nie rusza.
    pub fn restore(&self, root: &Path, to: &str, now: &Point) -> Result<Done, String> {
        let old = self.meta(to)?;
        let mut c = self.own(root);
        c.args(["diff-tree", "-r", "-z", "--no-renames", &now.tree, &old.tree]);
        let raw = output(c, &self.stop)?;
        let mut it = raw.split(|b| *b == 0);
        // (sciezka, prawa w punkcie, tresc w punkcie); prawa 0 = pliku w punkcie nie bylo
        let mut changes: Vec<(Vec<u8>, u32, String)> = Vec::new();
        while let (Some(h), Some(p)) = (it.next().filter(|h| !h.is_empty()), it.next()) {
            let h = show(h);
            let f: Vec<&str> = h.split(' ').collect();
            let (Some(mode), Some(sha)) = (f.get(1).and_then(|m| u32::from_str_radix(m, 8).ok()), f.get(3)) else {
                return Err("nie udało się porównać punktów".into());
            };
            if safe(p) {
                changes.push((p.to_vec(), mode, sha.to_string()));
            }
        }
        let skipped: HashSet<Vec<u8>> = old.skipped.iter().map(|s| dec(s)).collect();
        let keep: HashSet<Vec<u8>> = old.empty.iter().map(|s| dec(s)).collect();
        let modes: HashMap<Vec<u8>, u32> = old.modes.iter().map(|(p, m)| (dec(p), *m)).collect();
        let mut done = Done::default();
        // plik na dysku jest dokladnie tym, ktory zapisala migawka
        let same = |rel: &[u8]| {
            let m = fs::symlink_metadata(at(root, rel)).ok()?;
            Some(now.seen.get(rel).is_some_and(|s| *s == seen(&m)))
        };
        let solid = |rel: &[u8]| {
            let mut dir = root.to_path_buf();
            let n = rel.split(|b| *b == b'/').count() - 1;
            rel.split(|b| *b == b'/').take(n).all(|p| {
                dir.push(OsStr::from_bytes(p));
                fs::symlink_metadata(&dir).is_ok_and(|m| m.is_dir())
            })
        };
        for (rel, _, _) in changes.iter().filter(|c| c.1 == 0) {
            if under(&skipped, rel) || !solid(rel) || same(rel) == Some(false) {
                done.left.push(show(rel));
                continue;
            }
            match fs::remove_file(at(root, rel)) {
                Ok(()) => done.removed += 1,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => done.failed.push(format!("{}: {e}", show(rel))),
            }
            // katalogi, ktore po tym zostaly puste, a w punkcie ich nie bylo
            let mut dir = rel.as_slice();
            while let Some(i) = dir.iter().rposition(|b| *b == b'/') {
                dir = &dir[..i];
                if keep.contains(dir) || fs::remove_dir(at(root, dir)).is_err() {
                    break;
                }
            }
        }
        let mut c = self.own(root);
        c.args(["cat-file", "--batch"]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        let mut cat = c.spawn().map_err(|e| format!("nie udało się uruchomić Gita: {e}"))?;
        let (mut ask, mut out) = (cat.stdin.take().expect("wejście"), BufReader::new(cat.stdout.take().expect("wyjście")));
        let mut blob = |sha: &str| -> std::io::Result<Vec<u8>> {
            writeln!(ask, "{sha}")?;
            ask.flush()?;
            let mut head = String::new();
            out.read_line(&mut head)?;
            let bad = || std::io::Error::new(std::io::ErrorKind::InvalidData, "brak treści w punkcie");
            let n: usize = head.trim().rsplit(' ').next().and_then(|n| n.parse().ok()).ok_or_else(bad)?;
            let mut buf = vec![0; n + 1];
            out.read_exact(&mut buf)?;
            buf.pop();
            Ok(buf)
        };
        for (rel, mode, sha) in changes.iter().filter(|c| c.1 != 0) {
            // pusty katalog stojacy na miejscu pliku; niepusty zostaje
            if solid(rel) && fs::symlink_metadata(at(root, rel)).is_ok_and(|m| m.is_dir()) {
                let _ = fs::remove_dir(at(root, rel));
            }
            // istnieje, ale nie ma go w migawce (np. teraz ignorowany) albo zmienil sie po niej
            if same(rel) == Some(false) {
                done.left.push(show(rel));
                continue;
            }
            let mut put = || -> Result<(), String> {
                let dir = parent(root, rel)?;
                let (to, tmp) = (at(root, rel), dir.join(format!(".octo-cofanie-{}", std::process::id())));
                let data = blob(sha).map_err(|e| e.to_string())?;
                let _ = fs::remove_file(&tmp);
                let write = || -> std::io::Result<()> {
                    if *mode == 0o120000 {
                        std::os::unix::fs::symlink(OsStr::from_bytes(&data), &tmp)?;
                    } else {
                        let mut f = fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&tmp)?;
                        let m = modes.get(rel).copied().unwrap_or(usual(old.base, mode & 0o100 != 0));
                        f.set_permissions(fs::Permissions::from_mode(m))?;
                        f.write_all(&data)?;
                    }
                    fs::rename(&tmp, &to)
                };
                write().map_err(|e| {
                    let _ = fs::remove_file(&tmp);
                    e.to_string()
                })
            };
            match put() {
                Ok(()) => done.restored += 1,
                Err(e) if e == BLOCKED => done.left.push(show(rel)),
                Err(e) => done.failed.push(format!("{}: {e}", show(rel))),
            }
        }
        drop(ask);
        let _ = cat.wait();
        for d in &keep {
            if fs::symlink_metadata(at(root, d)).is_err() && parent(root, d).is_ok() {
                let _ = fs::create_dir(at(root, d));
            }
        }
        Ok(done)
    }
}

#[cfg(test)]
#[path = "points_tests.rs"]
mod tests;
