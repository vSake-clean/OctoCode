// Łączniki między scenkami Octo: puste końce, płynność, kadr i nietknięte oczy. Bez okna i bez silnika.
// LACZNIKI_PNG=/folder zapisuje dodatkowo klatki każdego łącznika jako obraz.
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')
const ts = require('typescript')
const assert = require('node:assert/strict')
const { test } = require('node:test')
require.extensions['.ts'] = require.extensions['.tsx'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
}).outputText, file)
const { ACTS, Stage } = require('../desktop/octo-acts.tsx')
const { BRIDGES, bridgeFor } = require('../desktop/octo-bridges.tsx')

const VIEW = { x: -2, y: -4, w: 19, h: 12 }, EPS = 1e-6
const at = (b, k) => { const s = new Stage(); b.play(s, k); return s }
const steps = b => { const n = Math.ceil(b.len * 60); return Array.from({ length: n + 1 }, (_, i) => i / n) }
const color = c => {
  if (c[0] === '#') return [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)).concat(1)
  const m = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(c); assert.ok(m, 'nieznany kolor: ' + c); return m.slice(1).map(Number)
}
/** Rasteryzator: px pikseli na kratkę, zaokrąglanie jak w draw() z octo.tsx. */
function raster(list, px, bg = [30, 31, 40]) {
  const w = VIEW.w * px, h = VIEW.h * px, d = new Float32Array(w * h * 3).map((_, i) => bg[i % 3])
  for (const [x, y, rw, rh, c] of list) {
    const [r, g, b, a] = color(c), X = Math.round((x - VIEW.x) * px), Y = Math.round((y - VIEW.y) * px)
    const X1 = Math.max(X + 1, Math.round((x + rw - VIEW.x) * px)), Y1 = Math.max(Y + 1, Math.round((y + rh - VIEW.y) * px))
    for (let j = Math.max(0, Y); j < Math.min(h, Y1); j++) for (let i = Math.max(0, X); i < Math.min(w, X1); i++) [r, g, b].forEach((v, q) => { const o = (j * w + i) * 3 + q; d[o] += (v - d[o]) * a })
  }
  return { w, h, d }
}
/** Zmiana obrazu w kratkach: 1 = jedna kratka przeszła z czerni w biel. */
const diff = (a, b, px) => { let n = 0; for (let i = 0; i < a.d.length; i++) n += Math.abs(a.d[i] - b.d[i]); return n / 765 / px / px }
const all = s => [...s.back, ...s.front]

test('łączniki: kontrakt i puste końce', () => {
  assert.equal(new Set(BRIDGES.map(b => b.id)).size, BRIDGES.length); assert.ok(BRIDGES.length >= 12)
  for (const b of BRIDGES) {
    assert.ok(b.len >= .45 && b.len <= .8, b.id)
    for (const k of [0, 1]) { const s = at(b, k); assert.equal(all(s).length, 0, b.id); assert.equal(Math.abs(s.dx) + Math.abs(s.dy), 0, b.id); assert.equal(s.tent, null, b.id) }
    assert.ok(steps(b).some(k => all(at(b, k)).length), b.id + ' nic nie rysuje')
  }
})

test('łączniki: brak skoków co 1/60 s', () => {
  for (const b of BRIDGES) {
    let last = null, was = null, top = 0
    for (const k of steps(b)) {
      const s = at(b, k), img = raster(all(s), 8)
      if (last) {
        assert.ok(Math.hypot(s.dx - last.dx, s.dy - last.dy) < .2, `${b.id} k=${k}: skok ciała`)
        const v = diff(img, was, 8); top = Math.max(top, v); assert.ok(v < 9, `${b.id} k=${k}: skok obrazu ${v.toFixed(2)}`)
        // Pierwszy i ostatni krok styka się z pustą sceną.
        if (k === 1 || last.k === 0) assert.ok(v < 1.2, `${b.id} k=${k}: efekt nie gaśnie do zera (${v.toFixed(2)})`)
      }
      last = { dx: s.dx, dy: s.dy, k }; was = img
    }
    if (process.env.LACZNIKI_PNG) console.log(b.id, 'największa zmiana', top.toFixed(2))
  }
})

test('łączniki: kadr i oczy', () => {
  for (const b of BRIDGES) for (let i = 0; i <= 240; i++) {
    const k = i / 240, s = at(b, k), id = `${b.id} k=${k}`
    assert.deepEqual([s.eyes, s.legs, s.hat, s.alpha, s.tint, s.tent], ['open', 0, false, 1, '', null], id)
    assert.ok(Math.abs(s.dx) <= 1 && Math.abs(s.dy) <= 1, id)
    for (const [x, y, w, h, c] of all(s)) { color(c); assert.ok([x, y, w, h].every(Number.isFinite) && w > 0 && h > 0, id); assert.ok(x >= VIEW.x - EPS && y >= VIEW.y - EPS && x + w <= VIEW.x + VIEW.w + EPS && y + h <= VIEW.y + VIEW.h + EPS, id + ' poza kadrem') }
    // Zapas jednej kratki, bo zmieszana poza scenki też przesuwa ciało.
    for (const [x, y, w, h] of s.front) assert.ok(x + w <= 1 + s.dx || x >= 11 + s.dx || y + h <= .5 + s.dy || y >= 5.2 + s.dy, id + ' zasłania oczy')
  }
})

