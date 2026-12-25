// Mały klient D-Bus bez zależności: magistrala sesji, wywołania metod, sygnały i własne obiekty.
// Sterowanie pulpitem rozmawia przez niego z portalem RemoteDesktop i ze skryptami KWin.
const net = require('node:net')

/** Koniec jednego pełnego typu w sygnaturze, zaczynając od `i`. */
function typeEnd(sig, i) {
  const c = sig[i]
  if (c === 'a') return typeEnd(sig, i + 1)
  if (c === '(' || c === '{') {
    const close = c === '(' ? ')' : '}'
    let j = i + 1
    while (sig[j] !== close) { if (j >= sig.length) throw Error('Zła sygnatura: ' + sig); j = typeEnd(sig, j) }
    return j + 1
  }
  if (!'ybnqiuxtdsogvh'.includes(c)) throw Error('Zła sygnatura: ' + sig)
  return i + 1
}
function split(sig) {
  const out = []
  for (let i = 0; i < sig.length;) { const j = typeEnd(sig, i); out.push(sig.slice(i, j)); i = j }
  return out
}
const ALIGN = { y: 1, b: 4, n: 2, q: 2, i: 4, u: 4, x: 8, t: 8, d: 8, s: 4, o: 4, g: 1, v: 1, h: 4, a: 4, '(': 8, '{': 8 }

class Writer {
  constructor() { this.buf = Buffer.alloc(512); this.len = 0 }
  room(n) {
    if (this.len + n <= this.buf.length) return
    const b = Buffer.alloc(Math.max(this.buf.length * 2, this.len + n)); this.buf.copy(b, 0, 0, this.len); this.buf = b
  }
  align(n) { const pad = (n - this.len % n) % n; this.room(pad); this.buf.fill(0, this.len, this.len + pad); this.len += pad }
  put(n, f) { this.align(n); this.room(n); f(this.buf, this.len); this.len += n }
  bytes(b) { this.room(b.length); b.copy(this.buf, this.len); this.len += b.length }
  value(t, v) {
    switch (t[0]) {
      case 'y': return this.put(1, (b, o) => b.writeUInt8(v & 255, o))
      case 'b': return this.put(4, (b, o) => b.writeUInt32LE(v ? 1 : 0, o))
      case 'n': return this.put(2, (b, o) => b.writeInt16LE(v, o))
      case 'q': return this.put(2, (b, o) => b.writeUInt16LE(v, o))
      case 'i': return this.put(4, (b, o) => b.writeInt32LE(v, o))
      case 'u': case 'h': return this.put(4, (b, o) => b.writeUInt32LE(v >>> 0, o))
      case 'x': return this.put(8, (b, o) => b.writeBigInt64LE(BigInt(v), o))
      case 't': return this.put(8, (b, o) => b.writeBigUInt64LE(BigInt(v), o))
      case 'd': return this.put(8, (b, o) => b.writeDoubleLE(v, o))
      case 's': case 'o': {
        const s = Buffer.from(String(v)); this.put(4, (b, o) => b.writeUInt32LE(s.length, o)); this.bytes(s); this.bytes(Buffer.from([0])); return
      }
      case 'g': { const s = Buffer.from(v); this.value('y', s.length); this.bytes(s); this.bytes(Buffer.from([0])); return }
      // wariant: [sygnatura, wartość]
      case 'v': { this.value('g', v[0]); return this.value(v[0], v[1]) }
      case '(': { const parts = split(t.slice(1, -1)); this.align(8); parts.forEach((p, i) => this.value(p, v[i])); return }
      case 'a': {
        const inner = t.slice(1)
        this.align(4); const at = this.len; this.put(4, () => {})
        this.align(ALIGN[inner[0]]); const start = this.len
        if (inner[0] === '{') {
          const [k, val] = split(inner.slice(1, -1))
          for (const [key, item] of Array.isArray(v) ? v : Object.entries(v)) { this.align(8); this.value(k, key); this.value(val, item) }
        } else for (const item of v) this.value(inner, item)
        this.buf.writeUInt32LE(this.len - start, at)
        return
      }
    }
    throw Error('Nieznany typ ' + t)
  }
}

