// Proces sterowania pulpitem: Electron bez okna, jeden na ekran. Uruchamia go bin/octo-pulpit przy pierwszym
// poleceniu, a kończy się sam po 10 minutach bez poleceń. Klienci (polecenie, serwer MCP, okno OctoCode)
// rozmawiają z nim przez gniazdo w katalogu, do którego ma dostęp tylko użytkownik.
const { app, nativeImage, clipboard, BrowserWindow } = require('electron')
const fs = require('node:fs'), net = require('node:net'), path = require('node:path')
const { execFile } = require('node:child_process')
const common = require('./pulpit-common.cjs')
const { X11 } = require('./pulpit-x11.cjs')
const { Portal, kwin, kwinPlace, kwinGlide, screenshot } = require('./pulpit-portal.cjs')

const P = common.paths()
const IDLE = 1000 * (Number(process.env.OCTO_PULPIT_IDLE) || 600)
// obraz dla modelu: najwyżej 1440 px szerokości i około 1,25 mln pikseli, tak jak lubią modele widzące
const MAXW = Number(process.env.OCTO_PULPIT_MAXW) || 1440, MAXPX = 1.25e6
const sleep = ms => new Promise(r => setTimeout(r, ms))
const OFF = 'Sterowanie pulpitem jest wyłączone. Użytkownik może je włączyć w OctoCode (Ustawienia → Pulpit) albo w terminalu: octo-pulpit wlacz'
const LOOK_ONLY = 'Sterowanie pulpitem działa w trybie tylko podgląd: zrzuty tak, klikanie i pisanie nie. Użytkownik może to zmienić w OctoCode (Ustawienia → Pulpit)'
const HOLD = 'OctoCode czeka na decyzję użytkownika w oknie zgody, więc sterowanie jest wstrzymane. Spróbuj ponownie po jego decyzji'

app.disableHardwareAcceleration()
app.setName('octo-pulpit')
fs.mkdirSync(P.runtime, { recursive: true, mode: 0o700 })
app.setPath('userData', path.join(P.runtime, 'pulpit-profil'))

// ---------------------------------------------------------------- tła

const XBUTTON = { left: 1, middle: 2, right: 3, back: 8, forward: 9 }
const EVDEV = { left: 272, right: 273, middle: 274, back: 275, forward: 276 }

class XBackend {
  static async open() { return new XBackend(await X11.connect(process.env.DISPLAY)) }
  constructor(x) { this.x = x; this.name = 'x11'; this.cheapCursor = true }
  async size() { return { w: this.x.width, h: this.x.height } }
  async shot() { const i = await this.x.image(); return { image: nativeImage.createFromBitmap(i.bgra, { width: i.width, height: i.height }), cursorDrawn: false } }
  move(x, y) { return this.x.move(x, y) }
  button(b, down) { return this.x.button(XBUTTON[b], down) }
  async scroll(dir, n) { const b = { up: 4, down: 5, left: 6, right: 7 }[dir]; for (let i = 0; i < n; i++) { await this.x.button(b, true); await this.x.button(b, false) } }
  /** Klawisz z drugiego poziomu (np. + w układzie US) dostaje Shift sam z siebie. */
  async key(sym, down) {
    const [code, level] = await this.x.code(sym), shift = level && !common.MODIFIERS.has(sym) ? (await this.x.code(0xffe1))[0] : 0
    if (down && shift) await this.x.keycode(shift, true)
    await this.x.keycode(code, down)
    if (!down && shift) await this.x.keycode(shift, false)
  }
  async char(ch) { const s = common.charSym(ch); await this.key(s, true); await this.key(s, false) }
  async cursor() { const p = await this.x.pointer(); return { x: p.x, y: p.y } }
  windows() { return this.x.windows() }
  activate(id) { return this.x.activate(id) }
  async clipboard(text) { if (text === undefined) return clipboard.readText(); clipboard.writeText(text) }
  async prepare() {}
  done() { return this.x.restore() }
  close() { this.x.close() }
}

