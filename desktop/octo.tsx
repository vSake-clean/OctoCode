// Osmiorniczka Octo: sprite 12x8 z animacjami przeniesionymi 1:1 ze starej wersji egui (src/theme.rs).
// Plan = okulary, build = młotek, nyx = rożki i złe oczy. Nastroje: praca, błąd, sukces, bezczynność.
import { useEffect, useRef } from 'react'
import { findAct, pickAct, stage, Stage, type Eyes } from './octo-acts'
import { actsFor, type Running } from './octo-cmds'
import { bridgeFor } from './octo-bridges'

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
  // Kolejność jak w hammerUp, żeby w przejściu młotek się obracał, a nie rozsypywał.
  [tx + 4, ty + 1, C.head], [tx + 4, ty, C.head], [tx + 4, ty - 1, C.headL],
  [tx + 3, ty + 1, C.head], [tx + 3, ty, C.head], [tx + 3, ty - 1, C.headL],
  [tx + 2, ty, C.handle], [tx + 1, ty, C.handle],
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

export type Mascot = { anim: Anim, t: number, mood: Mood, moodT: number, act?: string, actT?: number }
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
  if (m.act) return 0.033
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
  sparks: [number, number, string][], stars: [number, number, number][], extras: [number, number, number, number, string][], stage?: Stage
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

  if (m.act && findAct(m.act)) {
    // Scenka zastępuje młotek i ogonek, a okulary i rożki zostają, chyba że wchodzi nakrycie głowy.
    const a = f.stage = stage(m.act, m.actT || 0)
    p.hammer = []; p.bricks = []; p.tent = a.tent || REST; p.tentZ = 5; p.dx = a.dx; f.dy += a.dy
    if (a.hat) p.horns = null
    return f
  }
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

/** Oko z oryginału: czarny kwadrat 2x2 z jednym białym błyskiem. Spojrzenie przesuwa całe oko, nie zmienia jego wyglądu. */
const LOOK: Partial<Record<Eyes, Pt>> = { left: [-.5, 0], right: [.5, 0], up: [0, -.5] }
/** Miny, których nie da się pokazać samym przesunięciem, w siatce co pół komórki. */
const FACES: Partial<Record<Eyes, string[]>> = {
  heart: ['R..R', 'RRRR', 'RRRR', '.RR.'], star: ['WWKK', 'WWKK', 'KKKW', 'KKKK'],
}
const EYE: Record<string, string> = { K: C.eye, W: C.eye2, R: '#ff4d7e' }

/** Kawałek rysunku: x, y, szerokość, wysokość, kolor i własna alfa. `true` na końcu = przebranie albo okulary: jadą w całości. */
type Bit = [number, number, number, number, string, number, boolean?]
type Face = { evil: boolean, shut: boolean, own: boolean, look: Eyes, legs: number, move: Pt, shine: number | null, z: number[] }
/** Ostatnio narysowana poza, razem z resztkami przerwanego przejścia: z niej wychodzi następne. */
export type Shot = {
  act: string, mode: Mood, dx: number, dy: number, sink: number, alpha: number, evilK: number, glow: number, tent: Pt[], face: Face,
  back: Bit[], front: Bit[], glasses: Bit[], hammer: Bit[], horns: Bit[], bricks: Bit[], extras: Bit[], sparks: Bit[]
}
/** Czas przejścia między scenkami w sekundach, gdy nie ma dla nich mostka. */
export const BLEND = .45
/** Ile sekund trwa przejście z pozy `from` do scenki `act` ('' = spoczynek). */
export const blendLen = (from: Shot, act: string) => from.act !== act && bridgeFor(from.act, act)?.len || BLEND
/** W tej chwili przejścia, na dole przysiadu, stara mina ustępuje nowej. Oczy podmieniają się od razu, bez przenikania. */
const SWAP = .3
export const ease = (k: number) => { k = Math.min(1, Math.max(0, k)); return k * k * (3 - 2 * k) }
/** Macka płynie z jednego ułożenia w drugie, czubek z lekkim opóźnieniem; krótsza wysuwa się ze swojego czubka. */
export function blendTent(a: Pt[], b: Pt[], k: number): Pt[] {
  if (k >= 1 || !a.length || !b.length) return b
  const n = Math.max(a.length, b.length)
  return Array.from({ length: n }, (_, i) => {
    const [x, y] = a[Math.min(i, a.length - 1)], [u, v] = b[Math.min(i, b.length - 1)], e = ease(k * 1.25 - .25 * i / n)
    return [x + (u - x) * e, y + (v - y) * e]
  })
}

