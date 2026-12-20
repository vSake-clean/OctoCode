// Osmiorniczka Octo: sprite 12x8 z animacjami przeniesionymi 1:1 ze starej wersji egui (src/theme.rs).
// Plan = okulary, build = młotek, nyx = rożki i złe oczy. Nastroje: praca, błąd, sukces, bezczynność.
import { useEffect, useRef } from 'react'

export type Anim = 'plan' | 'build' | 'nyx' | 'planToBuild' | 'buildToPlan' | 'nyxToPlan' | 'planToNyx' | 'buildToNyx' | 'nyxToBuild'
export type Mood = 'idle' | 'working' | 'sad' | 'happy'
type Pt = [number, number]
type Px = [number, number, string]
type Rgb = [number, number, number]

const PAT = ['...######...', '..########..', '..#$@##$@#..', '..#@@##@@#..', '..########..', '.#########!.', '#.#.#..#.#.!', '#.#.#..#.#.!']
const EVIL_FACE = ['..#B####B#..', '..#RB##BR#..', '..#rR##Rr#..']
const GLASSES = ['GGGGGGGGGG', '.GLLGGLLG.', '.GLLGGLLG.', '..GG..GG..']
const HORNS = ['H....H', 'hH..Hh']
const STAR = ['.*.', '***', '.*.']

const C_BODY: Rgb = [0x8e, 0x4c, 0xff], C_BODY_EVIL: Rgb = [0x3e, 0x1a, 0x78]
const C = {
  eye: '#000000', eye2: '#ffffff', frame: '#1d1b2e', handle: '#8b5a2b', head: '#6b7280', headL: '#9ca3af',
  brick: '#d9572b', brickD: '#b8441f', yellow: '#ffd23f', red: '#ff2e3e', redD: '#b3001b', brow: '#0b0b10',
  horn: '#e0263b', hornD: '#9e1324', sparkRed: '#ff3b3b',
}
const YELLOW: Rgb = [0xff, 0xd2, 0x3f]

const ROOT: Pt = [10, 5]
const REST: Pt[] = [[10, 5], [11, 6], [11, 7]]
const CURL_1: Pt[] = [ROOT, [11, 5], [12, 4]]
const CURL_2: Pt[] = [ROOT, [11, 4], [12, 3]]
const BEHIND_A: Pt[] = [ROOT, [11, 4], [10, 3], [9, 3]]
const BEHIND_B: Pt[] = [ROOT, [11, 4], [10, 4], [9, 4]]
const BRICK_X = 14

type Pose = {
  tent: Pt[], tentZ: number, glasses: number | null, glassesZ: number, shine: number | null,
  hammer: Px[], hammerZ: number, horns: number | null, hornsZ: number,
  bricks: [number, number][], falling: [number, number] | null, dx: number, dy: number, eyesClosed: boolean, evil: boolean
}
const pose = (p: Partial<Pose> = {}): Pose => ({
  tent: REST, tentZ: 4, glasses: null, glassesZ: 1, shine: null, hammer: [], hammerZ: 1, horns: null, hornsZ: 1,
  bricks: [], falling: null, dx: 0, dy: 0, eyesClosed: false, evil: false, ...p,
})
const clone = (p: Pose): Pose => ({ ...p, tent: [...p.tent], hammer: [...p.hammer], bricks: [...p.bricks] })

type Fx =
  | { kind: 'hop', at: number }
  | { kind: 'star', at: number, i: number }
  | { kind: 'sparks', at: number, frames: [number, [number, number][]][], color: string }
  | { kind: 'fade', at: number, len: number }
type Script = { frames: [number, Pose][], fx: Fx[], end: number }