class WaylandBackend {
  static async open() { return new WaylandBackend(await Portal.open(P.token)) }
  constructor(p) {
    this.p = p; this.bus = p.bus; this.kde = /kde/i.test(process.env.XDG_CURRENT_DESKTOP || '')
    this.name = this.kde ? 'wayland-kde' : 'wayland'; this.cheapCursor = false
  }
  async kwin(target) { if (!this.kde) throw Error('Lista okien i pozycja kursora na Waylandzie działają tylko w KDE'); return kwin(this.bus, target) }
  async size() {
    if (this.p.session && this.p.size()) return this.p.size()
    if (this.kde) { const k = await this.kwin().catch(() => null); if (k?.screen?.w) return k.screen }
    return null
  }
  async shot() {
    const file = path.join(P.runtime, `zrzut-${process.pid}-${Date.now()}.png`)
    try {
      await screenshot(file, this.bus)
      const image = nativeImage.createFromPath(file)
      if (image.isEmpty()) throw Error('Zrzut ekranu wyszedł pusty')
      return { image, cursorDrawn: !process.env.OCTO_PULPIT_SHOT_CMD }
    } finally { fs.rmSync(file, { force: true }) }
  }
  move(x, y) { return this.p.move(x, y) }
  button(b, down) { return this.p.button(EVDEV[b], down) }
  async scroll(dir, n) { await this.p.scroll(dir === 'left' || dir === 'right' ? 1 : 0, dir === 'up' || dir === 'left' ? -n : n) }
  key(sym, down) { return this.p.keysym(sym, down) }
  async char(ch) { const s = common.charSym(ch); await this.p.keysym(s, true); await this.p.keysym(s, false) }
  async cursor() { return this.kde ? (await this.kwin()).cursor : null }
  async windows() { return (await this.kwin()).windows }
  async activate(id) { const r = await this.kwin(String(id)); if (!r.windows.some(w => w.id === String(id))) throw Error('Nie ma okna ' + id) }
  async clipboard(text) {
    const k = { destination: 'org.kde.klipper', path: '/klipper', interface: 'org.kde.klipper.klipper' }
    if (this.kde) {
      try {
        if (text === undefined) return (await this.bus.call({ ...k, member: 'getClipboardContents' }))[0]
        return void await this.bus.call({ ...k, member: 'setClipboardContents', signature: 's', body: [text] })
      } catch { /* bez Klippera spróbujemy wl-clipboard */ }
    }
    return new Promise((resolve, reject) => {
      const c = execFile(text === undefined ? 'wl-paste' : 'wl-copy', text === undefined ? ['-n'] : [], { timeout: 5000 }, (e, out) =>
        e ? reject(Error('Schowek na Waylandzie potrzebuje KDE albo programu wl-clipboard')) : resolve(text === undefined ? String(out) : undefined))
      if (text !== undefined) c.stdin.end(text)
    })
  }
  prepare() { return this.p.start() }
  async done() {}
  close() { return this.p.close() }
}

let backend
async function getBackend() {
  if (backend) return backend
  if (process.env.WAYLAND_DISPLAY) backend = await WaylandBackend.open()
  else if (process.env.DISPLAY) backend = await XBackend.open()
  else throw Error('Nie widzę pulpitu: brak WAYLAND_DISPLAY i DISPLAY')
  return backend
}

// ---------------------------------------------------------------- współrzędne

/** Układ współrzędnych dla modelu: pulpit w punktach logicznych zmniejszony o k. */
let frameCache = null
async function frame(imageSize) {
  if (frameCache && Date.now() - frameCache.at < 20000) return frameCache
  const b = await getBackend(), size = await b.size() || imageSize
  if (!size) {
    // pierwszy zrzut powie, jak duży jest pulpit
    const s = (await b.shot()).image.getSize()
    return frame({ w: s.width, h: s.height })
  }
  const k = Math.min(1, MAXW / size.w, Math.sqrt(MAXPX / (size.w * size.h)))
  frameCache = { at: Date.now(), lw: size.w, lh: size.h, k, w: Math.round(size.w * k), h: Math.round(size.h * k) }
  return frameCache
}
function num(v, name, min = -1e9, max = 1e9) {
  const n = Number(v)
  if (v === undefined || v === null || v === '' || !Number.isFinite(n)) throw Error(`${name}: podaj liczbę`)
  if (n < min || n > max) throw Error(`${name}: dozwolone od ${min} do ${max}`)
  return n
}
async function point(x, y) {
  const f = await frame()
  x = num(x, 'x'); y = num(y, 'y')
  if (x < 0 || y < 0 || x >= f.w || y >= f.h) throw Error(`Punkt ${x},${y} leży poza ekranem ${f.w}x${f.h}. Współrzędne podawaj w pikselach zrzutu`)
  return [Math.min(f.lw - 1, Math.round(x / f.k)), Math.min(f.lh - 1, Math.round(y / f.k))]
}
const toModel = (f, p) => p && { x: Math.round(p.x * f.k), y: Math.round(p.y * f.k) }

// ---------------------------------------------------------------- rysowanie na zrzucie

const DIGITS = ['111101101101111', '010110010010111', '111001111100111', '111001111001111', '101101111001001', '111100111001111', '111100111101111', '111001010010010', '111101111101111', '111101111001111']
function painter(img) {
  const { width: W, height: H } = img.getSize(), bmp = img.toBitmap()
  const set = (x, y, [r, g, b], a = 1) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return
    const i = 4 * (y * W + x)
    bmp[i] = bmp[i] * (1 - a) + b * a; bmp[i + 1] = bmp[i + 1] * (1 - a) + g * a; bmp[i + 2] = bmp[i + 2] * (1 - a) + r * a; bmp[i + 3] = 255
  }
  const box = (x, y, w, h, c, a) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) set(i, j, c, a) }
  const label = (text, x, y) => {
    const s = String(text), w = s.length * 8 + 2
    x = Math.min(Math.max(0, x), W - w); y = Math.min(Math.max(0, y), H - 14)
    box(x, y, w, 14, [255, 255, 255], 0.9)
    ;[...s].forEach((d, n) => DIGITS[+d]?.split('').forEach((on, i) => { if (on === '1') box(x + 2 + n * 8 + (i % 3) * 2, y + 2 + Math.floor(i / 3) * 2, 2, 2, [0, 0, 0], 1) }))
  }
  return { W, H, set, box, label, done: () => nativeImage.createFromBitmap(bmp, { width: W, height: H }) }
}
/** Siatka co 50-500 px ekranu z podpisanymi współrzędnymi, żeby model nie musiał zgadywać liczb. */
function grid(img, rx, ry, rw, rh) {
  const p = painter(img), sx = p.W / rw, sy = p.H / rh
  const step = [10, 20, 25, 50, 100, 200, 250, 500].find(s => s * sx >= 80) || 1000
  for (let v = Math.ceil(rx / step) * step; v < rx + rw; v += step) {
    const x = Math.round((v - rx) * sx); p.box(x, 0, 1, p.H, [230, 30, 60], 0.55); p.label(v, x + 2, 2)
  }
  for (let v = Math.ceil(ry / step) * step; v < ry + rh; v += step) {
    const y = Math.round((v - ry) * sy); p.box(0, y, p.W, 1, [230, 30, 60], 0.55); if (v) p.label(v, 2, y + 2)
  }
  return p.done()
}
/** Znacznik kursora, gdy zrzut go nie ma (X11 i atrapy). */
function marker(img, x, y) {
  const p = painter(img)
  for (let a = 0; a < 360; a += 3) for (const r of [8, 9]) p.set(Math.round(x + r * Math.cos(a * Math.PI / 180)), Math.round(y + r * Math.sin(a * Math.PI / 180)), [255, 0, 200])
  p.box(x - 1, y - 1, 3, 3, [255, 0, 200])
  return p.done()
}