/**
 * Krawędź, przy której rekwizyt się składa: zewnętrzna albo (`inward`) ta przy ciele. Szeroki układ rozsuwa się jak kurtyna:
 * górne kawałki do góry, dolne i boczne do dołu, więc nic nie przejeżdża przez oczy.
 */
type Fold = { x: number, y: number, bottom?: number }
type Box = [number, number, number, number]
function foldOf([x0, y0, x1, y1]: Box, inward = false): Fold {
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, vx = cx - 5.5, vy = cy - 3.5
  const inX = (x: number) => Math.min(VIEW.x + VIEW.w, Math.max(VIEW.x, x)), inY = (y: number) => Math.min(VIEW.y + VIEW.h, Math.max(VIEW.y, y))
  if (x1 - x0 >= 10) return { x: 0, y: inY(y0), bottom: inY(y1) }
  const side = Math.abs(vx) > Math.abs(vy), edge = (a: number, b: number, v: number) => v > 0 !== inward ? b : a
  return { x: inX(side ? edge(x0, x1, vx) : cx), y: inY(side ? cy : edge(y0, y1, vy)) }
}
const boxOf = ([x, y, w, h]: Bit | Stage['back'][number]): Box => [x, y, x + w, y + h]
const join = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]
const folded = ([x, y, w, h, c, a]: Bit, f: Fold, s: number, alpha: number): Bit => {
  if (f.bottom == null) return [f.x + (x - f.x) * s, f.y + (y - f.y) * s, w * s, h * s, c, a * alpha]
  const low = Math.max(ease((y + h / 2 - 2) / 3), ease((Math.abs(x + w / 2 - 5.5) - 5.5) / 1.5)), v = f.y + (f.bottom - f.y) * low
  return [x, v + (y - v) * s, w, h * s, c, a * alpha]
}
/** Przebranie ma własne oczy, a okulary je zasłaniają, więc zdejmujemy je w górę w całości, bez składania i blaknięcia. */
const lifted = ([x, y, w, h, c, a]: Bit, k: number): Bit => [x, y - VIEW.h * k, w, h, c, a, true]
/** Osobne przedmioty z zamrożonej klatki: stykające się kawałki składają się razem. */
const apart = new WeakMap<Bit[], Fold[]>()
function foldsOf(list: Bit[], inward: boolean): Fold[] {
  let out = apart.get(list)
  if (!out) {
    let groups: { box: Box, ids: number[] }[] = []
    list.forEach((bit, i) => {
      const g = { box: boxOf(bit), ids: [i] }
      for (let hit; (hit = groups.find(({ box: b }) => b[0] <= g.box[2] + .3 && b[2] >= g.box[0] - .3 && b[1] <= g.box[3] + .3 && b[3] >= g.box[1] - .3));) {
        groups = groups.filter(x => x !== hit); g.box = join(g.box, hit.box); g.ids.push(...hit.ids)
      }
      groups.push(g)
    })
    out = []
    for (const g of groups) { const f = foldOf(g.box, inward); for (const i of g.ids) out[i] = f }
    apart.set(list, out)
  }
  return out
}
/** Stare rekwizyty zwijają się od razu i znikają przed końcem przejścia. */
function leave(list: Bit[], k: number, inward = false): Bit[] {
  if (k <= 0) return list
  if (k >= .7 || !list.length) return []
  const a = 1 - ease((k - .2) / .5), s = 1 - .85 * ease(k / .7), f = foldsOf(list, inward)
  return list.map((bit, i) => bit[6] ? lifted(bit, ease((k - .1) / .6)) : folded(bit, f[i], s, a)).filter(bit => bit[5] > .01)
}
/** Nowe rosną z wyprzedzeniem ciała i lekko przestrzeliwują rozmiar. */
function arrive(list: Bit[], k: number, f: Fold): Bit[] {
  const a = ease(k / .4), u = ease(k / .85) - 1, s = .15 + .85 * (1 + 2 * u * u * u + u * u)
  return a < .01 ? [] : list.map(bit => bit[6] ? lifted(bit, 1 - ease(k / .6)) : folded(bit, f, s, a))
}
/** Skąd wjeżdża scenka: jedna krawędź na całe przejście, choć rekwizyty już się ruszają. */
const doors = new Map<string, Fold>()
function doorOf(id: string): Fold {
  let f = doors.get(id)
  if (!f) {
    const boxes: Box[] = []
    for (let t = 0; t <= .6; t += .1) { const s = stage(id, t); boxes.push(...[...s.back, ...s.front].map(boxOf)) }
    doors.set(id, f = foldOf(boxes.length ? boxes.reduce(join) : [12, 0, 17, 8]))
  }
  return f
}
const bits = (list: Stage['back'], veil = false): Bit[] => list.map(([x, y, w, h, c]) => veil ? [x, y, w, h, c, 1, true] : [x, y, w, h, c, 1])
const LENS = 'rgba(150,215,255,.45)'
const glassBits = (top: number): Bit[] => GLASSES.flatMap((line, ry) => [...line].flatMap((ch, cx): Bit[] => ch === '.' ? [] : [[1 + cx, top + ry, 1, 1, ch === 'G' ? C.frame : LENS, 1, true]]))
const hornBits = (top: number): Bit[] => HORNS.flatMap((line, ry) => [...line].flatMap((ch, cx): Bit[] => ch === '.' ? [] : [[3 + cx, top + ry, 1, 1, ch === 'H' ? C.horn : C.hornD, 1]]))
const brickBits = ([y, i]: [number, number]): Bit[] => {
  const [a, b] = i % 2 === 1 ? [C.brickD, C.brick] : [C.brick, C.brickD]
  return [[BRICK_X, y, 1, 1, a, 1], [BRICK_X + 1, y, 1, 1, b, 1]]
}