const hammerUp = (tx: number, ty: number): Px[] => [
  [tx - 1, ty - 4, C.head], [tx, ty - 4, C.head], [tx + 1, ty - 4, C.headL],
  [tx - 1, ty - 3, C.head], [tx, ty - 3, C.head], [tx + 1, ty - 3, C.headL],
  [tx, ty - 2, C.handle], [tx, ty - 1, C.handle],
]
const hammerHit = (tx: number, ty: number): Px[] => [
  [tx + 1, ty, C.handle], [tx + 2, ty, C.handle],
  [tx + 3, ty - 1, C.headL], [tx + 4, ty - 1, C.headL],
  [tx + 3, ty, C.head], [tx + 4, ty, C.head],
  [tx + 3, ty + 1, C.head], [tx + 4, ty + 1, C.head],
]
function holdPath(ty: number): Pt[] {
  const v: Pt[] = [ROOT, [11, 4]]
  for (let r = 3; r > ty; r--) v.push([11, r])
  v.push([10, ty])
  return v
}
function holdHorns(ty: number): Pt[] {
  const v: Pt[] = [ROOT, [11, 4]]
  for (let r = 3; r >= ty + 2; r--) v.push([11, r])
  v.push([10, ty + 1], [9, ty + 1])
  return v
}
function hitTentacle(ty: number): Pt[] {
  if (ty >= 5) return [ROOT, [11, 5]]
  const v: Pt[] = [ROOT]
  for (let r = 4; r >= ty; r--) v.push([11, r])
  return v
}
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i)