test('łączniki: dobór dla wszystkich par', () => {
  const ids = ['', ...ACTS.map(a => a.id), 'nowa-scenka', 'constructor', '__proto__'], seen = new Set()
  for (const from of ids) for (const to of ids) {
    const b = bridgeFor(from, to); assert.equal(b, bridgeFor(from, to))
    if (from === to) assert.equal(b, null); else { assert.ok(BRIDGES.includes(b), `${from} -> ${to}`); seen.add(b.id) }
  }
  assert.deepEqual([...seen].sort(), BRIDGES.map(b => b.id).sort())
  const is = (a, b, id) => assert.equal(bridgeFor(a, b).id, id, `${a} -> ${b}`)
  is('laptop', 'ksiazka', 'kartka'); is('laptop', '', 'zamiecenie'); is('', 'gitara', 'nutki'); is('gitara', '', 'nutki'); is('laptop', 'ufo', 'gwiazdy'); is('ufo', 'tort', 'konfetti'); is('laptop', 'rakieta', 'kartka')
})

if (process.env.LACZNIKI_PNG) test('łączniki: arkusze klatek', () => {
  const PAT = ['...######...', '..########..', '..#$@##$@#..', '..#@@##@@#..', '..########..', '.#########!.', '#.#.#..#.#.!', '#.#.#..#.#.!'], ink = { '#': '#8e4cff', '!': '#8e4cff', $: '#ffffff', '@': '#000000' }
  const body = s => PAT.flatMap((row, y) => [...row].flatMap((c, x) => c === '.' ? [] : [[x + s.dx, y + s.dy, 1, 1, ink[c]]]))
  const px = 10, cols = 8, gap = 4, per = 5, W = cols * (VIEW.w * px + gap), H = VIEW.h * px + gap
  const crc = b => { let c = ~0; for (const v of b) { c ^= v; for (let i = 0; i < 8; i++) c = c >>> 1 ^ (c & 1 ? 0xedb88320 : 0) } return ~c >>> 0 }
  const chunk = (type, data) => { const b = Buffer.concat([Buffer.from(type), data]), n = Buffer.alloc(4), e = Buffer.alloc(4); n.writeUInt32BE(data.length); e.writeUInt32BE(crc(b)); return Buffer.concat([n, b, e]) }
  fs.mkdirSync(process.env.LACZNIKI_PNG, { recursive: true })
  for (let p = 0; p * per < BRIDGES.length; p++) {
    const list = BRIDGES.slice(p * per, p * per + per), h = H * list.length, raw = Buffer.alloc(h * (W * 3 + 1), 90)
    for (let y = 0; y < h; y++) raw[y * (W * 3 + 1)] = 0
    list.forEach((b, j) => { for (let i = 0; i < cols; i++) { const s = at(b, (i + .6) / (cols + .2)), im = raster([...s.back, ...body(s), ...s.front], px, p % 2 ? [245, 245, 248] : undefined); for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w * 3; x++) raw[(j * H + y) * (W * 3 + 1) + 1 + i * (VIEW.w * px + gap) * 3 + x] = im.d[y * im.w * 3 + x] } })
    const head = Buffer.alloc(13); head.writeUInt32BE(W); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8)
    fs.writeFileSync(path.join(process.env.LACZNIKI_PNG, `arkusz${p + 1}.png`), Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]))
    console.log(`arkusz${p + 1}:`, list.map(b => b.id).join(', '))
  }
})

test('łączniki: oczy zostają odsłonięte także przy przesunięciu ciała przez scenki', () => {
  const pose = id => { const a = ACTS.find(a => a.id === id); return a ? [0, .1, .3, .5, .7, .9, .999].map(q => { const s = new Stage(); a.play(s, q * a.len); return [s.dx, s.dy] }) : [[0, 0]] }
  const ids = ['', ...ACTS.map(a => a.id)], poses = new Map(ids.map(id => [id, pose(id)])), shots = new Map(BRIDGES.map(b => [b.id, Array.from({ length: 41 }, (_, i) => at(b, i / 40))])), bad = new Set()
  for (const from of ids) for (const to of ids) {
    const b = bridgeFor(from, to); if (!b) continue
    shots.get(b.id).forEach((s, i) => {
      if (!s.front.length) return
      const k = i / 40, m = k * k * (3 - 2 * k), [ex, ey] = poses.get(to)[0]
      // Źrenice i białka zajmują x 3..9, y 2..4.
      for (const [ox, oy] of poses.get(from)) { const X = s.dx + ox + (ex - ox) * m, Y = s.dy + oy + (ey - oy) * m; if (Y < 4 && s.front.some(([x, y, w, h]) => x < 9 + X && x + w > 3 + X && y < 4 + Y && y + h > 2 + Y)) bad.add(`${from} -> ${to} (${b.id})`) }
    })
  }
  assert.deepEqual([...bad], [])
})