/**
 * Rysuje klatkę i zwraca jej pozę. `px` = rozmiar komórki w pikselach urządzenia.
 * `from` i `k` (0-1, liniowo) = przejście z poprzedniej pozy: ciało przysiada i odbija się, macka płynie, stare rekwizyty
 * się składają, nowe wyrastają. Oczy są zawsze ostre i pełne. k = 0 to dokładnie `from`, k = 1 zwykła klatka.
 */
export function draw(g: CanvasRenderingContext2D, px: number, m: Mascot, from: Shot | null = null, k = 1): Shot {
  const fr = compose(m), p = fr.pose, scene = fr.stage, act = scene ? m.act! : '', mode = scene || m.t < script(m.anim).end ? 'idle' : effectiveMood(m)
  const old = k < 1 ? from : null, e = ease((k - .08) / .92), mixed = (a: number, b: number) => a + (b - a) * e
  const look = scene?.eyes ?? 'open', shut = scene ? look === 'closed' : p.eyesClosed
  // Złe oczy nyxa zostają sobą: mrugają po swojemu, zmieniają się tylko w serca. Radość to zwykłe oczy i rumieńce.
  let face: Face = {
    evil: p.evil, shut, look, legs: scene?.legs || 0, move: p.glasses == null && LOOK[look] || [0, 0], shine: p.shine, z: [p.glassesZ, p.hammerZ, p.hornsZ, p.tentZ],
    own: !!scene && !shut && look !== 'open' && look !== 'happy' && (!p.evil || look === 'heart'),
  }
  let solid = scene?.alpha ?? 1, sink = 0
  const veil = !!scene?.hat && solid < .5
  let back = bits(scene?.back || [], veil), front = bits(scene?.front || [], veil)
  if (old) {
    p.dx = mixed(old.dx, p.dx); fr.dy = mixed(old.dy, fr.dy); p.tent = blendTent(old.tent, p.tent, k)
    // Ciało wraca, zanim odsłoni je stare przebranie, a blaknie dopiero pod nowym.
    solid = old.alpha + (solid - old.alpha) * ease(solid > old.alpha ? k / .3 : (k - .6) / .4); fr.evilK = mixed(old.evilK, fr.evilK); fr.glow = mixed(old.glow, fr.glow)
    if (k < SWAP) face = old.face
    // Przysiad i odbicie: stopy stoją, uginają się tylko nogi. Gdy nic się nie zmienia, ciało stoi spokojnie.
    sink = Math.min(.8, mixed(old.sink, 0) + (old.act !== act || old.mode !== mode ? .5 * Math.sin(ease(k) * Math.PI * 2) * (1 - .6 * k) : 0))
    const door = act ? doorOf(act) : null
    back = [...leave(old.back, k), ...door ? arrive(back, k, door) : []]; front = [...leave(old.front, k), ...door ? arrive(front, k, door) : []]
    const bridge = k > 0 && old.act !== act ? bridgeFor(old.act, act) : null
    if (bridge) {
      const s = new Stage()
      bridge.play(s, k); p.dx += s.dx; fr.dy += s.dy; back.push(...bits(s.back)); front.push(...bits(s.front))
      if (s.tent) p.tent = blendTent(p.tent, s.tent, Math.min(k, 1 - k) * 5)
    }
  }
  /** Część ciała: ta sama w obu pozach przesuwa się, inna wyrasta, a stara się chowa. */
  const part = (was: Bit[] | undefined, is: Bit[], inward = true): Bit[] => !was ? is
    : was.length === is.length && is.every((b, i) => b[4] === was[i][4]) ? is.map((b, i) => b.map((v, j) => j === 4 || j === 6 ? v : mixed(was[i][j] as number, v as number)) as Bit)
      : [...leave(was, k, inward), ...is.length ? arrive(is, k, foldOf(is.map(boxOf).reduce(join), inward)) : []]
  const glasses = part(old?.glasses, p.glasses == null ? [] : glassBits(p.glasses), false), horns = part(old?.horns, p.horns == null ? [] : hornBits(p.horns))
  const hammer = part(old?.hammer, p.hammer.map(([x, y, c]) => [x, y, 1, 1, c, 1])), extras = part(old?.extras, bits(fr.extras))
  const bricks = part(old?.bricks, [...p.bricks, ...p.falling ? [p.falling] : []].flatMap(brickBits)), sparks = part(old?.sparks, fr.sparks.map(([x, y, c]) => [x, y, .5, .5, c, 1]))

  const body = mix(C_BODY, C_BODY_EVIL, fr.evilK)
  g.globalAlpha = 1
  g.clearRect(0, 0, g.canvas.width, g.canvas.height)
  // Ciało przesuwa się o całe piksele, żeby oczy w ruchu miały ten sam rysunek co w spoczynku.
  const ox = Math.round((p.dx - VIEW.x) * px), oy = Math.round((fr.dy + sink - VIEW.y) * px), feet = Math.round((fr.dy - VIEW.y) * px)
  const rect = (x: number, y: number, w: number, h: number, col: string) => {
    const x0 = Math.round(ox + x * px), y0 = Math.round(oy + y * px)
    g.fillStyle = col
    g.fillRect(x0, y0, Math.round(ox + (x + w) * px) - x0, Math.round(oy + (y + h) * px) - y0)
  }
  const worn = (list: Bit[], base = solid) => { for (const [x, y, w, h, c, a] of list) { g.globalAlpha = base * a; rect(x, y, w, h, c) } g.globalAlpha = base }
  // Rekwizyty stoją w miejscu, więc rysujemy je bez przesunięcia ciała.
  const props = (list: Bit[]) => {
    for (const [x, y, w, h, c, a] of list) {
      const x0 = Math.round((x - VIEW.x) * px), y0 = Math.round((y - VIEW.y) * px)
      g.globalAlpha = a; g.fillStyle = c
      g.fillRect(x0, y0, Math.max(1, Math.round((x + w - VIEW.x) * px) - x0), Math.max(1, Math.round((y + h - VIEW.y) * px) - y0))
    }
  }
  const cell = (x: number, y: number, w: number, col: string) => rect(x, y, w, w, col)

  const layers: Record<number, () => void> = {
    0: () => worn(face.shine == null ? glasses : glasses.map((b): Bit => b[4] === LENS && Math.round(b[0]) === 1 + face.shine! ? [b[0], b[1], b[2], b[3], 'rgba(255,255,255,.95)', b[5], b[6]] : b)),
    1: () => worn(hammer),
    2: () => worn(horns),
    3: () => worn(extras),
    // Czubek macki leży na ziemi także w przysiadzie. Kratki jeszcze zwinięte w jedną rysujemy raz.
    4: () => {
      g.fillStyle = body; let last = ''
      for (const [x, y] of p.tent) {
        const x0 = Math.round(ox + x * px), y0 = Math.round(sink > 0 ? Math.min(oy + y * px, feet + Math.max(7, y) * px) : oy + y * px)
        if (last !== (last = x0 + ',' + y0)) g.fillRect(x0, y0, px, px)
      }
    },
    5: () => {
      const glow: Pt[] = [], { evil, shut, own, look, legs, move: [mx, my] } = face
      PAT.forEach((row, ry) => {
        const line = evil && ry >= 1 && ry <= 3 ? EVIL_FACE[ry - 1] : row;
        [...line].forEach((ch, cx) => {
          let col: string | null
          if (legs && ry === 7 && (cx >> 1) % 2 === legs - 1) return
          if (ch === '#') col = body
          else if (ch === '.' || ch === '!') col = null
          else if (shut && ry === 2 || own && ry > 1) col = body
          else col = ({ '@': C.eye, '$': C.eye2, B: C.brow, r: C.redD, R: C.red } as Record<string, string>)[ch] ?? null
          if (ch === 'R' && col === C.red) glow.push([cx, ry])
          if (!col) return
          if (ry < 6) cell(cx, ry, 1, col)
          else { const y = ry === 6 ? oy + 6 * px : feet + 7 * px; g.fillStyle = col; g.fillRect(ox + cx * px, y, px, feet + (ry + 1) * px - y) }
        })
      })
      if (look === 'happy') for (const x of [2, 9]) rect(x, 4, 1, .5, '#ff7ab8')
      if (own) for (const x of [3, 7]) {
        const shape = FACES[look]
        if (shape) shape.forEach((row, j) => [...row].forEach((ch, i) => { if (EYE[ch]) cell(x + i / 2, 2 + j / 2, .5, EYE[ch]) }))
        else if (look === 'wide') { cell(x - .25, 1.75, 2.5, C.eye); cell(x - .25, 1.75, 1.25, C.eye2) }
        else { cell(x + mx, 2 + my, 2, C.eye); cell(x + mx, 2 + my, 1, C.eye2) }
      }
      for (const [cx, ry] of glow) {
        const x = ox + (cx + 0.5) * px, y = oy + (ry + 0.5) * px, r = px * 0.9
        g.fillStyle = `rgba(255,46,62,${fr.glow / 255})`
        g.beginPath(); g.roundRect(x - r, y - r, r * 2, r * 2, px * 0.6); g.fill()
        cell(cx, ry, 1, C.red)
      }
    },
    6: () => worn(bricks),
  }
  const [zg, zh, zr, zt] = face.z, order: [number, number][] = [[zg, 0], [zh, 1], [zr, 2], [zt, 4], [3, 5], [2, 6], [4, 3]]
  order.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  props(back)
  g.globalAlpha = solid
  for (const [, l] of order) layers[l]()
  props(front)
  worn(sparks, 1)

  const stars: Bit[] = []
  for (const [i, alpha, scale] of fr.stars) {
    const [sx, sy] = i === 0 ? [-1.2, -0.8] : [11.2, 0.2], cx = sx + 0.75, cy = sy + 0.75
    g.fillStyle = `rgba(${YELLOW.join(',')},${Math.min(1, Math.max(0, alpha))})`
    STAR.forEach((line, ry) => [...line].forEach((ch, rx) => {
      if (ch !== '*') return
      const x = cx + (rx * 0.5 - 0.75) * scale, y = cy + (ry * 0.5 - 0.75) * scale
      g.fillRect(ox + x * px, oy + y * px, 0.5 * scale * px, 0.5 * scale * px)
      stars.push([x, y, .5 * scale, .5 * scale, C.yellow, Math.min(1, Math.max(0, alpha))])
    }))
  }
  return { act, mode, dx: p.dx, dy: fr.dy, sink, alpha: solid, evilK: fr.evilK, glow: fr.glow, tent: p.tent, face, back, front, glasses, hammer, horns, bricks, extras, sparks: [...sparks, ...stars] }
}