/** Odpowiednik `await sleep(ms)` ze skryptów: zapisuje klatki z czasem. */
class B {
  frames: [number, Pose][] = []
  fx: Fx[] = []
  t = 0
  constructor(public cur: Pose) { }
  hold(ms: number) { this.frames.push([this.t, clone(this.cur)]); this.t += ms / 1000 }
  tent(p: Pt[]) { this.cur.tent = p }
  blink() { this.cur.eyesClosed = true; this.hold(140); this.cur.eyesClosed = false }
  rummage() {
    for (let i = 0; i < 6; i++) {
      const odd = i % 2 === 1
      this.tent(odd ? BEHIND_A : BEHIND_B); this.cur.dx = odd ? 0.15 : -0.15; this.hold(100)
    }
    this.cur.dx = 0
  }
  wave() {
    for (const f of [CURL_1, CURL_2, CURL_1, CURL_2]) { this.tent(f); this.hold(140) }
    this.cur.tentZ = 2; this.tent(BEHIND_A); this.hold(200)
  }
  pullHammer() {
    const rise: [Pt[], Pt][] = [
      [[ROOT, [9, 5]], [9, 5]], [[ROOT, [10, 4], [9, 4]], [9, 4]],
      [[ROOT, [10, 4], [10, 3], [9, 3]], [9, 3]], [[ROOT, [10, 4], [10, 3], [10, 2], [9, 2]], [9, 2]],
    ]
    for (const [path, [tx, ty]] of rise) { this.tent(path); this.cur.hammer = hammerUp(tx, ty); this.hold(130) }
    this.hold(250)
    this.cur.hammerZ = 5; this.cur.tentZ = 5
    this.tent([ROOT, [11, 4], [11, 3], [11, 2]]); this.cur.hammer = hammerUp(11, 2); this.hold(150)
    this.tent(CURL_2); this.cur.hammer = hammerUp(12, 3)
  }
  takeOffGlasses() {
    for (const f of [CURL_1, CURL_2]) { this.tent(f); this.hold(140) }
    this.cur.tent = holdPath(1); this.hold(300)
    for (const y of range(-3, 0).reverse()) { this.cur.glasses = y; this.cur.tent = holdPath(y); this.hold(130) }
    this.hold(200)
    this.cur.glassesZ = 1; this.cur.tentZ = 2; this.hold(150)
    for (const y of range(-2, 2)) { this.cur.glasses = y; this.cur.tent = holdPath(y); this.hold(120) }
    this.tent(BEHIND_A); this.cur.glasses = null; this.hold(250)
  }
  takeOffHorns() {
    for (const f of [CURL_1, CURL_2]) { this.tent(f); this.hold(140) }
    this.cur.tent = holdHorns(-2); this.hold(300)
    for (const y of range(-5, -3).reverse()) { this.cur.horns = y; this.cur.tent = holdHorns(y); this.hold(150) }
    this.hold(200)
    this.cur.hornsZ = 1; this.cur.tentZ = 2
    for (const y of range(-4, 2)) { this.cur.horns = y; this.cur.tent = holdHorns(y); this.hold(110) }
    this.tent(BEHIND_A); this.cur.horns = null; this.hold(250)
  }
  putAwayHammer() {
    this.cur.bricks = []
    this.tent([ROOT, [11, 4], [11, 3], [11, 2]]); this.cur.hammer = hammerUp(11, 2); this.hold(180)
    this.cur.hammerZ = 1; this.cur.tentZ = 2
    const down: [Pt[], Pt][] = [
      [[ROOT, [10, 4], [10, 3], [10, 2], [9, 2]], [9, 2]], [[ROOT, [10, 4], [10, 3], [9, 3]], [9, 3]],
      [[ROOT, [10, 4], [9, 4]], [9, 4]], [[ROOT, [9, 5]], [9, 5]],
    ]
    for (const [path, [tx, ty]] of down) { this.tent(path); this.cur.hammer = hammerUp(tx, ty); this.hold(130) }
    this.cur.hammer = []; this.tent(BEHIND_A); this.hold(250)
  }
  face(evil: boolean) {
    this.cur.eyesClosed = true; this.hold(300); this.cur.eyesClosed = false
    this.cur.evil = evil; this.fx.push({ kind: 'fade', at: this.t, len: 0.8 }); this.hold(900)
  }
  shine() {
    for (const x of [2, 3, 6, 7]) { this.cur.shine = x; this.hold(80) }
    this.cur.shine = null
  }
  glassesOn(star: boolean) {
    this.cur.glasses = 2; this.cur.glassesZ = 1; this.cur.tent = holdPath(2); this.hold(300)
    for (const y of range(-3, 1).reverse()) { this.cur.glasses = y; this.cur.tent = holdPath(y); this.hold(110) }
    if (star) this.fx.push({ kind: 'star', at: this.t, i: 0 })
    this.hold(star ? 450 : 350)
    this.cur.glassesZ = 4; this.cur.tentZ = 5; this.hold(150)
    for (const y of range(-2, 1)) { this.cur.glasses = y; this.cur.tent = holdPath(y); this.hold(140) }
    this.hold(250)
    this.tent(CURL_2); this.hold(130); this.tent(CURL_1); this.hold(130); this.tent(REST)
  }
  putOnGlasses() {
    this.rummage()
    this.glassesOn(false)
    this.hold(130)
    this.fx.push({ kind: 'hop', at: this.t })
    const pts: [number, number][] = []
    for (const [x, y] of [[-1, -0.5], [12.5, 0.5]]) pts.push([x + 0.5, y], [x, y + 0.5], [x + 0.5, y + 0.5], [x + 1, y + 0.5], [x + 0.5, y + 1])
    this.fx.push({ kind: 'sparks', at: this.t, frames: [[0.45, pts]], color: C.yellow })
    this.shine(); this.hold(500); this.blink()
  }
  putOnHammer() {
    this.rummage(); this.pullHammer()
    this.fx.push({ kind: 'hop', at: this.t })
    const [x, y] = [12.25, -1.5]
    const p1: [number, number][] = [[x - 1, y], [x + 1.5, y], [x + 0.25, y - 1.2], [x + 0.25, y + 1.2]]
    const off = [[-0.5, 0], [0.5, 0], [0, -0.5], [0, 0.5]]
    const p2 = p1.map(([a, c], i): [number, number] => [a + off[i][0], c + off[i][1]])
    this.fx.push({ kind: 'sparks', at: this.t, frames: [[0.15, p1], [0.15, p2]], color: C.yellow })
    this.hold(700); this.blink()
  }
  putOnHorns() {
    this.rummage()
    for (const y of range(-5, 2).reverse()) { this.cur.horns = y; this.cur.tent = holdHorns(y); this.hold(110) }
    this.hold(300)
    this.cur.hornsZ = 4; this.cur.tentZ = 5
    for (const y of range(-4, -2)) { this.cur.horns = y; this.cur.tent = holdHorns(y); this.hold(160) }
    this.hold(250)
    for (const f of [CURL_2, CURL_1, REST]) { this.tent(f); this.hold(130) }
    const pts = [[-0.5, -2.5], [12, -2], [-1, 1.5], [12.5, 1], [5.75, -4]]
    const frames = [0, 1].map((k): [number, [number, number][]] => [0.13, pts.map(([x, y]): [number, number] => [x + 0.5 * k, y - 0.5 * k])])
    this.fx.push({ kind: 'sparks', at: this.t, frames, color: C.sparkRed })
    for (let i = 0; i < 6; i++) { this.cur.dy = i % 2 === 1 ? 0 : -0.25; this.hold(90) }
    this.cur.dy = 0
  }
  finish(): Script { this.hold(0); return { frames: this.frames, fx: this.fx, end: this.t } }
}