// ---------------------------------------------------------------- kursor agenta

// Własny kursor agenta: kolorowa strzałka, której czubek pokazuje punkt agenta. Leci płynnie do celu,
// a prawdziwa mysz skacze tam tylko na czas kliknięcia i wraca do użytkownika. Podczas działań okno przepuszcza mysz,
// a po chwili spokoju najechanie na strzałkę pokazuje nazwę agenta.
const HEADLESS = app.commandLine.getSwitchValue('ozone-platform') === 'headless'
const CAPTION = 'octo-pulpit-kursor-' + process.pid
// okno zaczyna się 1 px za punktem agenta, więc kliknięcie nigdy w nie nie trafi; czubek wypada 3 px dalej
const OV = { dx: 1, dy: 1, w: 20, h: 22 }
const PAGE = `<!doctype html><meta charset="utf-8"><title>${CAPTION}</title><style>html,body{margin:0;background:transparent;overflow:hidden;user-select:none}
#a{position:absolute;left:0;top:0}#t{position:absolute;left:13px;top:14px;display:none;white-space:nowrap;font:11px/16px ui-monospace,'DejaVu Sans Mono',monospace;padding:2px 7px;border-radius:2px 6px 6px 6px}
body.on #t{display:block}</style><svg id="a" width="20" height="22" viewBox="0 0 16 18"><path id="p" d="M1.5 1.5 L1.5 16 L5.6 12.4 L13.5 11.6 Z" fill="#5E5E5E" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg><div id="t"></div>
<script>function paint(n, bg, fg) { document.getElementById('p').setAttribute('fill', bg); const t = document.getElementById('t'); t.textContent = n; t.style.background = bg; t.style.color = fg }
document.getElementById('a').addEventListener('mouseenter', () => { document.body.classList.add('on'); console.log('HOVER 1') })
document.documentElement.addEventListener('mouseleave', () => { document.body.classList.remove('on'); console.log('HOVER 0') })</script>`
let ov = null, ovBroken = false, current = 'agent'
function ovLog(e) { if (!ovBroken) { ovBroken = true; try { fs.appendFileSync(P.log, `${new Date().toISOString()} kursor agenta: ${e.stack || e}\n`) } catch { } } }
const ovSize = () => ov.big ? { width: 13 + Math.ceil(ov.name.length * 6.8) + 18, height: 34 } : { width: OV.w, height: OV.h }
const ovRect = () => ({ x: Math.round(ov.x + OV.dx), y: Math.round(ov.y + OV.dy), ...ovSize() })
const ease = p => p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2
/** Czas lotu: krótki ruch szybko, przez cały ekran najwyżej pół sekundy. */
const flight = d => Math.round(Math.min(520, Math.max(140, 120 + d * 0.42)))
async function ovPlace() {
  const rect = ovRect()
  if (backend instanceof WaylandBackend) { if (backend.kde) await kwinPlace(backend.bus, CAPTION, rect, ov.prev || '').catch(ovLog) }
  else ov.win.setBounds(rect)
}
/** Płynny lot strzałki do punktu (x, y). */
async function ovGlide(x, y, ms) {
  const from = ovRect()
  ov.x = x; ov.y = y; ov.big = false
  const to = ovRect(), d = Math.hypot(to.x - from.x, to.y - from.y)
  if (d < 3) return ovPlace()
  ms ??= flight(d)
  if (backend instanceof WaylandBackend) {
    if (backend.kde) await kwinGlide(backend.bus, CAPTION, from, to, ovSize(), ms, ov.prev || '').catch(ovLog)
    return
  }
  const n = Math.max(1, Math.round(ms / 16))
  for (let i = 1; i <= n && !abort; i++) {
    const e = ease(i / n)
    ov.win.setBounds({ x: Math.round(from.x + (to.x - from.x) * e), y: Math.round(from.y + (to.y - from.y) * e), width: to.width, height: to.height })
    await sleep(16)
  }
  ov.win.setBounds(to)
}
async function ovMake() {
  const win = new BrowserWindow({
    width: OV.w, height: OV.h, x: -100, y: -100, show: false, transparent: true, frame: false, resizable: false, movable: false, minimizable: false, maximizable: false,
    focusable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, backgroundColor: '#00000000', title: CAPTION,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  })
  win.setAlwaysOnTop(true, 'screen-saver'); win.setVisibleOnAllWorkspaces(true)
  win.on('page-title-updated', e => e.preventDefault())
  win.webContents.on('console-message', e => {
    const big = e.message === 'HOVER 1' ? true : e.message === 'HOVER 0' ? false : null
    if (big !== null && ov && ov.big !== big) { ov.big = big; void ovPlace() }
  })
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(PAGE))
  return { win, name: '', x: -100, y: -100, big: false, shown: false, prev: '' }
}
/** Czy da się pokazać własny kursor agenta na tym pulpicie. */
const ovUsable = b => !HEADLESS && !ovBroken && common.settings().cursor && (b instanceof XBackend || !!b.kde)
/**
 * Pokazuje kursor agenta w punkcie (w punktach logicznych pulpitu). `glide`: leci płynnie z poprzedniego miejsca,
 * a pokazany pierwszy raz wylatuje z `from` (zwykle spod myszy użytkownika). Błąd nakładki nigdy nie psuje działania.
 */