const now = () => performance.now() / 1000
const reduced = () => typeof document !== 'undefined' && document.documentElement.dataset.motion === 'off' || typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** Jak często Octo sam z siebie coś odgrywa: przedział sekund albo null. */
const PACE: Record<string, [number, number] | null> = { often: [2, 6], normal: [8, 20], off: null }
const pace = () => PACE[localStorage.getItem('octo') || 'normal'] ?? null

/** W pracy najpierw scenka narzędzia, a gdy trwa ono dłużej albo model myśli, dowolna inna, byle nie drzemka. */
export function nextAct(busy: boolean, work: string, last: string) {
  if (busy && work && work !== last) return work
  const id = pickAct(last)
  return busy && id === 'sen' ? last === 'laptop' ? 'kawa' : 'laptop' : id
}

/** Tyle sekund scenka komendy gra na pewno, nawet gdy komenda trwała chwilę. */
export const HOLD_ACT = 2.2
type Queue = { act: string, actAt: number, last: string, todo: string[], cut: number }
/** Nowa komenda: jej scenki idą do kolejki, a bieżąca ustępuje od razu (scenka innej komendy dopiero po HOLD_ACT). */
export function enqueue(q: Queue, list: string[], t: number) {
  const tail = q.todo.at(-1) || q.act
  const fresh = list.filter((id, i) => findAct(id) && !(i === 0 && id === tail))
  if (!fresh.length) return
  q.todo = [...q.todo, ...fresh].slice(-4)
  q.cut = q.act && findAct(q.act)!.group === 'Komendy' ? Math.max(t, q.actAt + HOLD_ACT) : t
}
/** Czy bieżąca scenka ma już ustąpić: skończyła się albo czeka następna komenda. */
export const over = (q: Queue, t: number) => !!q.act && (t - q.actAt >= findAct(q.act)!.len || !!q.todo.length && t >= q.cut)
/** Następna scenka: najpierw kolejka komend. */
export function advance(q: Queue, busy: boolean, work: string, t: number) {
  const id = q.todo.shift()
  q.act = q.last = id || nextAct(busy, work, q.last); q.actAt = t; q.cut = t + HOLD_ACT
}