class Reader {
  constructor(buf, le = true, pos = 0) { this.buf = buf; this.le = le; this.pos = pos }
  align(n) { this.pos += (n - this.pos % n) % n }
  num(n, name) { this.align(n); const v = this.buf['read' + name + (n > 1 ? (this.le ? 'LE' : 'BE') : '')](this.pos); this.pos += n; return v }
  value(t) {
    switch (t[0]) {
      case 'y': return this.num(1, 'UInt8')
      case 'b': return this.num(4, 'UInt32') !== 0
      case 'n': return this.num(2, 'Int16')
      case 'q': return this.num(2, 'UInt16')
      case 'i': return this.num(4, 'Int32')
      case 'u': case 'h': return this.num(4, 'UInt32')
      case 'x': return Number(this.num(8, 'BigInt64'))
      case 't': return Number(this.num(8, 'BigUInt64'))
      case 'd': return this.num(8, 'Double')
      case 's': case 'o': { const n = this.num(4, 'UInt32'); const s = this.buf.toString('utf8', this.pos, this.pos + n); this.pos += n + 1; return s }
      case 'g': { const n = this.num(1, 'UInt8'); const s = this.buf.toString('latin1', this.pos, this.pos + n); this.pos += n + 1; return s }
      // wariant oddajemy jako samą wartość
      case 'v': return this.value(this.value('g'))
      case '(': { this.align(8); return split(t.slice(1, -1)).map(p => this.value(p)) }
      case 'a': {
        const inner = t.slice(1), n = this.num(4, 'UInt32')
        this.align(ALIGN[inner[0]]); const end = this.pos + n
        if (inner[0] === '{') {
          const [k, val] = split(inner.slice(1, -1)), out = {}
          while (this.pos < end) { this.align(8); const key = this.value(k); out[key] = this.value(val) }
          return out
        }
        const out = []
        while (this.pos < end) out.push(this.value(inner))
        return out
      }
    }
    throw Error('Nieznany typ ' + t)
  }
}

const FIELDS = { path: [1, 'o'], interface: [2, 's'], member: [3, 's'], error: [4, 's'], replySerial: [5, 'u'], destination: [6, 's'], sender: [7, 's'], signature: [8, 'g'] }
const NAMES = Object.fromEntries(Object.entries(FIELDS).map(([k, [code]]) => [code, k]))
const TYPES = { call: 1, return: 2, error: 3, signal: 4 }

/** Ramka wiadomości D-Bus: nagłówek, pola i treść, zawsze little endian. */
function encode(m, serial) {
  const body = new Writer(), sig = m.signature || ''
  split(sig).forEach((t, i) => body.value(t, m.body[i]))
  const fields = Object.entries(FIELDS).filter(([k]) => m[k] !== undefined && m[k] !== '').map(([k, [code, t]]) => [code, [t, m[k]]])
  const w = new Writer()
  w.value('y', 0x6c); w.value('y', TYPES[m.type]); w.value('y', m.flags || 0); w.value('y', 1)
  w.value('u', body.len); w.value('u', serial)
  w.value('a(yv)', fields)
  w.align(8)
  w.bytes(body.buf.subarray(0, body.len))
  return w.buf.subarray(0, w.len)
}
/** Długość pierwszej pełnej wiadomości w buforze albo 0, gdy jeszcze nie doszła. */
function frameLength(buf) {
  if (buf.length < 16) return 0
  const le = buf[0] === 0x6c, u32 = o => le ? buf.readUInt32LE(o) : buf.readUInt32BE(o)
  const head = 16 + u32(12), total = head + (8 - head % 8) % 8 + u32(4)
  return buf.length >= total ? total : 0
}
function decode(buf) {
  const le = buf[0] === 0x6c, r = new Reader(buf, le, 12)
  const m = { type: Object.keys(TYPES).find(k => TYPES[k] === buf[1]), flags: buf[2], serial: le ? buf.readUInt32LE(8) : buf.readUInt32BE(8) }
  for (const [code, value] of r.value('a(yv)')) if (NAMES[code]) m[NAMES[code]] = value
  r.align(8)
  m.body = split(m.signature || '').map(t => r.value(t))
  return m
}

function address(text) {
  for (const part of String(text || '').split(';')) {
    const [kind, rest = ''] = part.split(':'), kv = Object.fromEntries(rest.split(',').map(x => x.split('=')).map(([k, v]) => [k, decodeURIComponent(v || '')]))
    if (kind === 'unix' && kv.path) return kv.path
    if (kind === 'unix' && kv.abstract) return '\0' + kv.abstract
  }
  throw Error('Nie znam adresu magistrali D-Bus: ' + text)
}

