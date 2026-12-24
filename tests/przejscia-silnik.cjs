// Ciągłość przejść Octo klatka po klatce (1/60 s): pozycje, alfa, przerwania i nietykalne oczy.
// Uruchom: node --test tests/przejscia-silnik.cjs. Z OCTO_KLATKI=katalog zapisuje też podgląd klatek (PPM).
const fs = require('node:fs'), path = require('node:path'), ts = require('typescript'), assert = require('node:assert/strict')
const { test } = require('node:test')
require.extensions['.ts'] = require.extensions['.tsx'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file)
const { draw, blendLen, blendTent, animFor, animLen, VIEW } = require('../desktop/octo.tsx'), { ACTS, findAct } = require('../desktop/octo-acts.tsx')

const PX = 20, AGENTS = ['plan', 'build', 'nyx'], IDS = ['', ...ACTS.map(a => a.id)]
let ops = []
const g = {
  canvas: { width: VIEW.w * PX, height: VIEW.h * PX }, globalAlpha: 1, fillStyle: '',
  clearRect() { ops = [] }, beginPath() { }, roundRect() { }, fill() { },
  fillRect(x, y, w, h) { assert.ok([x, y, w, h].every(Number.isFinite) && w >= 0 && h >= 0); ops.push([x, y, w, h, this.fillStyle, this.globalAlpha]) },
}
const pose = (anim, act, t, mood = 'idle') => ({ anim, t: 1e6, mood, moodT: t, act: act || undefined, actT: t })
const plain = (m) => { const shot = draw(g, PX, m); return { shot, ops } }
const step = (m, from, k) => { const shot = draw(g, PX, m, from, k); return { shot, ops } }
const same = (a, b, what) => assert.deepEqual(a.ops.filter(o => o[5] > .01), b.ops.filter(o => o[5] > .01), what)

/** Największy skok między dwiema klatkami: ciało, macka i te kawałki, które są w obu listach pod tym samym numerem. */
const PARTS = ['back', 'front', 'glasses', 'hammer', 'horns', 'bricks', 'extras']
function jump(a, b) {
  const move = Math.max(Math.abs(a.dx - b.dx), Math.abs(a.dy + a.sink - b.dy - b.sink), ...b.tent.map((p, n) => { const q = a.tent[Math.min(n, a.tent.length - 1)]; return Math.hypot(p[0] - q[0], p[1] - q[1]) }))
  let alpha = Math.abs(a.alpha - b.alpha), props = 0
  for (const part of PARTS) {
    const p = a[part], q = b[part]
    if (p.length === q.length) p.forEach((r, i) => { if (r[4] === q[i][4]) { props = Math.max(props, Math.abs(r[0] - q[i][0]), Math.abs(r[1] - q[i][1]), Math.abs(r[0] + r[2] - q[i][0] - q[i][2]), Math.abs(r[1] + r[3] - q[i][1] - q[i][3])); alpha = Math.max(alpha, Math.abs(r[5] - q[i][5])) } })
  }
  return { move, props, alpha }
}
/** Skok obrazu: średnia różnica koloru klatek (0-255). Łapie wszystko, także to, czego nie ma w Shot. */
const rgb = c => c[0] === '#' ? [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)).concat(1) : c === 'transparent' ? [0, 0, 0, 0] : (v => v.length < 4 ? [...v, 1] : v)(c.match(/[\d.]+/g).map(Number))
function raster(list, q = 4) {
  const W = VIEW.w * q, H = VIEW.h * q, out = new Float32Array(W * H * 3).fill(24)
  for (const [x, y, w, h, c, a] of list) {
    const [r, gg, b, al] = rgb(c), f = al * a, s = q / PX
    for (let j = Math.max(0, Math.round(y * s)); j < Math.min(H, Math.round((y + h) * s)); j++) for (let i = Math.max(0, Math.round(x * s)); i < Math.min(W, Math.round((x + w) * s)); i++) { const n = (j * W + i) * 3; out[n] += (r - out[n]) * f; out[n + 1] += (gg - out[n + 1]) * f; out[n + 2] += (b - out[n + 2]) * f }
  }
  return { W, H, out }
}
const diff = (a, b) => { const p = raster(a, 10).out, q = raster(b, 10).out; let sum = 0; for (let i = 0; i < p.length; i++) sum += Math.abs(p[i] - q[i]); return sum / p.length }
const EYES = new Set(['#000000', '#0b0b10', '#b3001b', '#ff2e3e', '#ff4d7e'])
/** Oczy względem ciała: kratki w kolorach oka z rzędów 1-4, przesunięte do początku układu. Biały błysk łapie sąsiedztwo czarnych. */
function eyes(list, shot) {
  const ox = Math.round((shot.dx - VIEW.x) * PX), oy = Math.round((shot.dy + shot.sink - VIEW.y) * PX)
  const props = new Set([...shot.back, ...shot.front, ...shot.extras].map(r => r[4]))
  const at = list.filter(([x, y, w, h, c]) => (EYES.has(c) || c === '#ffffff') && !props.has(c) && x - ox >= 2 * PX && x - ox + w <= 10 * PX && y - oy >= PX && y - oy + h <= 4.5 * PX)
  return JSON.stringify(at.map(([x, y, w, h, c, a]) => [x - ox, y - oy, w, h, c, shot.alpha < 1e-3 ? 1 : +(a / shot.alpha).toFixed(6)]))
}

