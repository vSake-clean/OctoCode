// Wayland: mysz i klawiatura przez portal RemoteDesktop (KDE, GNOME), okna przez skrypt KWin,
// zrzuty przez Spectacle, grim albo portal Screenshot. Zgoda w okienku systemu potrzebna jest raz,
// potem portal oddaje żeton i kolejne sesje ruszają bez pytania, jeśli pulpit to obsługuje.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const { execFile } = require('node:child_process')
const { fileURLToPath } = require('node:url')
const dbus = require('./pulpit-dbus.cjs')

const PORTAL = { destination: 'org.freedesktop.portal.Desktop', path: '/org/freedesktop/portal/desktop' }
const run = (cmd, args, ms = 15000) => new Promise((resolve, reject) =>
  execFile(cmd, args, { timeout: ms }, (e, out, err) => e ? reject(Object.assign(e, { stderr: String(err) })) : resolve(String(out))))

class Portal {
  constructor(bus, tokenFile) { this.bus = bus; this.tokenFile = tokenFile; this.n = 0; this.streams = [] }
  static async open(tokenFile) {
    const bus = await dbus.connect()
    const p = new Portal(bus, tokenFile)
    await bus.addMatch("type='signal',interface='org.freedesktop.portal.Request',member='Response'")
    await bus.addMatch("type='signal',interface='org.freedesktop.portal.Session',member='Closed'")
    bus.watch(m => { if (m.interface === 'org.freedesktop.portal.Session' && m.member === 'Closed' && m.path === p.session) p.session = '' })
    return p
  }
  /** Wywołanie portalu, które kończy się sygnałem Response. Zgoda użytkownika może potrwać. */
  async request(iface, member, signature, body, options, ms = 180000) {
    const token = `octo${process.pid}_${++this.n}`
    const handle = `/org/freedesktop/portal/desktop/request/${this.bus.name.slice(1).replace(/\./g, '_')}/${token}`
    const answer = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { stop(); reject(Error('Brak odpowiedzi portalu. Okno zgody mogło zostać pod innymi oknami')) }, ms)
      const stop = this.bus.watch(m => {
        if (m.member !== 'Response' || m.path !== handle) return
        clearTimeout(timer); stop()
        const [code, results] = m.body
        if (code === 0) resolve(results)
        else reject(Error(code === 1 ? 'Odmówiono dostępu do pulpitu w okienku systemu' : 'Portal przerwał sesję sterowania'))
      })
    })
    await this.bus.call({ ...PORTAL, interface: 'org.freedesktop.portal.' + iface, member, signature, body: [...body, { ...options, handle_token: ['s', token] }], timeout: 30000 })
    return answer
  }
  token() { try { return JSON.parse(fs.readFileSync(this.tokenFile, 'utf8')).token || '' } catch { return '' } }
  /** Sesja z klawiaturą, myszą i obrazem ekranu. Obraz jest potrzebny, bo bez niego portal nie ustawi kursora w punkcie. */
  async start() {
    if (this.session) return
    const created = await this.request('RemoteDesktop', 'CreateSession', 'a{sv}', [], { session_handle_token: ['s', 'octos' + process.pid + '_' + (++this.n)] })
    this.session = created.session_handle
    const restore = this.token()
    await this.request('RemoteDesktop', 'SelectDevices', 'oa{sv}', [this.session], { types: ['u', 3], persist_mode: ['u', 2], ...(restore ? { restore_token: ['s', restore] } : {}) })
    await this.request('ScreenCast', 'SelectSources', 'oa{sv}', [this.session], { types: ['u', 1], multiple: ['b', true] }).catch(() => {})
    const started = await this.request('RemoteDesktop', 'Start', 'osa{sv}', [this.session, ''], {})
    if (!(started.devices & 2)) throw Error('Portal nie dał dostępu do myszy')
    this.devices = started.devices
    this.streams = (started.streams || []).map(([node, p]) => ({ node, x: p.position?.[0] || 0, y: p.position?.[1] || 0, w: p.size?.[0] || 0, h: p.size?.[1] || 0 }))
    if (started.restore_token) {
      fs.mkdirSync(path.dirname(this.tokenFile), { recursive: true })
      fs.writeFileSync(this.tokenFile, JSON.stringify({ token: started.restore_token }), { mode: 0o600 })
    }
  }
  /** Pulpit w punktach logicznych: prostokąt obejmujący wszystkie udostępnione ekrany. */
  size() {
    if (!this.streams.length) return null
    const r = Math.max(...this.streams.map(s => s.x + s.w)), b = Math.max(...this.streams.map(s => s.y + s.h))
    return { x: Math.min(...this.streams.map(s => s.x)), y: Math.min(...this.streams.map(s => s.y)), w: r, h: b }
  }
  notify(member, signature, args) {
    return this.bus.call({ ...PORTAL, interface: 'org.freedesktop.portal.RemoteDesktop', member, signature, body: [this.session, {}, ...args] })
  }
  async move(x, y) {
    await this.start()
    if (!this.streams.length) throw Error('Portal nie udostępnił obrazu ekranu, więc nie mogę ustawić kursora. Uruchom polecenie jeszcze raz i wybierz ekran w okienku zgody')
    const s = this.streams.find(s => x >= s.x && y >= s.y && x < s.x + s.w && y < s.y + s.h) || this.streams[0]
    await this.notify('NotifyPointerMotionAbsolute', 'oa{sv}udd', [s.node, Math.min(Math.max(x - s.x, 0), s.w - 1), Math.min(Math.max(y - s.y, 0), s.h - 1)])
  }
  /** Przyciski jako kody evdev: 272 lewy, 273 prawy, 274 środkowy. */
  async button(code, down) { await this.start(); await this.notify('NotifyPointerButton', 'oa{sv}iu', [code, down ? 1 : 0]) }
  async scroll(axis, steps) { await this.start(); await this.notify('NotifyPointerAxisDiscrete', 'oa{sv}ui', [axis, steps]) }
  async keysym(sym, down) {
    await this.start()
    if (!(this.devices & 1)) throw Error('Portal nie dał dostępu do klawiatury')
    await this.notify('NotifyKeyboardKeysym', 'oa{sv}iu', [sym, down ? 1 : 0])
  }
  async close() {
    if (this.session) await this.bus.call({ destination: PORTAL.destination, path: this.session, interface: 'org.freedesktop.portal.Session', member: 'Close', timeout: 3000 }).catch(() => {})
    this.session = ''
    this.bus.close()
  }
}