const posePlan = () => pose({ glasses: 1, glassesZ: 4, tentZ: 5 })
const poseBuild = () => pose({ hammer: hammerUp(12, 3), hammerZ: 5, tent: CURL_2, tentZ: 5 })
const poseNyx = () => pose({ evil: true, horns: -2, hornsZ: 4, tentZ: 5 })

function buildSpark(at: number, br: number): Fx {
  const x = BRICK_X, y = br
  const p1: [number, number][] = [[x - 0.5, y - 0.5], [x + 2, y - 0.5], [x - 1, y + 0.3], [x + 2.5, y + 0.3]]
  const p2 = p1.map(([a, b], i): [number, number] => [a + (i % 2 === 1 ? 0.5 : -0.5), b - 0.5])
  return { kind: 'sparks', at, frames: [[0.12, p1], [0.12, p2]], color: C.yellow }
}

const scripts: Record<Anim, () => Script> = {
  plan() {
    const b = new B(pose()); b.hold(600); b.blink(); b.hold(400)
    b.wave(); b.rummage(); b.glassesOn(true)
    b.fx.push({ kind: 'hop', at: b.t }, { kind: 'star', at: b.t, i: 1 })
    b.shine(); b.hold(500); b.blink()
    return b.finish()
  },
  build() {
    const b = new B(pose()); b.hold(600); b.blink(); b.hold(400)
    b.wave(); b.rummage(); b.pullHammer(); b.hold(300)
    ;[7, 6, 5].forEach((br, i) => {
      for (const y of range(-1, br)) { b.cur.falling = [y, i]; b.hold(45) }
      b.cur.falling = null; b.cur.bricks = [...b.cur.bricks, [br, i]]; b.hold(120)
      for (let k = 0; k < 2; k++) {
        b.tent(CURL_2); b.cur.hammer = hammerUp(12, 3); b.hold(180)
        const ty = br - 2
        b.cur.tent = hitTentacle(ty); b.cur.hammer = hammerHit(11, ty); b.cur.dy = 0.1
        b.fx.push(buildSpark(b.t, br)); b.hold(160); b.cur.dy = 0
      }
      b.tent(CURL_2); b.cur.hammer = hammerUp(12, 3); b.hold(250)
    })
    b.fx.push({ kind: 'hop', at: b.t }); b.hold(600); b.blink()
    return b.finish()
  },
  nyx() {
    const b = new B(pose()); b.hold(700); b.blink(); b.hold(500)
    b.cur.eyesClosed = true; b.hold(300); b.cur.eyesClosed = false
    b.cur.evil = true; b.fx.push({ kind: 'fade', at: b.t, len: 0.6 }); b.hold(1000)
    for (const f of [CURL_1, CURL_2]) { b.tent(f); b.hold(140) }
    b.cur.tentZ = 2; b.tent(BEHIND_A); b.hold(200)
    b.putOnHorns()
    return b.finish()
  },
  planToBuild() { const b = new B(posePlan()); b.hold(700); b.blink(); b.hold(400); b.takeOffGlasses(); b.putOnHammer(); return b.finish() },
  buildToPlan() { const b = new B(poseBuild()); b.hold(800); b.blink(); b.hold(300); b.putAwayHammer(); b.putOnGlasses(); return b.finish() },
  nyxToPlan() { const b = new B(poseNyx()); b.hold(800); b.takeOffHorns(); b.face(false); b.putOnGlasses(); return b.finish() },
  planToNyx() { const b = new B(posePlan()); b.hold(700); b.blink(); b.hold(400); b.takeOffGlasses(); b.face(true); b.putOnHorns(); return b.finish() },
  buildToNyx() { const b = new B(poseBuild()); b.hold(800); b.blink(); b.hold(300); b.putAwayHammer(); b.face(true); b.putOnHorns(); return b.finish() },
  nyxToBuild() { const b = new B(poseNyx()); b.hold(800); b.takeOffHorns(); b.face(false); b.putOnHammer(); return b.finish() },
}
const cache: Partial<Record<Anim, Script>> = {}
const script = (a: Anim) => cache[a] ??= scripts[a]()