test('Krańce: k=0 to dokładnie poprzednia poza, k=1 zwykła klatka', () => {
  assert.deepEqual(blendTent([[0, 0], [1, 1]], [[2, 2], [3, 3], [4, 4]], 0), [[0, 0], [1, 1], [1, 1]])
  for (const anim of AGENTS) IDS.forEach((id, n) => {
    const to = IDS[(n + 7) % IDS.length], before = plain(pose(anim, id, (findAct(id)?.len || 1) * .6)), from = before.shot
    same(step(pose(anim, to, 0), from, 0), before, `${id} → ${to} początek`)
    const m = pose(anim, to, blendLen(from, to)); same(step(m, from, 1), plain(m), `${id} → ${to} koniec`); assert.equal(g.globalAlpha, 1)
  })
})

const worst = { move: [0], props: [0], alpha: [0] }
/** Jedzie przez przejście co 1/60 s. Scenka docelowa stoi w chwili `t0`, żeby mierzyć samo przejście, nie jej własny ruch. */
function ride(from, m, name, until = 1) {
  const len = blendLen(from, m.act || ''), n = Math.ceil(len * 60)
  let last = step(m, from, 0)
  for (let i = 1; i <= n && i / n <= until; i++) {
    const now = step(m, from, i / n), j = jump(last.shot, now.shot)
    for (const key in worst) if (j[key] > worst[key][0]) worst[key] = [j[key], name, i + '/' + n]
    last = now
  }
  return last.shot
}
test('Ciągłość: nic nie skacze między klatkami, także po przerwaniu w połowie', () => {
  for (const anim of AGENTS) IDS.forEach((id, n) => {
    for (const d of [1 + AGENTS.indexOf(anim) * 11]) {
      const to = IDS[(n + d) % IDS.length], next = IDS[(n + d * 2 + 3) % IDS.length], from = plain(pose(anim, id, (findAct(id)?.len || 1) * .6)).shot
      ride(from, pose(anim, to, .6), `${anim}: ${id || 'spoczynek'} → ${to || 'spoczynek'}`)
      for (const cut of [.25, .5, .8]) {
        const half = ride(from, pose(anim, to, .6), 'przed przerwaniem', cut), before = ops
        same(step(pose(anim, next, .6), half, 0), { ops: before }, `przerwanie ${id} → ${to} → ${next} przy ${cut}`)
        ride(half, pose(anim, next, .6), `${anim}: ${id} → ${to} (${cut}) → ${next}`)
      }
    }
  })
  for (const anim of AGENTS) for (const a of ['idle', 'working', 'sad', 'happy']) for (const b of ['idle', 'working', 'sad', 'happy']) ride(plain(pose(anim, '', .2, a)).shot, pose(anim, '', .5, b), `${anim}: ${a} → ${b}`)
  // Zmiana agenta, także w środku wejścia poprzedniego.
  for (const a of AGENTS) for (const b of AGENTS) for (const c of AGENTS) if (a !== b && b !== c) for (let t = 0; t < animLen(animFor(a, b)); t += .4) {
    const mid = plain({ ...pose(animFor(a, b), '', 0), t }), m = { ...pose(animFor(b, c), '', 0), t: .1 }
    same(step(m, mid.shot, 0), mid, `${a} → ${b} → ${c}`); ride(mid.shot, m, `agent ${a} → ${b} (${t.toFixed(1)} s) → ${c}`)
  }
  console.log('największe skoki na 1/60 s [kratki, kratki, alfa]:', JSON.stringify(worst))
  assert.ok(worst.move[0] < 1.1, JSON.stringify(worst.move)); assert.ok(worst.props[0] < 1.6, JSON.stringify(worst.props)); assert.ok(worst.alpha[0] < .2, JSON.stringify(worst.alpha))
})

