// Most do telefonu. Serwer HTTPS w sieci domowej: telefon dostaje ten sam stan co okno i wysyła te same akcje,
// więc wszystko wykonuje komputer. Domyślnie wyłączony. Telefon paruje się raz: na komputerze trzeba kliknąć Zezwól,
// a oba ekrany pokazują ten sam sześciocyfrowy kod. Potem telefon trzyma losowy klucz, a komputer tylko jego skrót.
const https = require('node:https')
const dgram = require('node:dgram')
const crypto = require('node:crypto')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const os = require('node:os')
const { execFile } = require('node:child_process')
const path = require('node:path')
const { pipeline } = require('node:stream/promises')
const cert = require('./cert.cjs')

const PORT = 8768
const MAX_BODY = 2 << 20, MAX_UPLOAD = 25 << 20, WAIT_PAIR = 120e3, PING = 20e3, GAP = 150
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon', '.apk': 'application/vnd.android.package-archive' }
// interfejsy kontenerów i maszyn wirtualnych tylko by myliły
const VIRTUAL = /^(docker|br-|veth|virbr|vmnet|vboxnet|lxc|lxd|podman|cni|flannel|kube)/
const hash = token => crypto.createHash('sha256').update(String(token)).digest('hex')
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b))

/** Różnice stanu dla jednego telefonu: zmienione klucze najwyższego poziomu i wiadomości od pierwszej zmienionej. */
class Delta {
  constructor() { this.keys = new Map(); this.msgs = null }
  /** `coded` to [klucz, JSON][] i lista JSON wiadomości, liczone raz dla wszystkich telefonów. */
  frame(state, coded) {
    const p = {}, d = [], seen = new Set()
    for (const [k, j] of coded.keys) {
      seen.add(k)
      if (this.keys.get(k) !== j) { this.keys.set(k, j); p[k] = state[k] }
    }
    for (const k of [...this.keys.keys()]) if (!seen.has(k)) { this.keys.delete(k); d.push(k) }
    const list = coded.msgs, old = this.msgs || []
    let f = 0
    while (f < list.length && f < old.length && list[f] === old[f]) f++
    const out = { t: 's' }
    if (Object.keys(p).length) out.p = p
    if (d.length) out.d = d
    // pierwsza ramka zawsze niesie wiadomości, nawet pustą listę: telefon czeka na nią, zanim pokaże okno
    if (!this.msgs || f < list.length || list.length !== old.length) { out.f = f; out.m = (state.messages || []).slice(f) }
    this.msgs = list
    return out.p || out.d || 'f' in out ? out : null
  }
}
function encode(state) {
  const keys = []
  for (const [k, v] of Object.entries(state)) if (k !== 'messages' && v !== undefined) keys.push([k, JSON.stringify(v)])
  return { keys, msgs: (state.messages || []).map(m => JSON.stringify(m)) }
}