async function cursorAt(x, y, { glide = false, from = null, ms } = {}) {
  if (!backend || !ovUsable(backend)) { cursorHide(); return }
  try {
    if (!ov) ov = await ovMake()
    ov.win.setIgnoreMouseEvents(true)
    if (ov.name !== current) {
      ov.name = current
      const [bg, fg] = common.agentColor(current)
      await ov.win.webContents.executeJavaScript(`paint(${JSON.stringify(current)}, ${JSON.stringify(bg)}, ${JSON.stringify(fg)})`)
    }
    if (!ov.shown) {
      // na Waylandzie nowe okno może zabrać fokus: zapamiętujemy aktywne i oddajemy mu go
      if (backend instanceof WaylandBackend && backend.kde) ov.prev = (await backend.kwin().catch(() => ({}))).active || ''
      const start = from || { x, y }
      ov.x = start.x; ov.y = start.y; ov.big = false
      if (!(backend instanceof WaylandBackend)) ov.win.setBounds(ovRect())
      ov.win.showInactive(); ov.shown = true
      await sleep(60)
      await ovPlace()
    }
    if (glide) await ovGlide(x, y, ms)
    else if (ov.x !== x || ov.y !== y || ov.big) { ov.x = x; ov.y = y; ov.big = false; await ovPlace() }
    // okno strzałki przepuszcza mysz dopiero po ustawieniu; chwila na to, zanim mysz kliknie w tym miejscu
    await sleep(20)
    clearTimeout(ov.idle); ov.idle = setTimeout(() => ov?.win.setIgnoreMouseEvents(false), 1200)
    clearTimeout(ov.hide); ov.hide = setTimeout(cursorHide, 60000)
  } catch (e) { ovLog(e) }
}
function cursorHide() { if (ov?.shown) { ov.win.hide(); ov.shown = false; ov.big = false } }

// ---------------------------------------------------------------- bezpieczeństwo

const keys = new Set(), buttons = new Set()
// last: gdzie powinna być prawdziwa mysz po naszym ostatnim ruchu. home: gdzie zostawił ją użytkownik.
// parked: mysz została w punkcie agenta (ruch dla najechania albo wciśnięty przycisk) i wróci po następnym działaniu.
let last = null, quietUntil = 0, abort = false, holdTimer = null, home = null, parked = false, seen = null
function held() {
  let pid = 0
  try { pid = Number(fs.readFileSync(P.hold, 'utf8')) } catch { return }
  try { if (pid > 0) { process.kill(pid, 0); throw Error(HOLD) } } catch (e) { if (e.message === HOLD) throw e }
}
/** Ruch myszy, którego nie zrobiliśmy, znaczy, że użytkownik przejmuje sterowanie. */
async function takeover(b, force) {
  if (Date.now() < quietUntil) throw Error('Użytkownik przejął mysz. Poczekaj kilka sekund, zrób nowy zrzut i dopiero wtedy działaj dalej')
  if (!last || (!b.cheapCursor && !force)) return
  const c = await b.cursor().catch(() => null)
  if (c) seen = { x: c.x, y: c.y, at: Date.now() }
  // najechanie na strzałkę agenta, żeby zobaczyć, kto steruje, nie przerywa pracy: mysz wróci potem właśnie tam
  const r = ov?.shown && ovRect()
  const onBadge = r && c && c.x >= r.x - 2 && c.y >= r.y - 2 && c.x <= r.x + r.width + 2 && c.y <= r.y + r.height + 2
  if (onBadge && !parked) { home = { x: c.x, y: c.y }; last = { ...home } }
  if (c && !onBadge && Math.hypot(c.x - last.x, c.y - last.y) > 6) {
    last = null; home = null; parked = false; quietUntil = Date.now() + 4000
    await releaseAll()
    throw Error('Użytkownik poruszył myszą, więc przerywam. Zrób nowy zrzut i zacznij od nowa')
  }
}
async function releaseAll() {
  clearTimeout(holdTimer)
  const b = backend
  if (!b) return
  for (const s of [...keys].reverse()) await b.key(s, false).catch(() => {})
  for (const n of buttons) await b.button(n, false).catch(() => {})
  keys.clear(); buttons.clear()
  await b.done().catch(() => {})
}
/** Przytrzymany klawisz albo przycisk puszczamy sami po minucie, gdyby agent o nim zapomniał. */
function arm() { clearTimeout(holdTimer); if (keys.size || buttons.size) holdTimer = setTimeout(() => void releaseAll(), 60000) }

