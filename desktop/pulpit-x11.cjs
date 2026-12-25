// Klient X11 bez zależności: XTest do myszy i klawiatury, GetImage do zrzutów, EWMH do listy okien.
// Działa na zwykłym X11 i na Xvfb. Na Waylandzie XTest rusza tylko okna XWayland, więc tam idzie portal.
const net = require('node:net'), fs = require('node:fs'), os = require('node:os'), path = require('node:path')
const pad4 = n => (4 - n % 4) % 4

/** Ciasteczko MIT-MAGIC-COOKIE-1 dla ekranu z pliku Xauthority. */
function cookie(display) {
  const file = process.env.XAUTHORITY || path.join(os.homedir(), '.Xauthority')
  let b
  try { b = fs.readFileSync(file) } catch { return null }
  const host = os.hostname()
  for (let o = 0; o + 2 <= b.length;) {
    const family = b.readUInt16BE(o); o += 2
    const parts = []
    for (let i = 0; i < 4; i++) { const n = b.readUInt16BE(o); parts.push(b.subarray(o + 2, o + 2 + n)); o += 2 + n }
    const [addr, number, name, data] = parts
    const local = family === 65535 || (family === 256 && addr.toString() === host)
    if (local && name.toString() === 'MIT-MAGIC-COOKIE-1' && (number.toString() === display || number.length === 0)) return data
  }
  return null
}