class Remote {
  /**
   * o.dir: katalog ustawień, o.data: katalog danych, o.dist: zbudowane okno, o.web: pliki strony telefonu,
   * o.action(v), o.plugin(op, id, name, value) → Promise<string>, o.shot(file) → Promise<string>, o.instructions() → string,
   * o.changed() po każdej zmianie widoku, o.ask(prośba) przy nowej prośbie o parowanie, o.version, o.port, o.name
   */
  constructor(o) {
    this.o = { port: Number(process.env.OCTOCODE_PHONE_PORT) || PORT, name: os.hostname(), version: '', changed() { }, ask() { }, instructions: () => '', ...o }
    this.clients = new Set(); this.pending = new Map(); this.tries = []
    this.last = null; this.coded = null; this.diff = null; this.plugins = null
    this.error = ''; this.discovery = ''
    this.file = path.join(this.o.dir, 'telefon.json')
    try { this.cfg = JSON.parse(fs.readFileSync(this.file, 'utf8')) } catch { this.cfg = {} }
    if (!Array.isArray(this.cfg.devices)) this.cfg.devices = []
  }
  get on() { return !!this.cfg.on }
  save() {
    fs.mkdirSync(this.o.dir, { recursive: true })
    const tmp = this.file + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(this.cfg, null, 1), { mode: 0o600 })
    fs.renameSync(tmp, this.file)
  }
  /** Klucz i certyfikat powstają przy pierwszym włączeniu i zostają, bo telefon zapamiętuje ich odcisk. */
  identity() {
    if (this.id) return this.id
    const file = path.join(this.o.dir, 'telefon-cert.json')
    try {
      const c = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (c.key && c.cert) return this.id = { key: c.key, cert: c.cert, fp: cert.fingerprintOf(c.cert) }
    } catch { }
    const c = cert.create('OctoCode ' + this.o.name)
    fs.mkdirSync(this.o.dir, { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ key: c.key, cert: c.cert }), { mode: 0o600 })
    return this.id = c
  }
  addresses() {
    const out = []
    for (const [name, list] of Object.entries(os.networkInterfaces())) {
      if (VIRTUAL.test(name)) continue
      for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address)
    }
    return out
  }
  /** Sieci, z których może przyjść telefon, jako adres/maska, np. 192.168.1.0/24. */
  nets() {
    const out = new Set()
    for (const [name, list] of Object.entries(os.networkInterfaces())) {
      if (VIRTUAL.test(name)) continue
      for (const a of list || []) {
        if (a.family !== 'IPv4' || a.internal || !a.cidr) continue
        const bits = Number(a.cidr.split('/')[1]), ip = a.address.split('.').reduce((n, x) => n * 256 + Number(x), 0)
        const net = bits ? ip - ip % 2 ** (32 - bits) : 0
        out.add([24, 16, 8, 0].map(s => Math.floor(net / 2 ** s) % 256).join('.') + '/' + bits)
      }
    }
    return [...out]
  }
  view() {
    const online = new Set([...this.clients].map(c => c.device.id))
    return {
      on: this.on, running: !!this.server, port: this.o.port, name: this.o.name, error: this.error, discovery: this.discovery,
      fp: this.on ? this.identity().fp : '', addresses: this.server ? this.addresses() : [], nets: this.server ? this.nets() : [], ufw: !!this.ufw,
      devices: this.cfg.devices.map(d => ({ id: d.id, name: d.name, added: d.added, seen: d.seen, web: !!d.web, online: online.has(d.id) })),
      pending: [...this.pending.values()].map(p => ({ id: p.id, device: p.device, code: p.code, at: p.at }))
    }
  }
  changed() { this.o.changed(this.view()) }

  async enable(on) {
    this.cfg.on = !!on
    this.save()
    if (on) await this.start()
    else await this.stop()
    this.changed()
  }
  async start() {
    if (!this.on || this.server) return
    // ufw domyślnie odrzuca połączenia z sieci, a bez roota nie przeczytamy jego reguł: pokazujemy polecenie
    execFile('systemctl', ['is-active', '--quiet', 'ufw'], { timeout: 3000 }, e => { const on = !e; if (on !== !!this.ufw) { this.ufw = on; this.changed() } })
    let id
    try { id = this.identity() } catch (error) { this.error = 'Nie mogę zapisać certyfikatu: ' + error.message; this.changed(); return }
    const server = https.createServer({ key: id.key, cert: id.cert, minVersion: 'TLSv1.2' }, (req, res) => {
      this.handle(req, res).catch(error => { if (!res.headersSent) json(res, 500, { error: error.message }); else res.destroy() })
    })
    server.headersTimeout = 20e3
    server.requestTimeout = 0 // strumień zdarzeń trwa godzinami
    server.keepAliveTimeout = 30e3
    try {
      await new Promise((ok, fail) => { server.once('error', fail); server.listen(this.o.port, this.o.host || '0.0.0.0', ok) })
    } catch (error) {
      this.error = error.code === 'EADDRINUSE' ? `Port ${this.o.port} jest zajęty. Zamknij drugą kopię OctoCode albo ustaw OCTOCODE_PHONE_PORT.` : error.message
      this.changed()
      return
    }
    server.on('error', () => { })
    if (!this.o.port) this.o.port = server.address().port
    this.server = server
    this.error = ''
    this.listenUdp()
    void this.sweep()
  }
  async stop() {
    for (const p of this.pending.values()) this.answer(p.id, false, true)
    for (const c of this.clients) c.res.destroy()
    this.clients.clear()
    this.udp?.close(); this.udp = null
    const s = this.server
    this.server = null
    if (s) { s.closeAllConnections?.(); await new Promise(r => s.close(() => r())) }
  }
  /** Telefon szuka komputera rozgłoszeniem UDP. Odpowiedź podaje odcisk, więc zmiana adresu IP niczego nie psuje. */
  listenUdp() {
    const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    udp.on('error', error => { this.discovery = error.message; udp.close(); if (this.udp === udp) this.udp = null; this.changed() })
    udp.on('message', (msg, from) => {
      let q
      try { q = JSON.parse(msg) } catch { return }
      if (q?.octo !== 'szukam' || msg.length > 512) return
      udp.send(JSON.stringify({ octo: 'jestem', name: this.o.name, port: this.o.port, fp: this.identity().fp, version: this.o.version }), from.port, from.address)
    })
    udp.bind(this.o.port, () => { this.discovery = '' })
    this.udp = udp
  }
  /** Pliki z telefonu leżą tydzień. */
  async sweep() {
    const dir = path.join(this.o.data, 'telefon')
    try {
      for (const f of await fsp.readdir(dir)) {
        const file = path.join(dir, f)
        if ((await fsp.stat(file)).mtimeMs < Date.now() - 7 * 864e5) await fsp.unlink(file)
      }
    } catch { }
  }

  // --- stan z procesu głównego
  state(s) {
    this.last = s; this.coded = null
    for (const c of this.clients) this.schedule(c)
  }
  phoneView(s) { const { initial, ...rest } = s; return { ...rest, instructions: this.o.instructions() } }
  frameFor(c) {
    if (!this.last) return null
    if (!this.coded) { this.phoneState = this.phoneView(this.last); this.coded = encode(this.phoneState) }
    return c.delta.frame(this.phoneState, this.coded)
  }
  /** Najwyżej jedna ramka stanu na 150 ms. Wolny telefon dostaje od razu najnowszy stan zamiast zaległych. */
  schedule(c) {
    if (c.timer || c.blocked) return
    c.timer = setTimeout(() => {
      c.timer = null
      if (c.res.writableNeedDrain) { c.blocked = true; c.res.once('drain', () => { c.blocked = false; this.schedule(c) }); return }
      c.next = Date.now() + GAP
      const f = this.frameFor(c)
      if (f) write(c, f)
    }, Math.max(0, c.next - Date.now()))
  }
  emit(t, v) {
    if (t === 'diff') this.diff = v
    if (t === 'plugins') this.plugins = v
    if (t === 'pulpit') this.desk = v
    for (const c of this.clients) write(c, { t, v })
  }

  // --- parowanie
  auth(req) {
    let token = /^Bearer ([\w-]{20,200})$/.exec(req.headers.authorization || '')?.[1]
    if (!token) token = /(?:^|;\s*)octo=([\w-]{20,200})/.exec(req.headers.cookie || '')?.[1]
    if (!token) return null
    const h = hash(token), d = this.cfg.devices.find(x => same(x.hash, h))
    if (d && Date.now() - (d.seen || 0) > 60e3) { d.seen = Date.now(); try { this.save() } catch { } }
    return d || null
  }
  async pair(req, res) {
    const b = await body(req, 4096).catch(() => null)
    const device = String(b?.device || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) || 'Telefon'
    if (!b || !/^[0-9a-f]{16,64}$/i.test(b.nonce || '')) return json(res, 400, { error: 'Zła prośba o parowanie' })
    const now = Date.now()
    this.tries = this.tries.filter(t => now - t < 60e3)
    if (this.tries.length >= 6 || this.pending.size >= 3) return json(res, 429, { error: 'Za dużo prób, spróbuj za minutę' })
    this.tries.push(now)
    const p = { id: crypto.randomBytes(8).toString('hex'), device, code: b.web ? '' : cert.code(this.identity().fp, b.nonce), at: now, res, web: !!b.web }
    p.timer = setTimeout(() => this.answer(p.id, false, false, 'Nikt nie potwierdził na komputerze'), WAIT_PAIR)
    res.on('close', () => { if (this.pending.has(p.id)) { clearTimeout(p.timer); this.pending.delete(p.id); this.changed() } })
    this.pending.set(p.id, p)
    this.changed()
    this.o.ask(p)
  }
  /** Odpowiedź z komputera. Zgoda daje telefonowi nowy klucz, który komputer zapisuje tylko jako skrót. */
  answer(id, ok, quiet = false, why = 'Odrzucono na komputerze') {
    const p = this.pending.get(id)
    if (!p) return false
    this.pending.delete(id)
    clearTimeout(p.timer)
    if (!ok) json(p.res, 403, { error: why })
    else {
      const token = crypto.randomBytes(32).toString('base64url'), device = { id: crypto.randomBytes(6).toString('hex'), name: p.device, hash: hash(token), added: Date.now(), seen: Date.now(), web: p.web }
      this.cfg.devices.push(device)
      this.save()
      // strona w przeglądarce nie ustawi nagłówka przy wczytywaniu skryptów, więc dostaje ciasteczko
      if (p.web) p.res.setHeader('Set-Cookie', `octo=${token}; Path=/; Max-Age=315360000; Secure; HttpOnly; SameSite=Strict`)
      json(p.res, 200, { token, id: device.id, name: this.o.name, fp: this.identity().fp })
    }
    if (!quiet) this.changed()
    return true
  }
  forget(id) {
    const before = this.cfg.devices.length
    this.cfg.devices = this.cfg.devices.filter(d => d.id !== id)
    if (this.cfg.devices.length === before) return false
    this.save()
    for (const c of this.clients) if (c.device.id === id) { c.res.destroy(); this.clients.delete(c) }
    this.changed()
    return true
  }

  // --- zapytania
  async handle(req, res) {
    const url = new URL(req.url, 'https://telefon'), route = url.pathname, post = req.method === 'POST'
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Frame-Options', 'DENY')
    if (route === '/api/hello') return json(res, 200, { app: 'OctoCode', name: this.o.name, version: this.o.version, fp: this.identity().fp })
    if (route === '/api/pair' && post) return this.pair(req, res)
    const device = this.auth(req)
    if (!device) {
      if (route.startsWith('/api/')) return json(res, 401, { error: 'Telefon nie jest sparowany' })
      // strona parowania dla przeglądarki; aplikacja ma własną kopię
      if (route === '/' || route === '/index.html') return file(res, path.join(this.o.web, 'pair.html'), "default-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'")
      if (route === '/pair.js' || route === '/pair.css' || route === '/octo.svg') return file(res, path.join(this.o.web, route.slice(1)))
      return json(res, 401, { error: 'Telefon nie jest sparowany' })
    }
    // zapytania z przeglądarki muszą mieć własny nagłówek, więc obca strona ich nie podrobi
    if (route.startsWith('/api/') && !req.headers.authorization && req.headers['x-octo'] !== '1') return json(res, 403, { error: 'Brak nagłówka X-Octo' })
    if (route === '/api/events' && req.method === 'GET') return this.events(req, res, device)
    if (post && route === '/api/action') {
      const v = await body(req, MAX_BODY)
      if (!v || typeof v.action !== 'string' || v.action === 'lang' || v.action.startsWith('plugin')) return json(res, 400, { error: 'Niedozwolona akcja' })
      this.o.action(v)
      return json(res, 200, { ok: true })
    }
    if (post && route === '/api/plugin') {
      const v = await body(req, MAX_BODY)
      if (v?.op === 'folder') return json(res, 200, { error: 'Plugin z folderu instaluje się na komputerze' })
      return json(res, 200, { error: await this.o.plugin(String(v?.op || ''), v?.id, v?.name, v?.value) })
    }
    // sterowanie pulpitem: polecenia podłączenia agentów i Zatrzymaj
    if (post && route === '/api/pulpit') {
      const op = String((await body(req, 8192))?.op || '')
      if (op !== 'setup' && op !== 'stop') return json(res, 400, { error: 'Niedozwolona akcja' })
      return json(res, 200, { v: await this.o.pulpit?.(op) ?? null })
    }
    if (post && route === '/api/shot') return json(res, 200, { data: await this.o.shot(String((await body(req, 8192))?.file || '')) })
    if (post && route === '/api/upload') return this.upload(req, res, url.searchParams.get('name') || 'plik')
    if (post && route === '/api/dirs') return json(res, 200, await dirs(String((await body(req, 8192))?.path || '') || this.last?.cwd || os.homedir()))
    if (post && route === '/api/unpair') { res.setHeader('Set-Cookie', 'octo=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict'); json(res, 200, { ok: true }); this.forget(device.id); return }
    if (req.method !== 'GET') return json(res, 404, { error: 'Nie ma takiej ścieżki' })
    // okno: to samo co na komputerze, z warstwą telefonu przed skryptem aplikacji
    if (route === '/' || route === '/index.html') {
      const html = await fsp.readFile(path.join(this.o.dist, 'index.html'), 'utf8')
      // okno na komputerze nie łączy się z siecią, a przeglądarka w telefonie pobiera stan z tego samego adresu
      return send(res, 200, MIME['.html'], html.replace(/<script/, '<script src="./phone.js"></script>\n  <script').replace("default-src 'none';", "default-src 'none'; connect-src 'self';"))
    }
    if (route === '/phone.js') return file(res, path.join(this.o.web, 'shim.js'))
    if (route === '/pair.js' || route === '/pair.css' || route === '/octo.svg') return file(res, path.join(this.o.web, route.slice(1)))
    if (route.startsWith('/assets/')) {
      const base = path.join(this.o.dist, 'assets')
      let target
      try { target = path.resolve(base, decodeURIComponent(route.slice(8))) } catch { target = '' }
      if (!target.startsWith(base + path.sep) || target.includes('\0')) return json(res, 404, { error: 'Nie ma takiego pliku' })
      return file(res, target, '', true)
    }
    return json(res, 404, { error: 'Nie ma takiej ścieżki' })
  }
  events(req, res, device) {
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' })
    res.socket?.setNoDelay(true)
    res.socket?.setKeepAlive(true, 10e3)
    const c = { res, device, delta: new Delta(), next: 0, timer: null, blocked: false }
    this.clients.add(c)
    write(c, { t: 'hello', name: this.o.name, version: this.o.version, device: device.name })
    if (this.diff) write(c, { t: 'diff', v: this.diff })
    if (this.plugins) write(c, { t: 'plugins', v: this.plugins })
    write(c, { t: 'pulpit', v: this.desk ?? null })
    const f = this.frameFor(c)
    if (f) write(c, f)
    const ping = setInterval(() => write(c, { t: 'ping' }), PING)
    const end = () => { clearInterval(ping); clearTimeout(c.timer); if (this.clients.delete(c)) this.changed() }
    res.on('close', end)
    req.on('close', end)
    this.changed()
  }
  async upload(req, res, name) {
    if (Number(req.headers['content-length']) > MAX_UPLOAD) return json(res, 413, { error: 'Plik ma ponad 25 MB' })
    const dir = path.join(this.o.data, 'telefon')
    await fsp.mkdir(dir, { recursive: true, mode: 0o700 })
    const safe = path.basename(name).replace(/[^\p{L}\p{N}._-]+/gu, '_').replace(/^\.+/, '').slice(-80) || 'plik'
    const target = path.join(dir, Date.now() + '-' + safe)
    let size = 0
    try {
      await pipeline(req, async function* (source) {
        for await (const chunk of source) { size += chunk.length; if (size > MAX_UPLOAD) throw Error('Plik ma ponad 25 MB'); yield chunk }
      }, fs.createWriteStream(target, { mode: 0o600 }))
    } catch (error) {
      await fsp.rm(target, { force: true })
      return json(res, 413, { error: error.message })
    }
    return json(res, 200, { path: target })
  }
}