/** Animacja dla zmiany agenta prev -> next. */
export function animFor(prev: string, next: string): Anim {
  const key = prev + 'To' + next[0].toUpperCase() + next.slice(1)
  if (prev !== next && key in scripts) return key as Anim
  return next === 'plan' || next === 'build' ? next : 'nyx'
}
const target = (a: Anim) => a === 'plan' || a.endsWith('Plan') ? 'plan' : a === 'build' || a.endsWith('Build') ? 'build' : 'nyx'
/** Czas, po którym animacja wraz z efektami jest skończona. */
export const animLen = (a: Anim) => script(a).end + 0.8

export type Mascot = { anim: Anim, t: number, mood: Mood, moodT: number }
const SAD_LEN = 5, HAPPY_LEN = 1, BLINK_PERIOD = 4.5

function effectiveMood(m: Mascot): Mood {
  if (m.mood === 'sad' && m.moodT >= SAD_LEN) return 'idle'
  if (m.mood === 'happy' && m.moodT >= HAPPY_LEN) return 'idle'
  return m.mood
}
function rnd(n: number) {
  let x = (Math.imul(n, 2654435761) ^ 0x9e3779b9) >>> 0
  x = (x ^ (x >>> 15)) >>> 0
  x = Math.imul(x, 0x85ebca6b) >>> 0
  x = (x ^ (x >>> 13)) >>> 0
  return ((x >>> 8) & 0xffff) / 65536
}
function blinkWindows(cycle: number): [number, number][] {
  const r = 0.6 + rnd(cycle) * 2.6
  const v: [number, number][] = [[r, r + 0.14]]
  if (rnd(cycle + 977) > 0.7) v.push([r + 0.3, r + 0.44])
  return v
}
function idleBlink(tIdle: number) {
  const cycle = Math.max(0, Math.floor(tIdle / BLINK_PERIOD)), ph = tIdle - cycle * BLINK_PERIOD
  return blinkWindows(cycle).some(([a, b]) => ph >= a && ph < b)
}

/** Za ile sekund trzeba przerysować (0 = w następnej klatce). Oszczędza CPU w bezczynności. */
export function repaintIn(m: Mascot): number {
  const sc = script(m.anim)
  if (m.t < sc.end + 0.8) return 0
  const mood = effectiveMood(m)
  if (mood === 'working' || mood === 'sad') return 0.06
  if (mood === 'happy') return 0
  const tIdle = m.t - sc.end, cycle = Math.max(0, Math.floor(tIdle / BLINK_PERIOD)), ph = tIdle - cycle * BLINK_PERIOD
  let next = BLINK_PERIOD - ph
  for (const [a, b] of blinkWindows(cycle)) for (const e of [a, b]) if (e > ph) next = Math.min(next, e - ph)
  const fadeEnd = m.mood === 'sad' ? SAD_LEN - m.moodT : m.mood === 'happy' ? HAPPY_LEN - m.moodT : Infinity
  if (fadeEnd > 0) next = Math.min(next, fadeEnd)
  return Math.max(0.02, next)
}

type Frame = {
  pose: Pose, dy: number, evilK: number, glow: number,
  sparks: [number, number, string][], stars: [number, number, number][], extras: [number, number, number, number, string][]
}
function hopDy(h: number) {
  if (h < 0 || h >= 1) return 0
  const k = h < 0.4 ? h / 0.4 : 1 - (h - 0.4) / 0.6
  return -0.7 * k * (2 - k)
}