test('Obraz: żadna klatka przejścia nie zmienia się tak bardzo jak zwykłe cięcie', () => {
  // Krok ciała o piksel to też zmiana, więc przy prawie takich samych pozach dzielimy przez 20, nie przez ich małą różnicę.
  let top = [0], cut = 0, count = 0, share = [0]
  for (const [a, anim] of AGENTS.entries()) IDS.forEach((id, n) => {
    if (n % 6 !== a) return
    const to = IDS[(n + 13) % IDS.length], m = pose(anim, to, .6), start = plain(pose(anim, id, (findAct(id)?.len || 1) * .6)), hard = diff(start.ops, plain(m).ops), len = Math.ceil(blendLen(start.shot, to) * 60)
    let last = start.ops
    for (let i = 1; i <= len; i++) { const now = step(m, start.shot, i / len).ops, d = diff(last, now); if (d > top[0]) top = [d, `${anim}: ${id} → ${to}`, i + '/' + len]; if (d / Math.max(20, hard) > share[0]) share = [d / Math.max(20, hard), `${anim}: ${id} → ${to}`, i + '/' + len]; last = now }
    cut += hard; count++
  })
  console.log('największa zmiana obrazu na klatkę:', JSON.stringify(top), 'średnie cięcie bez przejścia:', (cut / count).toFixed(1), 'największy udział:', JSON.stringify(share))
  assert.ok(share[0] < .6, JSON.stringify(share))
})

test('Oczy w przejściu są identyczne jak w pozie początkowej albo końcowej', () => {
  let checked = 0
  for (const anim of AGENTS) IDS.forEach((id, n) => {
    const to = IDS[(n + 11) % IDS.length], a = plain(pose(anim, id, (findAct(id)?.len || 1) * .6)), b = plain(pose(anim, to, .6))
    const props = [...a.shot.back, ...a.shot.front, ...b.shot.back, ...b.shot.front].map(r => r[4]); if (props.some(c => EYES.has(c))) return
    const len = blendLen(a.shot, to)
    for (let i = 0; i <= len * 60; i++) {
      const k = i / 60 / len, now = step(pose(anim, to, .6), a.shot, k), src = k < .3 ? a : b
      // Biel występuje też w rekwizytach, więc porównujemy ją tylko, gdy żadna z klatek jej nie ma.
      const white = [...now.shot.back, ...now.shot.front, ...props.map(c => [0, 0, 0, 0, c])].some(r => r[4] === '#ffffff'), pick = s => white ? JSON.stringify(JSON.parse(s).filter(r => r[4] !== '#ffffff')) : s
      assert.equal(pick(eyes(now.ops, now.shot)), pick(eyes(src.ops, src.shot)), `${anim}: ${id} → ${to} k=${k.toFixed(2)}`); checked++
    }
  })
  console.log('sprawdzone klatki z oczami:', checked); assert.ok(checked > 3000)
})

test('Podgląd klatek', { skip: !process.env.OCTO_KLATKI }, () => {
  const q = 8, cols = 9
  for (const [anim, a, b, c] of [['plan', 'laptop', 'galaz'], ['build', '', 'kask'], ['nyx', 'babelki', ''], ['plan', 'duch', 'mikolaj'], ['build', 'ksiazka', 'rakieta', 'kawa'], ['plan', 'deszcz', 'lodka'], ['nyx', 'taniec', 'testy']]) {
    const cells = []
    const go = (from, to, until = 1) => { const len = blendLen(from, to); let last = from; for (let i = 0; i < cols; i++) { const k = i / (cols - 1) * until; const r = step(pose(anim, to, k * len), from, k); last = r.shot; cells.push(raster(r.ops, q)) } return last }
    let from = plain(pose(anim, a, (findAct(a)?.len || 1) * .6)).shot; from = go(from, b, c ? .5 : 1); if (c) go(from, c)
    const { W, H } = cells[0], rows = cells.length / cols, buf = Buffer.alloc((W + 4) * cols * (H + 4) * rows * 3, 90)
    cells.forEach(({ out }, n) => { for (let y = 0; y < H; y++) for (let x = 0; x < W * 3; x++) buf[((Math.floor(n / cols) * (H + 4) + y) * (W + 4) * cols + (n % cols) * (W + 4)) * 3 + x] = out[y * W * 3 + x] })
    fs.writeFileSync(path.join(process.env.OCTO_KLATKI, `${anim}-${a || 'spoczynek'}-${b || 'spoczynek'}${c ? '-' + c : ''}.ppm`), Buffer.concat([Buffer.from(`P6 ${(W + 4) * cols} ${(H + 4) * rows} 255\n`), buf]))
  }
})