/** Jednorazowy skrypt KWin. Treść woła done(wartość), a wynik wraca do nas przez callDBus. */
async function kwinScript(bus, body) {
  const token = 'k' + Date.now() + Math.random().toString(36).slice(2, 8), name = 'octo-pulpit-' + token
  const iface = 'octo.pulpit.KWin', dir = path.join(os.tmpdir(), 'octo-pulpit-' + process.getuid())
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = path.join(dir, token + '.js')
  fs.writeFileSync(file, `(function () {
  var ws = workspace, list = ws.windowList ? ws.windowList() : ws.clientList(), act = ws.activeWindow || ws.activeClient
  function activate(w) { if (w.minimized) w.minimized = false; if (ws.activeWindow !== undefined) ws.activeWindow = w; else ws.activeClient = w }
  function done(v) { callDBus(${JSON.stringify(bus.name)}, '/octo/pulpit', '${iface}', 'wynik', '${token}', JSON.stringify(v)) }
  ${body}
})()
`)
  const got = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Error('KWin nie odpowiedział na skrypt')), 4000)
    bus.serve('/octo/pulpit', iface, (member, [tok, json]) => { if (member === 'wynik' && tok === token) { clearTimeout(t); resolve(JSON.parse(json)) } })
  })
  const kw = { destination: 'org.kde.KWin', interface: 'org.kde.kwin.Scripting' }
  try {
    const [id] = await bus.call({ ...kw, path: '/Scripting', member: 'loadScript', signature: 'ss', body: [file, name] })
    if (id < 0) throw Error('KWin nie wczytał skryptu')
    // Plasma 6 trzyma skrypt pod /Scripting/ScriptN, Plasma 5 pod /N
    await bus.call({ destination: kw.destination, path: '/Scripting/Script' + id, interface: 'org.kde.kwin.Script', member: 'run' })
      .catch(() => bus.call({ destination: kw.destination, path: '/' + id, interface: 'org.kde.kwin.Script', member: 'run' }))
    return await got
  } finally {
    await bus.call({ ...kw, path: '/Scripting', member: 'unloadScript', signature: 's', body: [name] }).catch(() => {})
    fs.rmSync(file, { force: true })
  }
}

/** Lista okien, pozycja kursora, rozmiar pulpitu i opcjonalnie aktywacja jednego okna. Nasz kursor agenta pomijamy. */
function kwin(bus, target = '') {
  return kwinScript(bus, `var out = [], want = ${JSON.stringify(String(target))}
  for (var i = 0; i < list.length; i++) {
    var w = list[i]
    if (!(w.normalWindow || w.dialog) || w.skipTaskbar || String(w.caption).indexOf('octo-pulpit-kursor') === 0) continue
    var g = w.frameGeometry || w.geometry, id = String(w.internalId)
    if (want && id === want) { activate(w); act = w }
    out.push({ id: id, title: String(w.caption), app: String(w.resourceClass), pid: w.pid, x: g.x, y: g.y, w: g.width, h: g.height, active: w === act, minimized: !!w.minimized })
  }
  var c = ws.cursorPos, vs = ws.virtualScreenSize
  done({ windows: out, cursor: c ? { x: c.x, y: c.y } : null, screen: vs ? { w: vs.width, h: vs.height } : null, active: act ? String(act.internalId) : '' })`)
}