/**
 * Octo na płótnie. Zmiana `agent` odpala animację przejścia, `busy` pętlę pracy,
 * koniec pracy podskok (albo smutną minę, gdy pojawił się `error`).
 * `intro` = zagraj animację wejścia agenta po zamontowaniu. `tool` = narzędzie w toku, z którego wynika scenka.
 * `show` = odgrywaj w kółko tę jedną scenkę (galeria). Kliknięcie odpala losową.
 */
export function Octo({ agent, busy, error, cell = 3, intro = false, title = 'Octo', tool, show, still = false }: {
  agent: string, busy: boolean, error: boolean, cell?: number, intro?: boolean, title?: string, tool?: Running & { id?: string }, show?: string, still?: boolean
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const st = useRef<{ anim: Anim, start: number, mood: Mood, moodSince: number, agent: string, busy: boolean, error: boolean, act: string, actAt: number, last: string, next: number, work: string, todo: string[], cut: number } | null>(null)
  const wake = useRef<() => void>(() => { })
  const acts = busy ? actsFor(tool) : []
  // Drugi `git push` z rzędu to nowa komenda, więc liczy się też numer narzędzia.
  const work = acts.length ? (tool?.id || '') + '\n' + acts.join() : ''

  if (!st.current) {
    const anim = animFor(agent, agent), t = now()
    st.current = { anim, start: intro && !reduced() ? t : t - animLen(anim), mood: busy ? 'working' : 'idle', moodSince: t, agent, busy, error, act: '', actAt: t, last: '', next: t + (busy ? .8 : 4), work, todo: acts.slice(), cut: 0 }
  }
  const s = st.current
  if (s.agent !== agent || s.busy !== busy || s.error !== error || s.work !== work) {
    const t = now()
    if (s.agent !== agent) {
      s.anim = animFor(s.agent, agent)
      s.start = reduced() ? t - animLen(s.anim) : t
      s.act = ''
    }
    if (busy && !s.busy) { s.mood = 'working'; s.moodSince = t; s.act = ''; s.next = t + .8 }
    else if (!busy && s.busy) {
      s.act = !error && t - s.moodSince > 60 && pace() && !reduced() ? 'fajerwerki' : ''; s.actAt = t
      s.todo = []; s.mood = error ? 'sad' : 'happy'; s.moodSince = t; s.next = t + 6
    } else if (error && !s.error) { s.mood = 'sad'; s.moodSince = t; s.act = '' }
    if (work && work !== s.work && busy) { enqueue(s, acts, t); if (!s.act && s.todo.length) s.next = 0 }
    Object.assign(s, { agent, busy, error, work })
    queueMicrotask(() => wake.current())
  }
  const perform = () => {
    if (show || reduced()) return
    const t = now()
    s.act = s.last = pickAct(s.last); s.actAt = t; s.cut = t + HOLD_ACT; s.start = Math.min(s.start, t - animLen(s.anim))
    wake.current()
  }

  useEffect(() => {
    const el = canvas.current, g = el?.getContext('2d')
    if (!el || !g) return
    let raf = 0, timer = 0, dead = false, shot: Shot | null = null, from: Shot | null = null, key = '', turned = -9
    const began = now()
    function frame() {
      if (dead || !el || !g) return
      const dpr = window.devicePixelRatio || 1, px = Math.max(1, Math.round(cell * dpr))
      if (el.width !== VIEW.w * px) { el.width = VIEW.w * px; el.height = VIEW.h * px }
      const t = now(), m: Mascot = { anim: s.anim, t: t - s.start, mood: s.mood, moodT: t - s.moodSince }, quiet = reduced()
      if (show) {
        const len = findAct(show)!.len
        Object.assign(m, { t: 1e6, act: show, actT: still || quiet ? len * (({ atrament: .13, chowany: .95, kotwica: .8 } as Record<string, number>)[show] ?? .62) : (t - began) % len })
      } else if (!quiet) {
        const between = pace()
        if (over(s, t)) { s.act = ''; s.next = t + (s.busy ? 0 : between ? between[0] + Math.random() * (between[1] - between[0]) : 30) }
        if (!s.act && t >= s.next && between && m.t >= animLen(s.anim) && !(s.mood === 'sad' && m.moodT < SAD_LEN) && !document.hidden) {
          advance(s, s.busy, s.work.split('\n')[1]?.split(',')[0] || '', t)
        }
        if (s.act) { m.act = s.act; m.actT = t - s.actAt }
      }
      // Każda zmiana scenki, nastroju albo końca wejścia agenta zaczyna przejście od tego, co widać teraz.
      const pose = m.act ? m.act + (show ? '' : s.actAt) : (s.mood === 'sad' ? effectiveMood(m) : s.mood) + (m.t < script(s.anim).end ? s.anim + s.start : '')
      if (pose !== key) { from = key && !quiet && !document.hidden ? shot : null; key = pose; turned = t }
      if (quiet) from = null
      const k = from ? (t - turned) / blendLen(from, m.act || '') : 1
      shot = draw(g, px, m, from, k)
      if (k >= 1) from = null
      if (quiet || still) return
      let wait = from ? 0 : show ? .033 : repaintIn(m)
      if (!m.act && s.next > t) wait = Math.min(wait, s.next - t)
      if (document.hidden) wait = Math.max(wait, 1)
      if (wait === 0) raf = requestAnimationFrame(frame)
      else timer = window.setTimeout(frame, wait * 1000)
    }
    wake.current = () => { cancelAnimationFrame(raf); clearTimeout(timer); frame() }
    frame()
    return () => { dead = true; cancelAnimationFrame(raf); clearTimeout(timer); wake.current = () => { } }
  }, [cell, show, still])

  return <canvas ref={canvas} className="octo" role="img" aria-label={title} title={title} onClick={perform}
    style={{ width: VIEW.w * cell, height: VIEW.h * cell }} />
}