function write(c, frame) { if (!c.res.destroyed) c.res.write(JSON.stringify(frame) + '\n') }
function send(res, status, type, data, extra = {}) {
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(data), ...extra })
  res.end(data)
}
const json = (res, status, v) => { if (!res.headersSent && !res.destroyed) send(res, status, 'application/json; charset=utf-8', JSON.stringify(v)) }
/** Plik o ścieżce ustalonej przez serwer. Ścieżki z adresu sprawdza wołający. */
async function file(res, target, csp = '', immutable = false) {
  let data
  try { data = await fsp.readFile(target) } catch { return json(res, 404, { error: 'Nie ma takiego pliku' }) }
  const extra = csp ? { 'Content-Security-Policy': csp } : {}
  if (immutable) extra['Cache-Control'] = 'max-age=31536000, immutable'
  send(res, 200, MIME[path.extname(target)] || 'application/octet-stream', data, extra)
}
function body(req, limit) {
  return new Promise((ok, fail) => {
    const parts = []
    let size = 0
    req.on('data', chunk => { size += chunk.length; if (size > limit) { fail(Error('Za duże zapytanie')); req.destroy() } else parts.push(chunk) })
    req.on('end', () => { try { ok(size ? JSON.parse(Buffer.concat(parts)) : null) } catch (error) { fail(error) } })
    req.on('error', fail)
  })
}
/** Foldery do wyboru katalogu roboczego z telefonu. Ukryte pomijamy. */
async function dirs(where) {
  const target = path.resolve(where.replace(/^~(?=\/|$)/, os.homedir()))
  let list = []
  try { list = (await fsp.readdir(target, { withFileTypes: true })).filter(d => d.isDirectory() && !d.name.startsWith('.')).map(d => d.name).sort((a, b) => a.localeCompare(b)).slice(0, 500) } catch (error) { return { path: target, parent: path.dirname(target), dirs: [], error: error.code === 'ENOENT' ? 'Nie ma takiego folderu' : 'Brak dostępu do folderu' } }
  return { path: target, parent: path.dirname(target), dirs: list }
}
module.exports = { Remote, Delta, encode, PORT }