/** Ustawia okno kursora agenta: zawsze na wierzchu, poza paskiem zadań, w danym miejscu. Oddaje fokus poprzedniemu oknu. */
function kwinPlace(bus, caption, rect, prev = '') {
  return kwinScript(bus, `var found = false, prev = ${JSON.stringify(prev)}
  for (var i = 0; i < list.length; i++) {
    var w = list[i]
    if (String(w.caption) !== ${JSON.stringify(caption)}) continue
    found = true
    w.keepAbove = true; w.skipTaskbar = true; w.skipSwitcher = true; w.skipPager = true; w.onAllDesktops = true
    try { w.noBorder = true } catch (e) {}
    w.frameGeometry = { x: ${rect.x}, y: ${rect.y}, width: ${rect.width}, height: ${rect.height} }
    if (act === w && prev) for (var j = 0; j < list.length; j++) if (String(list[j].internalId) === prev) activate(list[j])
  }
  done({ found: found })`)
}

/** Przesuwa okno kursora agenta płynnie z `from` do `to` w `ms`. Klatki liczy licznik w KWin, więc to jeden skrypt na cały ruch. */
function kwinGlide(bus, caption, from, to, size, ms, prev = '') {
  const steps = Math.max(1, Math.round(ms / 16))
  return kwinScript(bus, `var w = null, prev = ${JSON.stringify(prev)}
  for (var i = 0; i < list.length; i++) if (String(list[i].caption) === ${JSON.stringify(caption)}) w = list[i]
  if (!w) done({ found: false })
  else {
    w.keepAbove = true; w.skipTaskbar = true; w.skipSwitcher = true; w.skipPager = true; w.onAllDesktops = true
    try { w.noBorder = true } catch (e) {}
    if (act === w && prev) for (var j = 0; j < list.length; j++) if (String(list[j].internalId) === prev) activate(list[j])
    var n = 0, N = ${steps}, fx = ${Math.round(from.x)}, fy = ${Math.round(from.y)}, tx = ${Math.round(to.x)}, ty = ${Math.round(to.y)}
    var at = function (p) {
      var e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2
      w.frameGeometry = { x: Math.round(fx + (tx - fx) * e), y: Math.round(fy + (ty - fy) * e), width: ${size.width}, height: ${size.height} }
    }
    if (N <= 1) { at(1); done({ found: true }) }
    else {
      var t = new QTimer(); t.interval = 16
      t.timeout.connect(function () { n++; at(n / N); if (n >= N) { t.stop(); done({ found: true }) } })
      at(0); t.start()
    }
  }`)
}

/** Zrzut całego pulpitu do pliku PNG. Zwraca ścieżkę albo rzuca błąd z podpowiedzią. */
async function screenshot(file, bus) {
  const own = process.env.OCTO_PULPIT_SHOT_CMD
  if (own) { await run('/bin/sh', ['-c', own + ' "$1"', 'zrzut', file]); return file }
  const have = async cmd => run('/bin/sh', ['-c', 'command -v ' + cmd]).then(() => true, () => false)
  const desk = (process.env.XDG_CURRENT_DESKTOP || '').toLowerCase()
  if (desk.includes('kde') && await have('spectacle')) {
    await run('spectacle', ['-b', '-n', '-f', '-p', '-o', file], 20000)
    if (fs.existsSync(file)) return file
  }
  if (await have('grim')) { await run('grim', [file]); return file }
  if (bus) {
    // GNOME i inne: portal Screenshot zapisuje plik w Obrazach, więc przenosimy go do siebie
    const p = new Portal(bus, '')
    await bus.addMatch("type='signal',interface='org.freedesktop.portal.Request',member='Response'")
    const r = await p.request('Screenshot', 'Screenshot', 'sa{sv}', [''], { interactive: ['b', false] }, 60000)
    const src = fileURLToPath(r.uri)
    fs.copyFileSync(src, file); fs.rmSync(src, { force: true })
    return file
  }
  throw Error('Nie mam czym zrobić zrzutu ekranu na Waylandzie. Zainstaluj spectacle (KDE) albo grim (Sway, Hyprland)')
}

module.exports = { Portal, kwin, kwinPlace, kwinGlide, kwinScript, screenshot }