// ---------------------------------------------------------------- działania

const BUTTONS = Object.keys(XBUTTON)
const button = v => { const b = String(v || 'left').toLowerCase(); if (!BUTTONS.includes(b)) throw Error('Przycisk: left, right, middle, back albo forward'); return b }
/** Własny kursor agenta działa, gdy widać strzałkę i da się odczytać, gdzie użytkownik ma mysz. */
const own = b => ovUsable(b) && process.env.OCTO_PULPIT_WLASNY !== '0'
async function whereIs(b) {
  if (seen && Date.now() - seen.at < 400) return seen
  if (!b.cheapCursor && !(b instanceof WaylandBackend && b.kde)) return null
  const c = await b.cursor().catch(() => null)
  if (c) seen = { x: c.x, y: c.y, at: Date.now() }
  return c
}
/** Prawdziwa mysz jedzie płynnie, a nie skacze. */
async function slide(b, from, to, ms) {
  const d = Math.hypot(to.x - from.x, to.y - from.y)
  if (d < 3) return
  const n = Math.max(2, Math.round((ms ?? flight(d)) / 16))
  for (let i = 1; i < n && !abort; i++) {
    const e = ease(i / n)
    await b.move(Math.round(from.x + (to.x - from.x) * e), Math.round(from.y + (to.y - from.y) * e))
    await sleep(16)
  }
}
/**
 * Doprowadza mysz do punktu agenta (punkty logiczne). Z własnym kursorem strzałka leci płynnie, a prawdziwa mysz skacze
 * tam dopiero teraz; zwraca wtedy true i trzeba potem wołać back(). Bez strzałki prawdziwa mysz jedzie płynnie sama.
 */
async function reach(b, lx, ly) {
  if (own(b)) {
    if (!parked) { const c = await whereIs(b); if (c) home = { x: c.x, y: c.y } }
    if (home) {
      await cursorAt(lx, ly, { glide: true, from: home })
      if (ov?.shown) {
        await b.move(lx, ly); last = { x: lx, y: ly }; seen = null
        await sleep(25)
        return true
      }
    }
  }
  const c = await whereIs(b) || last
  if (c) await slide(b, c, { x: lx, y: ly })
  await b.move(lx, ly); last = { x: lx, y: ly }; seen = null
  return false
}
/** Oddaje mysz użytkownikowi tam, gdzie ją miał. `stay`: mysz zostaje w punkcie agenta do następnego działania. */
async function back(b, owned, stay = false) {
  if (!owned || !home) return
  if (stay) { parked = true; return }
  await b.move(home.x, home.y); last = { ...home }; parked = false; seen = null
}
async function moveTo(b, x, y) { const [lx, ly] = await point(x, y); return reach(b, lx, ly) }
/** Punkt działania bez współrzędnych: przy własnym kursorze tam, gdzie stoi strzałka agenta. */
async function agentSpot(b) {
  if (!own(b) || !ov?.shown || parked) return false
  return reach(b, ov.x, ov.y)
}
async function press(b, list, down) {
  for (const s of down ? list : [...list].reverse()) { await b.key(s, down); if (down) keys.add(s); else keys.delete(s) }
}
async function tap(b, text, repeat = 1) {
  for (let r = 0; r < repeat; r++) for (const c of common.combos(text)) { await press(b, c, true); await sleep(20); await press(b, c, false); await sleep(20) }
}