function compose(m: Mascot): Frame {
  const sc = script(m.anim), t = Math.max(0, m.t)
  let lo = 0, hi = sc.frames.length
  while (lo < hi) { const mid = (lo + hi) >> 1; if (sc.frames[mid][0] <= t) lo = mid + 1; else hi = mid }
  const p = clone(sc.frames[Math.max(0, lo - 1)][1])
  const f: Frame = { pose: p, dy: p.dy, evilK: p.evil ? 1 : 0, glow: 60, sparks: [], stars: [], extras: [] }
  for (const fx of sc.fx) {
    if (fx.kind === 'hop') f.dy += hopDy((t - fx.at) / 0.5)
    else if (fx.kind === 'star') {
      const u = (t - fx.at) / 0.7
      if (u >= 0 && u < 1) {
        const [a, k] = u < 0.4 ? [u / 0.4, 1.2 * u / 0.4] : [1 - (u - 0.4) / 0.6, 1.2 - 0.6 * (u - 0.4) / 0.6]
        f.stars.push([fx.i, a, k])
      }
    } else if (fx.kind === 'sparks') {
      let st = fx.at
      for (const [d, pts] of fx.frames) {
        if (t >= st && t < st + d) for (const [x, y] of pts) f.sparks.push([x, y, fx.color])
        st += d
      }
    } else if (t >= fx.at && t < fx.at + fx.len) {
      const k = Math.min(1, Math.max(0, (t - fx.at) / fx.len))
      f.evilK = p.evil ? k : 1 - k
    }
  }
  if (t < sc.end) return f

  const mt = Math.max(0, m.moodT), agent = target(m.anim)
  switch (effectiveMood(m)) {
    case 'idle':
      p.eyesClosed = idleBlink(t - sc.end)
      break
    case 'happy':
      f.dy += hopDy(mt / 0.5)
      if (mt < 0.45) for (const [x, y] of [[-1, -0.5], [12.5, 0.5]])
        for (const [dx, dy] of [[0.5, 0], [0, 0.5], [0.5, 0.5], [1, 0.5], [0.5, 1]]) f.sparks.push([x + dx, y + dy, C.yellow])
      break
    case 'sad': {
      p.eyesClosed = true; f.dy += 0.15
      const k = (mt * 0.9) % 1
      f.extras.push([3.25, 4 + k * 3, 0.5, 0.5, `rgba(127,200,255,${1 - k * 0.6})`])
      break
    }
    case 'working':
      if (agent === 'build') {
        const hit = Math.floor(mt / 0.3) % 2 === 1
        const top = p.bricks.length ? Math.min(...p.bricks.map(b => b[0])) : null
        p.hammerZ = 5; p.tentZ = 5
        if (hit) {
          const ty = top == null ? 5 : top - 2
          p.tent = hitTentacle(ty); p.hammer = hammerHit(11, ty); f.dy += 0.1
          const y = ty + 2, x = BRICK_X
          for (const [a, b] of [[x - 0.5, y - 0.5], [x + 2, y - 0.5], [x - 1, y + 0.3], [x + 2.5, y + 0.3]]) f.sparks.push([a, b, C.yellow])
        } else { p.tent = CURL_2; p.hammer = hammerUp(12, 3) }
      } else if (agent === 'plan') {
        f.extras.push([13, 1, 3, 4, '#eceaf5'])
        const cyc = 2.4, total = (mt % cyc) / cyc * 7.5
        for (let i = 0; i < 3; i++) {
          const len = Math.min(2.5, Math.max(0, total - i * 2.5))
          if (len > 0) f.extras.push([13.25, 1.4 + i, len, 0.35, '#4a4666'])
        }
        p.tentZ = 5
        p.tent = Math.floor(mt / 0.2) % 2 === 0 ? [ROOT, [11, 4], [12, 3]] : [ROOT, [11, 4], [12, 4]]
        const si = Math.floor(((mt % cyc) - 0.1) / 0.08)
        if (si >= 0 && si < 4) p.shine = [2, 3, 6, 7][si]
      } else {
        const k = Math.floor(mt / 0.15) % 2 === 0
        p.tent = k ? [ROOT, [11, 5], [12, 4]] : [ROOT, [11, 4], [12, 4]]
        p.dx = k ? 0.08 : -0.08
        f.glow = 40 + 90 * (Math.sin(mt * 5) * 0.5 + 0.5)
      }
  }
  return f
}