class X11 {
  static connect(display = process.env.DISPLAY) {
    const m = /^(?:unix)?:(\d+)(?:\.\d+)?$/.exec(display || '')
    if (!m) return Promise.reject(Error('Brak lokalnego ekranu X11 (DISPLAY=' + (display || '') + ')'))
    return new Promise((resolve, reject) => {
      const sock = net.connect('/tmp/.X11-unix/X' + m[1])
      const x = new X11(sock)
      sock.once('error', e => reject(Error('Nie mogę połączyć się z ekranem ' + display + ': ' + e.message)))
      sock.on('connect', () => {
        const auth = cookie(m[1]), name = Buffer.from(auth ? 'MIT-MAGIC-COOKIE-1' : '')
        const data = auth || Buffer.alloc(0)
        const head = Buffer.alloc(12)
        head.write('l', 0); head.writeUInt16LE(11, 2); head.writeUInt16LE(name.length, 6); head.writeUInt16LE(data.length, 8)
        sock.write(Buffer.concat([head, name, Buffer.alloc(pad4(name.length)), data, Buffer.alloc(pad4(data.length))]))
      })
      x.ready = { resolve: () => resolve(x), reject }
    })
  }
  constructor(sock) {
    this.sock = sock; this.buf = Buffer.alloc(0); this.seq = 0; this.wait = new Map(); this.errors = []
    sock.on('data', d => this.data(d))
    sock.on('close', () => { this.closed = true; for (const w of this.wait.values()) w.reject(Error('Połączenie X11 zamknięte')); this.wait.clear() })
  }
  data(d) {
    this.buf = Buffer.concat([this.buf, d])
    if (this.ready) {
      if (this.buf.length < 8) return
      const total = 8 + 4 * this.buf.readUInt16LE(6)
      if (this.buf.length < total) return
      const r = this.ready; this.ready = null
      if (this.buf[0] !== 1) return r.reject(Error('Serwer X odmówił połączenia: ' + this.buf.toString('latin1', 8, 8 + this.buf[1]).trim()))
      this.setup(this.buf.subarray(0, total)); this.buf = this.buf.subarray(total)
      r.resolve()
    }
    while (this.buf.length >= 32) {
      const kind = this.buf[0], len = kind === 1 || kind === 35 ? 32 + 4 * this.buf.readUInt32LE(4) : 32
      if (this.buf.length < len) return
      const p = this.buf.subarray(0, len); this.buf = this.buf.subarray(len)
      const seq = p.readUInt16LE(2), w = this.wait.get(seq)
      if (kind === 1 && w) { this.wait.delete(seq); w.resolve(p) }
      else if (kind === 0) {
        const e = Object.assign(Error(`Błąd X11 ${p[1]} (żądanie ${p[10]})`), { code: p[1] })
        if (w) { this.wait.delete(seq); w.reject(e) } else this.errors.push(e)
      }
    }
  }
  setup(b) {
    const vendor = b.readUInt16LE(24), formats = b[29]
    this.minKey = b[34]; this.maxKey = b[35]
    const s = 40 + vendor + pad4(vendor) + 8 * formats
    this.root = b.readUInt32LE(s); this.width = b.readUInt16LE(s + 20); this.height = b.readUInt16LE(s + 22); this.depth = b[s + 38]
  }
  /** Wysyła żądanie. `reply`: czy czekać na odpowiedź. */
  req(op, data = 0, body = Buffer.alloc(0), reply = false) {
    const len = 4 + body.length + pad4(body.length), head = Buffer.alloc(4)
    head[0] = op; head[1] = data; head.writeUInt16LE(len / 4, 2)
    this.seq = (this.seq + 1) & 0xffff
    this.sock.write(Buffer.concat([head, body, Buffer.alloc(pad4(body.length))]))
    if (!reply) return Promise.resolve()
    const seq = this.seq
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.wait.delete(seq); reject(Error('Serwer X nie odpowiada')) }, 8000)
      this.wait.set(seq, { resolve: v => { clearTimeout(t); resolve(v) }, reject: e => { clearTimeout(t); reject(e) } })
    })
  }
  u32(...v) { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeUInt32LE(x >>> 0, 4 * i)); return b }
  /** Czeka, aż serwer przerobi wszystko, i zgłasza błąd z żądań bez odpowiedzi. */
  async sync() { this.errors = []; await this.req(43, 0, Buffer.alloc(0), true); if (this.errors.length) throw this.errors[0] }
  async atom(name, only = false) {
    this.atoms ??= new Map()
    if (this.atoms.has(name)) return this.atoms.get(name)
    const n = Buffer.from(name), head = Buffer.alloc(4); head.writeUInt16LE(n.length, 0)
    const id = (await this.req(16, only ? 1 : 0, Buffer.concat([head, n]), true)).readUInt32LE(8)
    this.atoms.set(name, id); return id
  }
  async property(win, name, type = 0, max = 100000) {
    const p = await this.req(20, 0, this.u32(win, await this.atom(name), type, 0, max), true)
    const format = p[1], n = p.readUInt32LE(16)
    return { type: p.readUInt32LE(8), format, data: p.subarray(32, 32 + n * (format / 8)) }
  }
  async extension(name) {
    const n = Buffer.from(name), head = Buffer.alloc(4); head.writeUInt16LE(n.length, 0)
    const p = await this.req(98, 0, Buffer.concat([head, n]), true)
    return p[8] ? p[9] : 0
  }
  async xtest() {
    if (this.xt === undefined) this.xt = await this.extension('XTEST')
    if (!this.xt) throw Error('Serwer X nie ma rozszerzenia XTEST')
    return this.xt
  }
  /** XTestFakeInput: 2/3 klawisz, 4/5 przycisk, 6 ruch (detail 0 = bezwzględny). */
  async fake(type, detail, x = 0, y = 0) {
    const b = Buffer.alloc(32)
    b[0] = type; b[1] = detail; b.writeUInt32LE(0, 4); b.writeUInt32LE(type === 6 ? this.root : 0, 8)
    b.writeInt16LE(x, 20); b.writeInt16LE(y, 22)
    await this.req(await this.xtest(), 2, b)
  }
  async move(x, y) { await this.fake(6, 0, Math.round(x), Math.round(y)); await this.sync() }
  async button(n, down) { await this.fake(down ? 4 : 5, n); await this.sync() }
  async keycode(code, down) { await this.fake(down ? 2 : 3, code); await this.sync() }
  async pointer() {
    const p = await this.req(38, 0, this.u32(this.root), true)
    return { x: p.readInt16LE(16), y: p.readInt16LE(18), child: p.readUInt32LE(12) }
  }
  /** Mapa klawiszy: keysym -> [kod, poziom]. */
  async keymap(fresh = false) {
    if (this.map && !fresh) return this.map
    const count = this.maxKey - this.minKey + 1, b = Buffer.alloc(4); b[0] = this.minKey; b[1] = count
    const p = await this.req(101, 0, b, true), per = p[1]
    this.per = per; this.syms = new Map(); this.map = new Map(); this.spare = []
    for (let k = 0; k < count; k++) {
      const code = this.minKey + k, row = []
      for (let l = 0; l < per; l++) row.push(p.readUInt32LE(32 + 4 * (k * per + l)))
      this.syms.set(code, row)
      if (row.every(s => s === 0)) this.spare.push(code)
      row.slice(0, 2).forEach((s, level) => { if (s && !this.map.has(s)) this.map.set(s, [code, level]) })
    }
    return this.map
  }
  /** Kod klawisza dla keysym. Brakujący znak dostaje na chwilę wolny kod, tak jak robi xdotool. */
  async code(sym) {
    const map = await this.keymap()
    if (map.has(sym)) return map.get(sym)
    const spare = this.spare.at(-1)
    if (!spare) throw Error('Brak wolnego klawisza do wpisania znaku 0x' + sym.toString(16))
    const b = Buffer.alloc(4 + 4 * this.per); b[0] = spare; b[1] = this.per
    for (let l = 0; l < this.per; l++) b.writeUInt32LE(l < 2 ? sym : 0, 4 + 4 * l)
    await this.req(100, 1, b); await this.sync()
    this.borrowed = spare
    // programy dostają MappingNotify i muszą zdążyć przeczytać nową mapę
    await new Promise(r => setTimeout(r, 40))
    map.set(sym, [spare, 0])
    for (const [s, v] of map) if (s !== sym && v[0] === spare) map.delete(s)
    return [spare, 0]
  }
  /** Oddaje pożyczony klawisz. */
  async restore() {
    if (!this.borrowed) return
    const b = Buffer.alloc(4 + 4 * this.per); b[0] = this.borrowed; b[1] = this.per
    await this.req(100, 1, b); await this.sync().catch(() => {})
    this.borrowed = 0; this.map = null
  }
  /** Cały ekran albo obszar jako BGRA. */
  async image(x = 0, y = 0, w = this.width, h = this.height) {
    const b = Buffer.alloc(16)
    b.writeUInt32LE(this.root, 0); b.writeInt16LE(x, 4); b.writeInt16LE(y, 6); b.writeUInt16LE(w, 8); b.writeUInt16LE(h, 10); b.writeUInt32LE(0xffffffff, 12)
    const p = await this.req(73, 2, b, true), depth = p[1], data = p.subarray(32)
    if (depth !== 24 && depth !== 32) throw Error('Nieobsługiwana głębia ekranu: ' + depth)
    if (data.length < w * h * 4) throw Error('Za krótki obraz z serwera X')
    const out = Buffer.from(data.subarray(0, w * h * 4))
    for (let i = 3; i < out.length; i += 4) out[i] = 255
    return { width: w, height: h, bgra: out }
  }
  async geometry(win) {
    const g = await this.req(14, 0, this.u32(win), true)
    const t = Buffer.alloc(12); t.writeUInt32LE(win, 0); t.writeUInt32LE(this.root, 4)
    const p = await this.req(40, 0, t, true)
    return { x: p.readInt16LE(12), y: p.readInt16LE(14), w: g.readUInt16LE(16), h: g.readUInt16LE(18) }
  }
  /** Okna według EWMH. Bez menedżera okien: dzieci korzenia, które mają nazwę. */
  async windows() {
    const list = await this.property(this.root, '_NET_CLIENT_LIST', 33)
    const active = await this.property(this.root, '_NET_ACTIVE_WINDOW', 33)
    const act = active.data.length >= 4 ? active.data.readUInt32LE(0) : 0
    let ids = []
    for (let i = 0; i + 4 <= list.data.length; i += 4) ids.push(list.data.readUInt32LE(i))
    if (!ids.length) {
      const t = await this.req(15, 0, this.u32(this.root), true), n = t.readUInt16LE(16)
      for (let i = 0; i < n; i++) ids.push(t.readUInt32LE(32 + 4 * i))
    }
    const utf8 = await this.atom('UTF8_STRING'), out = []
    for (const id of ids.slice(0, 200)) {
      try {
        let name = (await this.property(id, '_NET_WM_NAME', utf8, 256)).data.toString('utf8')
        if (!name) name = (await this.property(id, 'WM_NAME', 31, 256)).data.toString('latin1')
        const pid = await this.property(id, '_NET_WM_PID', 6, 1), cls = (await this.property(id, 'WM_CLASS', 31, 64)).data.toString('latin1').split('\0').filter(Boolean)
        const attr = await this.req(3, 0, this.u32(id), true)
        if (!name && !cls.length) continue
        if (attr[26] !== 2 && !list.data.length) continue
        out.push({ id: '0x' + id.toString(16), title: name, app: cls.at(-1) || '', pid: pid.data.length >= 4 ? pid.data.readUInt32LE(0) : 0, ...(await this.geometry(id)), active: id === act, minimized: attr[26] !== 2 })
      } catch { /* okno zniknęło w trakcie */ }
    }
    return out
  }
  /** Aktywuje okno przez menedżera okien, a bez niego ustawia fokus wprost. */
  async activate(id) {
    const win = Number(id)
    if (!Number.isInteger(win) || win <= 0) throw Error('Złe okno: ' + id)
    const wm = (await this.property(this.root, '_NET_SUPPORTING_WM_CHECK', 33)).data.length > 0
    if (wm) {
      const e = Buffer.alloc(32)
      e[0] = 33; e[1] = 32; e.writeUInt32LE(win, 4); e.writeUInt32LE(await this.atom('_NET_ACTIVE_WINDOW'), 8); e.writeUInt32LE(2, 12)
      await this.req(25, 0, Buffer.concat([this.u32(this.root, (1 << 20) | (1 << 19)), e]))
    } else {
      await this.req(8, 0, this.u32(win))
      const c = Buffer.alloc(12); c.writeUInt32LE(win, 0); c.writeUInt16LE(0x40, 4); c.writeUInt32LE(0, 8)
      await this.req(12, 0, c)
      await this.req(42, 2, this.u32(win, 0))
    }
    await this.sync()
  }
  close() { this.sock.destroy() }
}

module.exports = { X11 }