const ACTIONS = {
  async screenshot(a) {
    const b = await getBackend(), { image, cursorDrawn } = await b.shot(), size = image.getSize()
    const f = await frame({ w: size.width, h: size.height }), s = size.width / f.lw
    let rx = 0, ry = 0, rw = f.w, rh = f.h, out
    if (a.region) {
      const r = Array.isArray(a.region) ? a.region : String(a.region).split(/[ ,x]+/)
      ;[rx, ry, rw, rh] = r.map((v, i) => num(v, ['x', 'y', 'szerokość', 'wysokość'][i], 0))
      rx = Math.min(rx, f.w - 1); ry = Math.min(ry, f.h - 1); rw = Math.max(4, Math.min(rw, f.w - rx)); rh = Math.max(4, Math.min(rh, f.h - ry))
      out = image.crop({ x: Math.round(rx / f.k * s), y: Math.round(ry / f.k * s), width: Math.round(rw / f.k * s), height: Math.round(rh / f.k * s) })
      const o = out.getSize()
      if (o.width > MAXW) out = out.resize({ width: MAXW, quality: 'best' })
    } else out = size.width === f.w && size.height === f.h ? image : image.resize({ width: f.w, height: f.h, quality: 'best' })
    const o = out.getSize(), sx = o.width / rw
    const mine = own(b) && ov?.shown ? toModel(f, { x: ov.x, y: ov.y }) : null
    const cur = mine || toModel(f, await b.cursor().catch(() => null))
    // strzałka agenta jest na zrzucie sama; znacznik rysujemy tylko za prawdziwą mysz, której zrzut nie pokazuje
    if (cur && !mine && !cursorDrawn && cur.x >= rx && cur.y >= ry && cur.x < rx + rw && cur.y < ry + rh) out = marker(out, Math.round((cur.x - rx) * sx), Math.round((cur.y - ry) * o.height / rh))
    if (a.grid) out = grid(out, rx, ry, rw, rh)
    const where = mine ? ` Twój kursor (kolorowa strzałka): ${cur.x},${cur.y}.` : cur ? ` Kursor: ${cur.x},${cur.y}.` : ''
    const text = a.region
      ? `Zbliżenie obszaru x=${rx} y=${ry} ${rw}x${rh} (współrzędne ekranu) jako obraz ${o.width}x${o.height}. Punkt (px, py) tego obrazu to na ekranie x = ${rx} + px*${(rw / o.width).toFixed(4)}, y = ${ry} + py*${(rh / o.height).toFixed(4)}.${a.grid ? ' Podpisy siatki to już współrzędne ekranu.' : ''}${where}`
      : `Zrzut ekranu ${o.width}x${o.height}${f.k < 1 ? ` (pulpit ${f.lw}x${f.lh}, zmniejszony)` : ''}. Współrzędne do kliknięć podawaj w pikselach tego obrazu.${a.grid ? ' Podpisy siatki to współrzędne.' : ''}${where}`
    return { text, png: out.toPNG().toString('base64'), width: o.width, height: o.height }
  },
  async click(a) {
    const b = await getBackend(), btn = button(a.button), count = num(a.count ?? 1, 'count', 1, 3)
    const mods = (Array.isArray(a.modifiers) ? a.modifiers : String(a.modifiers || '').split(/[+, ]+/)).filter(Boolean).flatMap(m => common.combo(m))
    const owned = await moveTo(b, a.x, a.y); await sleep(30)
    await press(b, mods, true)
    try {
      for (let i = 0; i < count; i++) { await b.button(btn, true); await sleep(25); await b.button(btn, false); if (i < count - 1) await sleep(70) }
    } finally { await press(b, mods, false); await sleep(40); await back(b, owned) }
    return { text: `Kliknięto ${btn}${count > 1 ? ' x' + count : ''} w ${a.x},${a.y}` }
  },
  async move(a) { const b = await getBackend(), owned = await moveTo(b, a.x, a.y); await back(b, owned, true); return { text: `Kursor w ${a.x},${a.y}` } },
  async drag(a) {
    const b = await getBackend(), btn = button(a.button), ms = num(a.ms ?? 500, 'ms', 50, 10000)
    const [x1, y1] = await point(a.x1, a.y1), [x2, y2] = await point(a.x2, a.y2)
    const owned = await reach(b, x1, y1); await sleep(40)
    await b.button(btn, true); buttons.add(btn)
    try {
      const n = Math.max(8, Math.round(ms / 16))
      // strzałka leci razem z myszą: na Waylandzie jednym skryptem KWin, na X11 krok po kroku
      const along = owned && backend instanceof WaylandBackend ? ovGlide(x2, y2, ms).catch(() => {}) : null
      for (let i = 1; i <= n; i++) {
        if (abort) throw Error('Zatrzymano')
        const x = Math.round(x1 + (x2 - x1) * i / n), y = Math.round(y1 + (y2 - y1) * i / n)
        await b.move(x, y); last = { x, y }
        if (owned && !along && ov) { ov.x = x; ov.y = y; ov.win.setBounds(ovRect()) }
        await sleep(ms / n)
      }
      await along
      await sleep(60)
    } finally { await b.button(btn, false); buttons.delete(btn); await sleep(40); await back(b, owned) }
    return { text: `Przeciągnięto z ${a.x1},${a.y1} do ${a.x2},${a.y2}` }
  },
  async down(a) {
    const b = await getBackend(), btn = button(a.button)
    const owned = a.x !== undefined ? await moveTo(b, a.x, a.y) : await agentSpot(b)
    await b.button(btn, true); buttons.add(btn); arm()
    await back(b, owned || parked, true)
    return { text: `Wciśnięty ${btn}. Puść go działaniem up (najpóźniej po minucie puszczę go sam)` }
  },
  async up(a) {
    const b = await getBackend(), btn = button(a.button)
    const owned = (a.x !== undefined ? await moveTo(b, a.x, a.y) : await agentSpot(b)) || parked
    await b.button(btn, false); buttons.delete(btn); arm()
    await sleep(40); await back(b, owned)
    return { text: `Puszczony ${btn}` }
  },
  async scroll(a) {
    const b = await getBackend(), dir = String(a.direction || 'down').toLowerCase(), n = num(a.amount ?? 3, 'amount', 1, 50)
    if (!['up', 'down', 'left', 'right'].includes(dir)) throw Error('Kierunek: up, down, left albo right')
    const owned = a.x !== undefined ? await moveTo(b, a.x, a.y) : await agentSpot(b)
    await b.scroll(dir, n)
    await sleep(60); await back(b, owned)
    return { text: `Przewinięto ${dir} o ${n}` }
  },
  async type(a) {
    const b = await getBackend(), text = String(a.text ?? '')
    if (!text) throw Error('Brak tekstu do wpisania')
    if (text.length > 20000) throw Error('Tekst ma ponad 20 000 znaków')
    if (a.paste) {
      const old = await b.clipboard().catch(() => null)
      await b.clipboard(text); await sleep(80)
      await tap(b, a.terminal ? 'ctrl+shift+v' : 'ctrl+v')
      await sleep(300)
      if (typeof old === 'string') await b.clipboard(old).catch(() => {})
      return { text: `Wklejono ${text.length} znaków` }
    }
    const delay = num(a.delay ?? (b.cheapCursor ? 8 : 14), 'delay', 0, 500)
    try {
      for (const ch of text) { if (abort) throw Error('Zatrzymano w trakcie pisania'); await b.char(ch); if (delay) await sleep(delay) }
    } finally { await b.done().catch(() => {}) }
    return { text: `Wpisano ${[...text].length} znaków` }
  },
  async key(a) { const b = await getBackend(), n = num(a.repeat ?? 1, 'repeat', 1, 100); await tap(b, a.keys, n); return { text: `Naciśnięto ${a.keys}${n > 1 ? ' x' + n : ''}` } },
  async hold(a) {
    const b = await getBackend(), ms = num(a.ms ?? 1000, 'ms', 10, 30000), list = common.combo(a.keys)
    await press(b, list, true)
    try { for (let t = 0; t < ms && !abort; t += 50) await sleep(Math.min(50, ms - t)) } finally { await press(b, list, false) }
    return { text: `Przytrzymano ${a.keys} przez ${ms} ms` }
  },
  async key_down(a) { const b = await getBackend(); await press(b, common.combo(a.keys), true); arm(); return { text: `Wciśnięty ${a.keys}. Puść go działaniem key_up (najpóźniej po minucie puszczę go sam)` } },
  async key_up(a) { const b = await getBackend(); await press(b, common.combo(a.keys), false); arm(); return { text: `Puszczony ${a.keys}` } },
  async cursor() {
    const b = await getBackend(), f = await frame()
    if (own(b) && ov?.shown) { const m = toModel(f, { x: ov.x, y: ov.y }); return { text: `Twój kursor: ${m.x},${m.y}`, x: m.x, y: m.y } }
    const c = toModel(f, await b.cursor())
    if (!c) throw Error('Na tym pulpicie nie da się odczytać pozycji kursora. Jest widoczna na zrzucie')
    return { text: `Kursor: ${c.x},${c.y}`, x: c.x, y: c.y }
  },
  async wait(a) { const ms = num(a.ms ?? 1000, 'ms', 0, 30000); for (let t = 0; t < ms && !abort; t += 100) await sleep(Math.min(100, ms - t)); return { text: `Odczekano ${ms} ms` } },
  async windows() {
    const b = await getBackend(), f = await frame(), list = (await b.windows()).filter(w => !String(w.title).startsWith('octo-pulpit-kursor'))
    const rows = list.map(w => ({ ...w, x: Math.round(w.x * f.k), y: Math.round(w.y * f.k), w: Math.round(w.w * f.k), h: Math.round(w.h * f.k) }))
    return { text: rows.length ? rows.map(w => `${w.active ? '*' : ' '} ${w.id}  ${w.app || '?'}  „${w.title}”  ${w.x},${w.y} ${w.w}x${w.h}${w.minimized ? ' (zminimalizowane)' : ''}`).join('\n') : 'Brak okien', windows: rows }
  },
  async focus(a) { const b = await getBackend(); if (!a.id) throw Error('Podaj id okna z listy okien'); await b.activate(a.id); await sleep(150); return { text: `Aktywne okno: ${a.id}` } },
  async info() {
    const b = await getBackend(), f = await frame(), c = await b.cursor().catch(() => null)
    return { text: `Pulpit: ${b.name}, ${f.lw}x${f.lh} punktów, układ współrzędnych dla zrzutów ${f.w}x${f.h} (skala ${f.k.toFixed(3)}). Tryb: ${common.mode()}. Kursor ${c ? 'odczytywany' : 'tylko na zrzucie'}.`, backend: b.name, width: f.w, height: f.h }
  },
  async clipboard_get() { const b = await getBackend(), t = await b.clipboard(); return { text: t ? t.slice(0, 20000) : '(schowek jest pusty)' } },
  async clipboard_set(a) { const b = await getBackend(); await b.clipboard(String(a.text ?? '')); return { text: 'Zapisano w schowku' } },
  async connect() { const b = await getBackend(); await b.prepare(); frameCache = null; const f = await frame(); return { text: `Połączono z pulpitem (${b.name}, ${f.lw}x${f.lh})` } },
  async steps(a, req) {
    const list = Array.isArray(a.list) ? a.list : JSON.parse(String(a.list || '[]'))
    if (!list.length || list.length > 50) throw Error('Podaj od 1 do 50 kroków')
    const done = [], start = Date.now()
    for (const [i, s] of list.entries()) {
      if (abort) throw Error(`Zatrzymano po ${i} krokach`)
      if (Date.now() - start > 120000) throw Error(`Kroki trwały ponad 2 minuty, przerwano po ${i}`)
      const name = String(s?.action || '')
      if (!STEP.has(name)) throw Error(`Krok ${i + 1}: nieznane działanie ${name}`)
      try { done.push(`${i + 1}. ${(await run({ ...req, act: name, args: s }, true)).text}`) } catch (e) { throw Error(`${done.join('\n')}${done.length ? '\n' : ''}Krok ${i + 1} (${name}) nie wyszedł: ${e.message}`) }
    }
    const out = { text: done.join('\n') }
    if (a.shot !== false) { await sleep(250); const s = await ACTIONS.screenshot({ grid: a.grid }); return { ...s, text: out.text + '\n' + s.text } }
    return out
  },
  async release() { await releaseAll(); return { text: 'Puszczono wszystkie klawisze i przyciski' } },
  async status() { return { text: `Działa (${backend?.name || 'jeszcze bez połączenia'}), tryb: ${common.mode()}`, mode: common.mode(), pid: process.pid } }
}
const STEP = new Set(['click', 'move', 'drag', 'down', 'up', 'scroll', 'type', 'key', 'hold', 'key_down', 'key_up', 'wait', 'focus', 'screenshot'])
const INPUT = new Set(['click', 'move', 'drag', 'down', 'up', 'scroll', 'type', 'key', 'hold', 'key_down', 'key_up', 'focus', 'clipboard_set', 'steps', 'connect'])
const LOOK = new Set(['screenshot', 'cursor', 'info', 'windows', 'wait'])
const FREE = new Set(['status', 'release'])