const mix = (a: Rgb, b: Rgb, k: number) => {
  k = Math.min(1, Math.max(0, k))
  return `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * k)).join(',')})`
}

/** Obszar rysowania w komórkach sprite'a: miejsce na rożki, młotek, iskry, wieżę z cegieł i notes. */
export const VIEW = { x: -2, y: -4, w: 19, h: 12 }

/** Rysuje klatkę. `px` = rozmiar komórki w pikselach urządzenia. */
export function draw(g: CanvasRenderingContext2D, px: number, m: Mascot) {
  const fr = compose(m), p = fr.pose, body = mix(C_BODY, C_BODY_EVIL, fr.evilK)
  g.clearRect(0, 0, g.canvas.width, g.canvas.height)
  const ox = -VIEW.x * px + p.dx * px, oy = -VIEW.y * px + fr.dy * px
  const rect = (x: number, y: number, w: number, h: number, col: string) => {
    const x0 = Math.round(ox + x * px), y0 = Math.round(oy + y * px)
    g.fillStyle = col
    g.fillRect(x0, y0, Math.round(ox + (x + w) * px) - x0, Math.round(oy + (y + h) * px) - y0)
  }
  const cell = (x: number, y: number, w: number, col: string) => rect(x, y, w, w, col)

  const layers: Record<number, () => void> = {
    0: () => {
      if (p.glasses == null) return
      GLASSES.forEach((line, ry) => [...line].forEach((ch, cx) => {
        const col = ch === 'G' ? C.frame : ch !== 'L' ? null : p.shine === cx && (ry === 1 || ry === 2) ? 'rgba(255,255,255,.95)' : 'rgba(150,215,255,.45)'
        if (col) cell(1 + cx, p.glasses! + ry, 1, col)
      }))
    },
    1: () => { for (const [x, y, c] of p.hammer) cell(x, y, 1, c) },
    2: () => {
      if (p.horns == null) return
      HORNS.forEach((line, ry) => [...line].forEach((ch, cx) => {
        if (ch === 'H' || ch === 'h') cell(3 + cx, p.horns! + ry, 1, ch === 'H' ? C.horn : C.hornD)
      }))
    },
    3: () => { for (const [x, y, w, h, c] of fr.extras) rect(x, y, w, h, c) },
    4: () => { for (const [x, y] of p.tent) cell(x, y, 1, body) },
    5: () => {
      const glow: Pt[] = []
      PAT.forEach((row, ry) => {
        const line = p.evil && ry >= 1 && ry <= 3 ? EVIL_FACE[ry - 1] : row;
        [...line].forEach((ch, cx) => {
          let col: string | null
          if (ch === '#') col = body
          else if (ch === '.' || ch === '!') col = null
          else if (p.eyesClosed && ry === 2) col = body
          else col = ({ '@': C.eye, '$': C.eye2, B: C.brow, r: C.redD, R: C.red } as Record<string, string>)[ch] ?? null
          if (ch === 'R' && col === C.red) glow.push([cx, ry])
          if (col) cell(cx, ry, 1, col)
        })
      })
      for (const [cx, ry] of glow) {
        const x = ox + (cx + 0.5) * px, y = oy + (ry + 0.5) * px, r = px * 0.9
        g.fillStyle = `rgba(255,46,62,${fr.glow / 255})`
        g.beginPath(); g.roundRect(x - r, y - r, r * 2, r * 2, px * 0.6); g.fill()
        cell(cx, ry, 1, C.red)
      }
    },
    6: () => {
      const brick = (y: number, i: number) => {
        const [a, b] = i % 2 === 1 ? [C.brickD, C.brick] : [C.brick, C.brickD]
        cell(BRICK_X, y, 1, a); cell(BRICK_X + 1, y, 1, b)
      }
      for (const [y, i] of p.bricks) brick(y, i)
      if (p.falling) brick(...p.falling)
    },
  }
  const order: [number, number][] = [[p.glassesZ, 0], [p.hammerZ, 1], [p.hornsZ, 2], [p.tentZ, 4], [3, 5], [2, 6], [4, 3]]
  order.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  for (const [, l] of order) layers[l]()

  for (const [x, y, c] of fr.sparks) cell(x, y, 0.5, c)
  for (const [i, alpha, scale] of fr.stars) {
    const [sx, sy] = i === 0 ? [-1.2, -0.8] : [11.2, 0.2], cx = sx + 0.75, cy = sy + 0.75
    g.fillStyle = `rgba(${YELLOW.join(',')},${Math.min(1, Math.max(0, alpha))})`
    STAR.forEach((line, ry) => [...line].forEach((ch, rx) => {
      if (ch !== '*') return
      const x = cx + (rx * 0.5 - 0.75) * scale, y = cy + (ry * 0.5 - 0.75) * scale
      g.fillRect(ox + x * px, oy + y * px, 0.5 * scale * px, 0.5 * scale * px)
    }))
  }
}