class Bus {
  constructor(sock) {
    this.sock = sock; this.serial = 1; this.calls = new Map(); this.objects = new Map(); this.watchers = new Set(); this.buf = Buffer.alloc(0); this.name = ''
    sock.on('data', d => this.data(d))
    sock.on('close', () => { for (const c of this.calls.values()) c.reject(Error('Połączenie D-Bus zamknięte')); this.calls.clear(); this.closed = true })
    sock.on('error', () => {})
  }
  data(d) {
    this.buf = Buffer.concat([this.buf, d])
    for (let n = frameLength(this.buf); n; n = frameLength(this.buf)) {
      const frame = this.buf.subarray(0, n); this.buf = this.buf.subarray(n)
      let m
      try { m = decode(frame) } catch { continue }
      this.message(m)
    }
  }
  message(m) {
    if (m.type === 'return' || m.type === 'error') {
      const c = this.calls.get(m.replySerial)
      if (!c) return
      this.calls.delete(m.replySerial)
      return m.type === 'return' ? c.resolve(m.body) : c.reject(Object.assign(Error(`${m.error}: ${m.body[0] ?? ''}`), { dbus: m.error }))
    }
    if (m.type === 'signal') { for (const w of [...this.watchers]) w(m); return }
    if (m.type === 'call') {
      const handler = this.objects.get(m.path + '|' + m.interface)
      const reply = (fields) => { if (!(m.flags & 1)) this.send({ type: 'return', destination: m.sender, replySerial: m.serial, ...fields }) }
      if (!handler) return m.flags & 1 ? undefined : this.send({ type: 'error', destination: m.sender, replySerial: m.serial, error: 'org.freedesktop.DBus.Error.UnknownMethod', signature: 's', body: ['Brak obiektu'] })
      Promise.resolve().then(() => handler(m.member, m.body, m)).then(r => reply(r || {}), e => {
        if (!(m.flags & 1)) this.send({ type: 'error', destination: m.sender, replySerial: m.serial, error: 'org.freedesktop.DBus.Error.Failed', signature: 's', body: [String(e?.message || e)] })
      })
    }
  }
  send(m) { const serial = this.serial++; this.sock.write(encode({ body: [], ...m }, serial)); return serial }
  /** Wywołanie metody. Zwraca tablicę wartości z odpowiedzi. */
  call({ destination, path, interface: iface, member, signature = '', body = [], timeout = 30000 }) {
    if (this.closed) return Promise.reject(Error('Połączenie D-Bus zamknięte'))
    return new Promise((resolve, reject) => {
      const serial = this.send({ type: 'call', destination, path, interface: iface, member, signature, body })
      const timer = setTimeout(() => { this.calls.delete(serial); reject(Error(`D-Bus ${member}: brak odpowiedzi`)) }, timeout)
      this.calls.set(serial, { resolve: v => { clearTimeout(timer); resolve(v) }, reject: e => { clearTimeout(timer); reject(e) } })
    })
  }
  addMatch(rule) { return this.call({ destination: 'org.freedesktop.DBus', path: '/org/freedesktop/DBus', interface: 'org.freedesktop.DBus', member: 'AddMatch', signature: 's', body: [rule] }) }
  removeMatch(rule) { return this.call({ destination: 'org.freedesktop.DBus', path: '/org/freedesktop/DBus', interface: 'org.freedesktop.DBus', member: 'RemoveMatch', signature: 's', body: [rule] }).catch(() => {}) }
  /** Słuchacz sygnałów. Zwraca funkcję, która go odłącza. */
  watch(f) { this.watchers.add(f); return () => this.watchers.delete(f) }
  /** Własny obiekt: handler(member, args) zwraca { signature, body } albo nic. */
  serve(path, iface, handler) { this.objects.set(path + '|' + iface, handler) }
  close() { this.sock.destroy() }
}

/** Połączenie z magistralą sesji (albo podaną). Uwierzytelnienie EXTERNAL po numerze użytkownika. */
function connect(addr = process.env.DBUS_SESSION_BUS_ADDRESS || `unix:path=/run/user/${process.getuid()}/bus`) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(address(addr))
    let text = '', done = false
    const fail = e => { if (!done) { done = true; sock.destroy(); reject(e) } }
    const timer = setTimeout(() => fail(Error('D-Bus nie odpowiada')), 5000)
    sock.once('error', fail)
    sock.on('connect', () => sock.write('\0AUTH EXTERNAL ' + Buffer.from(String(process.getuid())).toString('hex') + '\r\n'))
    const auth = d => {
      text += d.toString('latin1')
      if (!text.includes('\r\n')) return
      sock.off('data', auth)
      if (!text.startsWith('OK ')) return fail(Error('D-Bus odrzucił uwierzytelnienie: ' + text.trim()))
      sock.write('BEGIN\r\n')
      clearTimeout(timer); done = true
      const bus = new Bus(sock)
      bus.call({ destination: 'org.freedesktop.DBus', path: '/org/freedesktop/DBus', interface: 'org.freedesktop.DBus', member: 'Hello' })
        .then(([name]) => { bus.name = name; resolve(bus) }, reject)
    }
    sock.on('data', auth)
  })
}

module.exports = { connect, encode, decode, frameLength, split, Writer, Reader }