/** Jedno działanie po sprawdzeniu przełącznika, wstrzymania i przejęcia myszy. */
async function run(req, inner = false) {
  const name = req.act, a = req.args || {}
  if (!Object.hasOwn(ACTIONS, name)) throw Error('Nieznane działanie: ' + name)
  if (!FREE.has(name)) {
    const m = common.mode()
    if (m === 'off') throw Error(OFF)
    if (m === 'look' && !LOOK.has(name)) throw Error(LOOK_ONLY)
  }
  if (req.gen !== generation) throw Error('Zatrzymano przez użytkownika')
  current = common.agentName(req.client)
  if (INPUT.has(name)) { held(); await takeover(await getBackend(), !inner) }
  return ACTIONS[name](a, req)
}

// ---------------------------------------------------------------- serwer

let used = Date.now(), queue = Promise.resolve(), server, generation = 0
function status(req, text) {
  const s = { pid: process.pid, backend: backend?.name || '', at: Date.now(), client: common.agentName(req.client), act: req.act, text: String(text).split('\n')[0].slice(0, 200), mode: common.mode() }
  fs.writeFile(P.state, JSON.stringify(s), () => {})
}
function handle(line, sock) {
  let req
  try { req = JSON.parse(line) } catch { return sock.write(JSON.stringify({ ok: false, text: 'Złe zapytanie' }) + '\n') }
  used = Date.now()
  const reply = r => { if (!sock.destroyed) sock.write(JSON.stringify({ id: req.id, ...r }) + '\n') }
  // stop omija kolejkę: przerywa trwające kroki i puszcza wszystko, co wciśnięte
  if (req.act === 'stop') {
    abort = true; quietUntil = Date.now() + 2000; generation++
    return void queue.then(() => releaseAll()).finally(() => { cursorHide(); abort = false; status(req, 'zatrzymano'); reply({ ok: true, text: 'Zatrzymano sterowanie' }) })
  }
  if (req.act === 'ping') return reply({ ok: true, text: 'pong', pid: process.pid })
  req.gen = generation
  queue = queue.then(() => run(req)).then(r => { status(req, r.text); reply({ ok: true, ...r }) }, e => { status(req, 'błąd: ' + e.message); reply({ ok: false, text: e.message }) })
}
async function shutdown(code = 0) {
  try { await releaseAll() } catch { }
  try { await backend?.close() } catch { }
  server?.close()
  for (const f of [P.socket, P.state]) fs.rmSync(f, { force: true })
  app.exit(code)
}
function listen() {
  return new Promise((resolve, reject) => {
    server = net.createServer(sock => {
      let buf = ''
      sock.on('data', d => { buf += d; for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) handle(line, sock) } })
      sock.on('error', () => {})
    })
    server.once('error', e => {
      if (e.code !== 'EADDRINUSE') return reject(e)
      // gniazdo po zmarłym procesie usuwamy, żywemu zostawiamy pole
      const probe = net.connect(P.socket)
      probe.on('connect', () => { probe.destroy(); app.exit(0) })
      probe.on('error', () => { fs.rmSync(P.socket, { force: true }); server.listen(P.socket, resolve) })
    })
    server.listen(P.socket, resolve)
  })
}
process.on('SIGTERM', () => void shutdown(0))
process.on('SIGINT', () => void shutdown(0))
// Electron sam łapie SIGTERM i kończy aplikację, więc sprzątamy też przy wyjściu
app.on('will-quit', () => { for (const f of [P.socket, P.state]) fs.rmSync(f, { force: true }) })
process.on('uncaughtException', e => { try { fs.appendFileSync(P.log, `${new Date().toISOString()} ${e.stack || e}\n`) } catch { } })
app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  fs.mkdirSync(path.dirname(P.socket), { recursive: true, mode: 0o700 })
  await listen()
  fs.chmodSync(P.socket, 0o600)
  setInterval(() => { if (Date.now() - used > IDLE) void shutdown(0) }, Math.min(30000, IDLE / 2)).unref?.()
}).catch(e => { try { fs.appendFileSync(P.log, `${new Date().toISOString()} ${e.stack || e}\n`) } catch { } app.exit(1) })