const now = () => performance.now() / 1000
const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Octo na płótnie. Zmiana `agent` odpala animację przejścia, `busy` pętlę pracy,
 * koniec pracy podskok (albo smutną minę, gdy pojawił się `error`).
 * `intro` = zagraj animację wejścia agenta po zamontowaniu.
 */
export function Octo({ agent, busy, error, cell = 3, intro = false, title = 'Octo' }: {
  agent: string, busy: boolean, error: boolean, cell?: number, intro?: boolean, title?: string
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const st = useRef<{ anim: Anim, start: number, mood: Mood, moodSince: number, agent: string, busy: boolean, error: boolean } | null>(null)
  const wake = useRef<() => void>(() => { })

  if (!st.current) {
    const anim = animFor(agent, agent), t = now()
    st.current = { anim, start: intro && !reduced() ? t : t - animLen(anim), mood: busy ? 'working' : 'idle', moodSince: t, agent, busy, error }
  }
  const s = st.current
  if (s.agent !== agent || s.busy !== busy || s.error !== error) {
    const t = now()
    if (s.agent !== agent) {
      s.anim = animFor(s.agent, agent)
      s.start = reduced() ? t - animLen(s.anim) : t
    }
    if (busy && !s.busy) { s.mood = 'working'; s.moodSince = t }
    else if (!busy && s.busy) { s.mood = error ? 'sad' : 'happy'; s.moodSince = t }
    else if (error && !s.error) { s.mood = 'sad'; s.moodSince = t }
    Object.assign(s, { agent, busy, error })
    queueMicrotask(() => wake.current())
  }

  useEffect(() => {
    const el = canvas.current, g = el?.getContext('2d')
    if (!el || !g) return
    let raf = 0, timer = 0, dead = false
    function frame() {
      if (dead || !el || !g) return
      const dpr = window.devicePixelRatio || 1, px = Math.max(1, Math.round(cell * dpr))
      if (el.width !== VIEW.w * px) { el.width = VIEW.w * px; el.height = VIEW.h * px }
      const t = now(), m: Mascot = { anim: s.anim, t: t - s.start, mood: s.mood, moodT: t - s.moodSince }
      draw(g, px, m)
      const wait = reduced() ? Infinity : repaintIn(m)
      if (wait === 0) raf = requestAnimationFrame(frame)
      else if (wait !== Infinity) timer = window.setTimeout(frame, wait * 1000)
    }
    wake.current = () => { cancelAnimationFrame(raf); clearTimeout(timer); frame() }
    frame()
    return () => { dead = true; cancelAnimationFrame(raf); clearTimeout(timer); wake.current = () => { } }
  }, [cell])

  return <canvas ref={canvas} className="octo" role="img" aria-label={title} title={title}
    style={{ width: VIEW.w * cell, height: VIEW.h * cell }} />
}
