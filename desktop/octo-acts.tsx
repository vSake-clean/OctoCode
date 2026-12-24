// 80 scenek Octo. Każda to funkcja czasu, która ustawia pozę i dokłada rekwizyty w siatce sprite'a (ciało: x 0-11, y 0-7).
import { actsFor, type Running } from './octo-cmds'
export type Pt = [number, number]
export type Rect = [number, number, number, number, string]
export type Eyes = 'open' | 'closed' | 'happy' | 'wide' | 'left' | 'right' | 'up' | 'heart' | 'star'
export class Stage {
  back: Rect[] = []; front: Rect[] = []
  dx = 0; dy = 0; eyes: Eyes = 'open'; tent: Pt[] | null = null; legs = 0; hat = false; alpha = 1; tint = ''
  r(x: number, y: number, w: number, h: number, c: string) { this.front.push([x, y, w, h, col(c)]) }
  b(x: number, y: number, w: number, h: number, c: string) { this.back.push([x, y, w, h, col(c)]) }
  /** Obrazek z liter, `k` to rozmiar jednej kratki. */
  art(x: number, y: number, rows: string[], k = 1, back = false) {
    rows.forEach((row, j) => [...row].forEach((ch, i) => { if (ch !== '.') (back ? this.back : this.front).push([x + i * k, y + j * k, k, k, col(ch)]) }))
  }
}
const INK: Record<string, string> = {
  K: '#30334d', W: '#ffffff', L: '#dfe3ec', G: '#9ca3af', D: '#596273', R: '#ff4d5e', r: '#b3202f', Y: '#ffd23f', O: '#ff9440', o: '#8b5a2b',
  B: '#4aa3ff', b: '#2563c9', C: '#8fd8ff', N: '#4cc38a', n: '#22774f', P: '#ff7ab8', V: '#b794ff', T: '#e8c39e', S: '#bcd4f5'
}
const col = (c: string) => INK[c] || c
const TAU = Math.PI * 2
const sin = (t: number, hz = 1) => Math.sin(t * hz * TAU)
const flip = (t: number, hz: number) => Math.floor(t * hz) % 2
const clamp = (x: number) => Math.min(1, Math.max(0, x))
/** 0→1 między a i b, z łagodnym początkiem i końcem. */
const go = (t: number, a: number, b: number) => { const k = clamp((t - a) / (b - a)); return k * k * (3 - 2 * k) }
const hop = (t: number, len = .5, h = .8) => { const k = (t % len) / len; return -4 * h * k * (1 - k) }
const seed = (n: number) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x) }
const REST: Pt[] = [[10, 5], [11, 6], [11, 7]], HOLD: Pt[] = [[10, 5], [11, 4], [12, 4]], HOLD_LOW: Pt[] = [[10, 5], [11, 5], [12, 5]]
const UP: Pt[] = [[10, 5], [11, 4], [11, 3], [11, 2]], HIGH: Pt[] = [...UP, [11, 1], [11, 0]], CURL: Pt[] = [[10, 5], [11, 4], [12, 3]]
const HAT_RED = ['....W', '..RR.', '.RRRR', 'WWWWWW']

type Act = { id: string, name: string, group: string, len: number, play: (s: Stage, t: number) => void }
export const ACTS: Act[] = []
let group = ''
const act = (id: string, name: string, len: number, play: Act['play']) => ACTS.push({ id, name, group, len, play })

group = 'Praca'
act('laptop', 'Klepie kod', 6, (s, t) => {
  s.eyes = 'right'; s.tent = flip(t, 7) ? HOLD_LOW : [[10, 5], [11, 5], [12, 4]]; s.legs = flip(t, 7) + 1
  s.r(12, 1.5, 5, 3.5, 'K'); s.r(12, 5, 5, .7, 'G')
  for (let i = 0; i < 4; i++) { const n = Math.floor(t * 3) + i, w = 1 + seed(n) * 2.6; s.r(12.5 + (seed(n + 9) > .6 ? .6 : 0), 2 + i * .7, w * (i === 3 ? (t * 3) % 1 : 1), .4, 'NVBY'[n % 4]) }
})
act('kawa', 'Przerwa na kawę', 6, (s, t) => {
  const up = go(t, 1.6, 2.2) - go(t, 3.4, 4), y = 3 - up * 1.4, x = 12 - up * 2.2
  s.tent = up > .5 ? [[10, 5], [11, 4], [11, 3]] : HOLD; s.eyes = up > .5 ? 'closed' : t > 4 ? 'happy' : 'right'
  s.art(x, y, ['WWWW.', 'WooWW', 'WWWWW', '.WW..'])
  for (let i = 0; i < 3; i++) { const k = (t * .7 + i / 3) % 1; s.r(x + .8 + i * .8 + sin(t + i, .6) * .25, y - .6 - k * 2.4, .4, .7, `rgba(190,200,220,${.9 * (1 - k)})`) }
})
act('ksiazka', 'Czyta dokumentację', 7, (s, t) => {
  s.eyes = flip(t, .7) ? 'left' : 'open'; s.tent = CURL
  s.r(1, 4.6, 5, 3.2, 'b'); s.r(6, 4.6, 5, 3.2, 'b'); s.r(1.4, 4.3, 4.4, 3, 'W'); s.r(6.2, 4.3, 4.4, 3, 'W')
  for (let i = 0; i < 3; i++) { s.r(1.9, 4.8 + i * .8, 3.2, .3, 'G'); s.r(6.8, 4.8 + i * .8, 3.2, .3, 'G') }
  const k = (t % 1.8) / .5; if (k < 1) { const x = 6 + Math.cos(k * Math.PI) * 4.2; s.r(Math.min(6, x), 4.2, Math.abs(x - 6) + .2, 3, 'L') }
})
act('lupa', 'Szuka w plikach', 6, (s, t) => {
  const x = 6 + sin(t, .28) * 5.5, y = 1.2 + sin(t, .56) * .8
  s.eyes = x < 5 ? 'left' : 'right'; s.tent = x > 5 ? UP : CURL
  s.art(x, y, ['.KKK.', 'K...K', 'K...K', 'K...K', '.KKK.'], .8); s.r(x + .8, y + .8, 2.4, 2.4, 'rgba(143,216,255,.35)'); s.r(x + 3.4, y + 3.4, .8, .8, 'o'); s.r(x + 4.1, y + 4.1, .8, .8, 'o')
})
act('list', 'Dostaje wiadomość', 6, (s, t) => {
  const k = go(t, 0, 1.5), x = 18 - k * 5.8, y = 1 + sin(t, 1) * .3
  s.eyes = t < 2 ? 'right' : t < 4 ? 'wide' : 'heart'; s.tent = t > 1.5 ? CURL : REST
  if (t > 2.4) { s.r(x + .5, y - 1.6, 4, 2.4, 'W'); s.r(x + 1, y - 1.1, 3, .35, 'P'); s.r(x + 1, y - .4, 2, .35, 'P') }
  s.art(x, y, t > 2.2 ? ['LLLLL', 'LLLLL', 'LLLLL'] : ['GLLLG', 'LGRGL', 'LLLLL'])
  if (t < 1.5) { s.r(x + 4.5, y - 1, 1.6, .7, 'S'); s.r(x - 1, y - 1, 1.6, .7, 'S') }
})
act('pomysl', 'Ma pomysł', 5, (s, t) => {
  const on = t > 1.4; s.eyes = on ? 'wide' : 'up'; s.dy = on && t < 2.4 ? hop(t - 1.4, .5) : 0; s.hat = true; s.tent = on ? UP : REST
  s.art(4.2, -4, on ? ['.YYY', 'YYWY', 'YYYY', '.GG'] : ['.DDD', 'DDGD', 'DDDD', '.GG'], .9)
  if (on && flip(t, 3)) for (const [x, y] of [[2.6, -3.5], [8.6, -3.5], [2.2, -1.8], [9, -1.8]]) s.r(x, y, .7, .5, 'Y')
})
act('pluskwa', 'Poluje na buga', 6, (s, t) => {
  const hit = t > 3.4, x = Math.min(13.5, -2 + t * 5 - (t > 2 ? (t - 2) * 1.2 : 0)), leg = flip(t, 8) * .3
  s.eyes = t < 1.5 ? 'left' : hit ? 'happy' : 'right'
  if (!hit) { s.r(x, 6.4, 2.2, 1.2, 'R'); s.r(x + .9, 6.4, .3, 1.2, 'K'); s.r(x + 2.1, 6.6, .7, .8, 'K'); for (const i of [0, 1, 2]) s.r(x + .2 + i * .8, 7.5 + (i % 2 ? leg : 0), .3, .4, 'K') } else s.r(12.8, 7.5, 3.4, .4, 'r')
  const d = go(t, 3.2, 3.4); s.tent = d ? [[10, 5], [11, 5], [12, 6]] : UP
  if (d) { s.r(12.6, 5 + d * .8, 3.8, 1, 'G'); if (t < 4) s.art(12, 3, ['Y.Y.Y', '.....', 'Y...Y'], .8) } else { s.r(11, .6, .6, 2.4, 'o'); s.r(9.8, -.6, 3.4, 1.4, 'G') }
})
act('zebatki', 'Kręci zębatkami', 6, (s, t) => {
  s.eyes = 'right'; s.tent = CURL; s.dx = sin(t, 2) * .08
  const gear = (x: number, y: number, r: number, a: number, c: string) => { for (let i = 0; i < 8; i++) { const q = a + i * TAU / 8; s.r(x + Math.cos(q) * r - .4, y + Math.sin(q) * r - .4, .8, .8, c) } s.r(x - r * .75, y - r * .75, r * 1.5, r * 1.5, c); s.r(x - .4, y - .4, .8, .8, 'K') }
  gear(14.6, 1.2, 1.8, t * 1.6, 'G'); gear(13.6, 5, 1.4, -t * 2.05 + .4, 'O')
})
act('testy', 'Odhacza testy', 6, (s, t) => {
  s.tent = flip(t, 2) ? CURL : HOLD; s.r(12.4, -1, 4.4, 7.4, 'W'); s.r(13.6, -1.6, 2, 1, 'o'); s.eyes = t > 4.6 ? 'happy' : 'right'; s.dy = t > 4.6 ? hop(t - 4.6, .45) : 0
  for (let i = 0; i < 4; i++) { const y = .1 + i * 1.5, ok = t > .8 + i; s.r(12.9, y, .9, .9, ok ? 'N' : 'L'); if (ok) s.r(13.15, y + .3, .4, .35, 'W'); s.r(14.2, y + .25, 2.1, .4, ok ? 'G' : 'L') }
})
act('galaz', 'Łączy gałęzie', 6, (s, t) => {
  s.eyes = 'right'; s.tent = CURL
  const k = t / 1.1, line = (x: number, y: number, w: number, h: number, c: string, a: number) => { const v = clamp(k - a); if (v) h > w ? s.r(x, y + h * (1 - v), w, h * v, c) : s.r(x, y, w * v, h, c) }
  line(13, -3, .5, 10, 'V', 0); line(13.5, 4, 2.3, .5, 'N', 1); line(15.4, .4, .5, 3.8, 'N', 1.6); line(13.5, .2, 2.3, .5, 'N', 2.6)
  ;[[13.25, 6, 'V', .1], [13.25, 4.2, 'V', .9], [15.65, 2.3, 'N', 2.2], [13.25, .4, 'Y', 3.4], [13.25, -2.4, 'V', 3.9]].forEach(([x, y, c, a]) => { if (k > +a) s.r(+x - .7, +y - .7, 1.4, 1.4, String(c)) })
  if (k > 3.4 && k < 4.4) s.eyes = 'star'
})
act('rakieta', 'Wysyła na produkcję', 6, (s, t) => {
  const y = 1 - Math.pow(Math.max(0, t - 2), 2) * 2.4, shake = t > 1 && t < 3 ? sin(t, 9) * .12 : 0
  s.eyes = t > 2.4 ? 'up' : 'right'; s.tent = t < 1 ? HOLD_LOW : CURL; s.dx = shake / 2
  s.art(13 + shake, y, ['..W..', '.RWR.', '.WBW.', '.WWW.', 'RWWWR'], .9)
  if (t > 1) { s.r(14.3 + shake, y + 4.5, 1.6, 1 + flip(t, 9) * .8, 'O'); s.r(14.7 + shake, y + 4.5, .8, .9, 'Y'); for (let i = 0; i < 5; i++) { const k = (t * 1.3 + i / 5) % 1; s.r(12 + i + (i - 2) * k, 7 - k * .6, .9, .7, `rgba(170,175,190,${.8 * (1 - k)})`) } }
})
act('kask', 'Remont na budowie', 6, (s, t) => {
  s.hat = true; s.art(2, -2, ['..OYYO..', '.OOYYOO.', 'OOOOOOOO']); const up = flip(t, 2.5); s.tent = up ? CURL : HOLD_LOW; s.eyes = up ? 'right' : 'closed'
  s.r(12.3, up ? .6 : 4, .6, 3, 'o'); s.r(11.6, up ? -.4 : 3.6, 2.4, 1.2, 'G'); s.r(13.2, 6.4, 3.4, 1.4, 'o'); s.r(14.6, up ? 5.2 : 5.8, .5, up ? 1.2 : .6, 'L')
  if (!up) s.art(13, 4, ['Y..Y', '....', 'Y..Y'], .5)
})

group = 'Morze'
act('babelki', 'Puszcza bąbelki', 6, (s, t) => {
  s.eyes = flip(t, .8) ? 'happy' : 'up'; s.dy = sin(t, .5) * .25
  for (let i = 0; i < 9; i++) { const k = (t * .4 + seed(i)) % 1, x = -1.5 + seed(i + 5) * 17 + sin(t + i, .5) * .4, q = .6 + seed(i + 9) * 1; s.r(x, 7 - k * 11, q, q, `rgba(120,205,255,${.75 * (1 - k)})`); s.r(x + q * .2, 7 - k * 11 + q * .2, q * .3, q * .3, 'W') }
})
act('lawica', 'Ławica rybek', 7, (s, t) => {
  s.eyes = t < 2.5 ? 'left' : t < 4.5 ? 'up' : 'right'; s.dy = sin(t, .4) * .2
  for (let i = 0; i < 6; i++) { const x = -5 + t * 3.6 - (i % 3) * 2.4, y = -3.6 + (i % 2) * 1.5 + sin(t + i * .3, .8) * .3 + (i > 2 ? .7 : 0); s.art(x, y, flip(t + i / 6, 5) ? ['O.OO.', '.OOKO', 'O.OO.'] : ['..OO.', 'OOOKO', '..OO.'], .5) }
})
act('krab', 'Wita kraba', 7, (s, t) => {
  const x = 18 - go(t, 0, 1.6) * 5.6 + go(t, 5.4, 7) * 6, w = flip(t, 4)
  s.eyes = 'right'; s.tent = t > 1.6 && t < 5.4 ? (w ? UP : CURL) : REST
  s.art(x, 4.5, w ? ['R...R', '.K.K.', 'RRRRR', '.RRR.', 'R...R'] : ['.....', 'RK.KR', 'RRRRR', '.RRR.', '.R.R.'], .75)
})
act('lodka', 'Rejs żaglówką', 7, (s, t) => {
  s.dy = -1 + sin(t, .4) * .35; s.dx = sin(t, .2) * .5; s.eyes = 'right'; s.legs = 1
  s.r(5.5 + s.dx, -4 + s.dy, .5, 5, 'o'); s.art(6 + s.dx, -4 + s.dy, ['WR....', 'WWRR..', 'WWWRR.'], .8)
  s.r(-1 + s.dx, 5.2 + s.dy, 14, 1.2, 'o'); s.r(0 + s.dx, 6.4 + s.dy, 12, 1, '#6d431d')
  for (let i = -1; i < 10; i++) s.r(i * 2 - (t * 2) % 2, 6.6 + (i % 2 ? .25 : 0), 1.9, 1.6, i % 2 ? 'B' : 'b')
})
act('fala', 'Surfuje na fali', 6, (s, t) => {
  s.dy = -1.6 + sin(t, .5) * .7; s.dx = sin(t, .25) * 1.2; s.eyes = 'wide'; s.tent = UP
  s.r(-1 + s.dx, 6.6 + s.dy, 13, .9, 'Y'); s.r(4 + s.dx, 6.6 + s.dy, 3, .9, 'R')
  for (let x = -2; x < 17; x++) { const y = 6.4 + s.dy * .6 + Math.sin(x * .5 - t * 5) * .5; s.r(x, y + .6, 1.05, 4, 'B'); s.r(x, y + .4, 1.05, .5, 'W') }
})
act('perla', 'Znajduje perłę', 6, (s, t) => {
  const o = go(t, 1.2, 2.2); s.eyes = t < 1.5 ? 'right' : t < 4.4 ? 'star' : 'happy'; s.tent = HOLD_LOW
  s.art(12, 4.2 - o * 2.4, ['.PPP.', 'PPPPP']); s.art(12, 6, ['PPPPP', '.PPP.']); if (o > .6) { s.r(13.7, 4.6, 1.6, 1.5, 'W'); s.r(14.6, 5.3, .5, .5, 'S'); if (flip(t, 3)) s.art(15.5, 2.8, ['.W.', 'WWW', '.W.'], .4) }
})
act('meduza', 'Tańczy z meduzą', 7, (s, t) => {
  const y = .6 + sin(t, .5) * 1.4; s.dy = -sin(t, .5) * .5; s.eyes = 'happy'; s.tent = flip(t, 1) ? CURL : HOLD
  s.art(12.6, y, ['.VVV.', 'VPVPV', 'VVVVV'], .85); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) s.r(12.9 + i + sin(t + j * .16 + i * .2, .9) * .3, y + 2.6 + j * .7, .4, .7, 'P')
})
act('kotwica', 'Rzuca kotwicę', 6, (s, t) => {
  const y = t < 1 ? -4 : Math.min(2.6, -4 + (t - 1) * 9), land = t > 1.75 && t < 2.2
  s.dy = land ? -.5 : 0; s.eyes = land ? 'wide' : t < 1.7 ? 'up' : 'happy'
  s.r(14.3, -4, .4, Math.max(0, y + 4), 'G'); s.art(12, y, ['..D..', '.DDD.', '..D..', 'D.D.D', '.DDD.'], 1); if (land) s.r(11.5, 7.4, 6, .5, 'S')
})
act('skarb', 'Otwiera skarb', 6, (s, t) => {
  const o = go(t, 1, 1.6); s.eyes = o > .5 ? 'star' : 'right'; s.tent = HOLD_LOW
  s.r(12, 5, 5, 2.8, 'o'); s.r(12, 5.8, 5, .4, 'Y'); s.r(14.1, 5.4, .9, 1.2, 'Y'); s.r(12, 3.8 - o * 1.4, 5, 1.2, '#a56a34')
  if (o > .5) { s.r(12.4, 4.3, 4.2, .8, 'Y'); for (let i = 0; i < 6; i++) { const k = (t * .8 + i / 6) % 1; s.r(14.2 + (i - 2.5) * k, 4 - Math.sin(k * Math.PI) * 5, .8, .8, i % 2 ? 'Y' : 'O') } }
})
act('atrament', 'Znika w atramencie', 6, (s, t) => {
  const out = go(t, 1, 1.7) - go(t, 3.8, 4.6); s.alpha = 1 - out; s.eyes = t < 1.2 ? 'wide' : t > 4.4 ? 'happy' : 'closed'; s.dx = t > .5 && t < 1 ? sin(t, 9) * .15 : 0
  const puff = clamp((t - .7) / 3.6); if (puff > 0 && puff < 1) for (let i = 0; i < 16; i++) { const a = i * 2.4, r = (1 + puff * 6) * (.35 + seed(i) * .65), q = 2.2 * (1 - puff * .5); s.r(5 + Math.cos(a) * r, 3 + Math.sin(a) * r * .6, q, q, `rgba(45,32,80,${.95 * (1 - puff)})`) }
})

group = 'Pogoda'
act('deszcz', 'Stoi pod parasolem', 7, (s, t) => {
  s.hat = true; s.tent = HIGH; s.eyes = flip(t, .5) ? 'up' : 'open'; s.r(5.8, -3, .4, 3.4, 'o'); s.art(0, -3.9, ['...RRWWRR...', '.RRRWWWWRRR.', 'RRRRWWWWRRRR'], 1); s.legs = 1
  for (let i = 0; i < 12; i++) { const k = (t * 1.4 + seed(i)) % 1, x = -2 + i * 1.6, y = -4 + k * 12; if (x < -.6 || x > 11.8 || y < -3.4) s.r(x, y, .3, 1, 'B') }
})
act('snieg', 'Lepi bałwana', 7, (s, t) => {
  s.eyes = 'right'; s.tent = t < 4 ? (flip(t, 3) ? HOLD_LOW : HOLD) : UP; const k = t / 1.2
  if (k > 0) s.r(12.4, 4.8, 4, 3, 'S'); if (k > 1) s.r(13, 2.6, 2.8, 2.4, 'S'); if (k > 2) { s.r(13.4, .8, 2, 2, 'S'); s.r(13.7, 1.3, .4, .4, 'K'); s.r(14.7, 1.3, .4, .4, 'K') } if (k > 3) { s.r(14.2, 1.8, 1.8, .4, 'O'); s.r(13.1, .5, 2.6, .4, 'K'); s.r(13.6, -.8, 1.6, 1.4, 'K') }
  for (let i = 0; i < 12; i++) { const q = (t * .25 + seed(i)) % 1; s.r(-2 + seed(i + 3) * 18 + sin(t + i, .3) * .5, -4 + q * 12, .5, .5, 'C') }
})
act('burza', 'Boi się burzy', 6, (s, t) => {
  const f = (t > 1 && t < 1.25) || (t > 3 && t < 3.3); s.hat = true; s.eyes = f ? 'wide' : 'closed'; s.dx = sin(t, 10) * .12; s.dy = f ? -.4 : .2
  s.art(1, -4, ['..DDDDD...', 'DDDGGDDDDD', '.DDDDDDDD.'], 1); if (f) s.art(12, -1.5, ['..YY', '.YY.', 'YYYY', '..Y.', '.Y..'], 1)
  for (let i = 0; i < 7; i++) { const k = (t * 1.6 + seed(i)) % 1; s.r(1 + i * 1.5, -1 + k * 8, .25, .9, 'rgba(110,170,240,.7)') }
})
act('slonce', 'Opala się', 7, (s, t) => {
  s.eyes = 'happy'; s.dy = .2 + sin(t, .25) * .12; const y = 1.9 + s.dy; s.r(2.3, y, 3.2, 2.3, 'K'); s.r(6.5, y, 3.2, 2.3, 'K'); s.r(5.5, y, 1, .5, 'K'); s.r(2.8, y + .4, 1, .4, 'W'); s.r(7, y + .4, 1, .4, 'W')
  s.r(12.8, -3, 3, 3, 'Y'); for (let i = 0; i < 8; i++) { const a = t * .5 + i * TAU / 8; s.r(14.3 + Math.cos(a) * 2.6 - .3, -1.5 + Math.sin(a) * 2.6 - .3, .7, .7, 'O') }
  s.tent = HOLD; s.art(12, 2.8, ['..R.', 'OOOO', 'OOOO', '.OO.', '.GG.'], .8)
})
act('tecza', 'Tęcza nad głową', 6, (s, t) => {
  s.hat = true; s.eyes = 'star'; s.dy = .4; const k = go(t, 0, 2)
  'ROYNBV'.split('').forEach((c, j) => { const r = 9 - j * .75; for (let i = 0; i <= 40 * k; i++) { const a = Math.PI - i / 40 * Math.PI; s.b(5.6 + Math.cos(a) * r - .4, 5 - Math.sin(a) * r - .1, .95, .8, c) } })
})
act('wiatr', 'Porwał go wiatr', 6, (s, t) => {
  s.dx = -sin(t, .4) * .8 + sin(t, 6) * .08; s.eyes = 'closed'; s.legs = flip(t, 6) + 1; s.tent = flip(t, 5) ? [[10, 5], [11, 4], [12, 4], [13, 4]] : [[10, 5], [11, 4], [12, 3], [13, 4]]
  for (let i = 0; i < 5; i++) { const k = (t * .9 + i / 5) % 1; s.r(-2 + k * 17, -3 + i * 2.2, 2.6, .3, `rgba(160,190,225,${.8 * Math.sin(k * Math.PI)})`) }
  for (let i = 0; i < 5; i++) { const k = (t * .6 + seed(i)) % 1; s.r(-2 + k * 18, -2 + seed(i + 4) * 8 + sin(t + i, 1) * .8, .9, .7, i % 2 ? 'O' : 'N') }
})
act('noc', 'Patrzy w gwiazdy', 7, (s, t) => {
  s.eyes = 'up'; s.hat = true; s.art(12.4, -4, ['.YY.', 'YY..', 'YY..', '.YY.'], .9)
  for (let i = 0; i < 11; i++) { const a = .5 + .5 * sin(t + seed(i) * 5, .5), q = i % 3 ? .4 : .6; s.b(-1.5 + seed(i + 2) * 13, -4 + seed(i + 7) * 4, q, q, `rgba(255,220,110,${a})`) }
  const k = (t - 3) / 1; if (k > 0 && k < 1) for (let i = 0; i < 5; i++) s.r(k * 11 - i * .6, -3.6 + k * 2 - i * .12, .5, .4, `rgba(255,240,180,${1 - i / 5})`)
})
act('latawiec', 'Puszcza latawiec', 7, (s, t) => {
  const x = 13.4 + sin(t, .3) * 1.2, y = -3 + sin(t, .45) * .8; s.eyes = 'up'; s.tent = UP; s.dx = sin(t, .3) * .3
  for (let i = 0; i < 10; i++) { const k = i / 10; s.r(11.6 + (x + 1.2 - 11.6) * k, 2 + (y + 3 - 2) * k + Math.sin(k * Math.PI) * .8, .3, .3, 'G') }
  s.art(x, y, ['..R..', '.RYR.', 'RYYYR', '.RYR.', '..R..'], .65); for (let i = 0; i < 3; i++) s.r(x + 1.4 + sin(t + i * .2, 1) * .4, y + 3.3 + i * .8, .7, .4, 'BPN'[i])
})

group = 'Zabawa'
act('zonglerka', 'Żongluje', 6, (s, t) => {
  s.eyes = 'up'; s.hat = true; s.tent = flip(t, 3) ? UP : CURL; s.dy = sin(t, 3) * .08
  for (let i = 0; i < 4; i++) { const k = (t * .75 + i / 4) % 1; s.r(12 - k * 12.6, 2 - Math.sin(k * Math.PI) * 5.6, 1.3, 1.3, 'RYBN'[i]) }
})
act('balon', 'Leci z balonem', 7, (s, t) => {
  const f = go(t, .8, 2.4) - go(t, 5, 6.4); s.dy = -f * 1.3 + sin(t, .5) * .15; s.eyes = f > .3 ? 'happy' : 'right'; s.tent = UP; s.legs = f > .3 ? flip(t, 3) + 1 : 0
  s.r(12.3, -.2 + s.dy, .3, 2.6, 'G'); s.art(10.8, -3.6 + s.dy * .5, ['.RRR.', 'RWRRR', 'RRRRR', '.RRR.', '..R..'], .75)
})
act('gitara', 'Gra na gitarze', 7, (s, t) => {
  s.eyes = flip(t, .6) ? 'happy' : 'closed'; s.dx = sin(t, 1) * .3; s.tent = flip(t, 4) ? HOLD_LOW : [[10, 5], [11, 6]]
  s.art(3 + s.dx, 4.4, ['.OOO.OO', 'OOKOOOO', 'OOOO.OO', '.OO....'], .95); s.r(9 + s.dx, 5, 5, .7, 'o'); s.r(13.6 + s.dx, 4.6, 1.2, 1.4, 'K')
  for (let i = 0; i < 3; i++) { const k = (t * .5 + i / 3) % 1; s.art(12 + i * 1.3 + sin(t + i, .6) * .4, 3 - k * 6, ['.VV', '.V.', 'VV.'], .5) }
})
act('taniec', 'Tańczy na dyskotece', 7, (s, t) => {
  s.hat = true; s.dx = (flip(t, 2) ? 1 : -1) * .7; s.dy = hop(t, .5, .7); s.legs = flip(t, 4) + 1; s.eyes = 'happy'; s.tent = flip(t, 2) ? HIGH : CURL
  s.r(5.7, -4, .3, .8, 'G'); s.art(4.6, -3.4, flip(t, 4) ? ['LGL', 'GLG', 'LGL'] : ['GLG', 'LGL', 'GLG'], .9)
  for (let i = 0; i < 6; i++) s.b(-2 + i * 3.1, 7.1, 3, .8, 'RYNBVP'[(i + Math.floor(t * 4)) % 6])
})
act('sluchawki', 'Słucha muzyki', 7, (s, t) => {
  s.hat = true; s.eyes = 'closed'; s.dy = Math.abs(sin(t, 1)) * .3; const y = s.dy
  s.r(2, -1 + y, 8, .8, 'K'); s.r(.9, -.4 + y, 1.2, 1.6, 'K'); s.r(9.9, -.4 + y, 1.2, 1.6, 'K'); s.r(.2, 1.1 + y, 1.9, 3, 'P'); s.r(9.9, 1.1 + y, 1.9, 3, 'P')
  for (let i = 0; i < 5; i++) { const h = 1 + Math.abs(Math.sin(t * 6 + i * 1.7)) * 4; s.r(12.6 + i * .85, 7.6 - h, .6, h, 'VPBNY'[i]) }
})
act('gra', 'Gra na padzie', 7, (s, t) => {
  s.eyes = flip(t, 3) ? 'right' : 'wide'; s.dx = sin(t, 3) * .12; s.tent = flip(t, 6) ? HOLD_LOW : HOLD
  s.r(2.6, 5, 6.6, 2.2, 'D'); s.r(3.3, 5.8, 1.6, .5, 'W'); s.r(3.85, 5.3, .5, 1.6, 'W'); s.r(7, 5.4 + flip(t, 5) * .1, .7, .7, 'R'); s.r(8, 6 - flip(t, 6) * .1, .7, .7, 'N')
  s.r(12.4, -2, 4.6, 4.4, 'K'); const x = 12.8 + (t * 1.6) % 3.4, j = (t * 1.6) % 1.7 > .9 ? 1 : 0; s.r(12.4, 1.9, 4.6, .5, 'N'); s.r(x, 1.1 - j, .8, .8, 'V'); s.r(14.6, 1.2, .6, .7, 'R'); s.r(12.8 + 1.5, -1.6, .5, .5, 'Y')
})
act('pilka', 'Kopie piłkę', 6, (s, t) => {
  const k = (t % 1.5) / 1.5, kick = k < .15; s.eyes = 'up'; s.legs = kick ? 2 : 0; s.dy = kick ? -.2 : 0; s.tent = kick ? [[10, 5], [11, 6], [12, 6]] : REST
  const x = 13 + sin(t, .33) * 1.2, y = 5.6 - Math.sin(k * Math.PI) * 8.6; s.art(x, y, flip(t, 3) ? ['.WW.', 'WKWW', 'WWKW', '.WW.'] : ['.WW.', 'WWKW', 'WKWW', '.WW.'], .6); s.b(x, 7.5, 2.4, .3, 'rgba(100,100,120,.35)')
})
act('jojo', 'Kręci jojem', 6, (s, t) => {
  const k = Math.abs(sin(t, .45)), y = 2.2 + k * 4; s.tent = CURL; s.eyes = k > .5 ? 'right' : 'happy'
  s.r(12.4, 2.6, .25, y - 2.2, 'L'); s.art(11.6, y, flip(t, 6) ? ['.RR.', 'RYRR', 'RRYR', '.RR.'] : ['.RR.', 'RRYR', 'RYRR', '.RR.'], .5)
})
act('skakanka', 'Skacze na skakance', 6, (s, t) => {
  const a = t * TAU * 1.4, up = Math.cos(a) < -.2; s.dy = up ? -1.1 * -Math.cos(a) : 0; s.eyes = up ? 'happy' : 'open'; s.tent = HOLD; s.legs = up ? 1 : 0
  const h = -Math.cos(a) * 5.4; for (let i = 0; i <= 26; i++) { const k = i / 26, y = 3.4 + Math.sin(k * Math.PI) * h; (Math.sin(a) > 0 ? s.front : s.back).push([-1 + k * 14, Math.max(-3.9, Math.min(7.6, y)), .6, .35, INK.P]) }
})
act('hantle', 'Podnosi ciężary', 6, (s, t) => {
  const u = go(t % 2, .3, .9) - go(t % 2, 1.5, 1.9), y = 3.6 - u * 6; s.tent = u > .5 ? HIGH : HOLD; s.dy = u > .5 ? sin(t, 12) * .06 : .2; s.eyes = u > .5 ? 'closed' : 'open'; s.hat = true
  s.r(-.6, y + .8, 13.4, .5, 'G'); for (const x of [-1.6, 12]) { s.r(x, y - .5, 1, 3.2, 'D'); s.r(x + (x < 0 ? 1 : -1), y, .9, 2.2, 'K') } if (u > .8) s.r(-1, 1.5, .5, .9, 'C')
})
act('deskorolka', 'Jeździ na desce', 7, (s, t) => {
  const tr = t > 3 && t < 3.9; s.dx = sin(t, .28) * 2; s.dy = -.9 + (tr ? hop(t - 3, .9, 2.2) : 0); s.eyes = tr ? 'star' : 'right'; s.tent = tr ? UP : CURL
  const y = 7 + s.dy, x = s.dx; s.r(0 + x, y, 12, .6, 'O'); s.r(-.7 + x, y - .4, 1, .6, 'O'); s.r(11.7 + x, y - .4, 1, .6, 'O'); s.r(2 + x, y + .5, 1, .6, 'K'); s.r(9 + x, y + .5, 1, .6, 'K')
  if (!tr) for (let i = 0; i < 3; i++) s.r(-2 + ((t * 5 + i * 1.3) % 2), 2 + i * 1.6, 1.2, .3, 'S')
})
act('magia', 'Wyciąga królika', 7, (s, t) => {
  const u = go(t, 2, 3) - go(t, 5.8, 6.6); s.eyes = u > .4 ? 'star' : 'right'; s.tent = t < 2 ? (flip(t, 3) ? CURL : UP) : HOLD
  if (u) { const y = 4.4 - u * 4.4; s.art(12.9, y, ['W..W', 'P..P', 'WWWW', 'WKWK', 'WWPW', 'WWWW'], .8) } s.r(11.8, 4.2, 5.2, .7, 'K'); s.r(12.5, 4.9, 3.8, 2.9, 'K'); s.r(12.5, 5.2, 3.8, .6, 'R')
  if (t < 2.4) s.art(12 + flip(t, 4), 1, ['Y.V', '.W.', 'P.Y'], .8)
})
act('malarz', 'Maluje obraz', 7, (s, t) => {
  s.hat = true; s.art(3, -2, ['.RRRRR', 'RRRRRR'], 1); s.r(5.6, -2.6, .7, .7, 'R'); s.eyes = 'right'; s.tent = flip(t, 3) ? CURL : HOLD
  s.r(13, 5, .5, 3, 'o'); s.r(16, 5, .5, 3, 'o'); s.r(12.3, -1.6, 4.7, 6.8, 'o'); s.r(12.7, -1.2, 3.9, 6, 'W'); const k = t / 1.3
  if (k > .3) s.r(12.7, 3, 3.9 * clamp(k - .3), 1.8, 'N'); if (k > 1.2) s.r(12.7, -1.2, 3.9 * clamp(k - 1.2), 4.2, 'C'); if (k > 2.2) s.r(15.1, -.8, 1, 1, 'Y'); if (k > 3) { s.r(13.3, 1.8, 1.8, 1.6, 'R'); s.r(13.8, 1, .9, .8, 'r') }
})
act('selfie', 'Robi selfie', 5, (s, t) => {
  const f = t > 2.4 && t < 2.6; s.eyes = f ? 'closed' : t > 1 ? 'happy' : 'right'; s.tent = UP; s.dx = t > 1 ? .3 : 0
  s.r(11.6, -1.4, 2.4, 3.8, 'K'); s.r(11.9, -1, 1.8, 2.8, f ? 'W' : 'C'); s.r(12.4, .1, 1, .9, 'V'); if (f) s.b(-2, -4, 19, 12, 'rgba(255,255,255,.75)')
  if (t > 3) for (let i = 0; i < 3; i++) { const k = clamp((t - 3 - i * .25) / 1.4); if (k > 0 && k < 1) s.art(14 + i, 0 - k * 3.4, ['P.P', 'PPP', '.P.'], .5) }
})

group = 'Kosmos'
act('ufo', 'Porwanie przez UFO', 7, (s, t) => {
  const x = -8 + go(t, 0, 1.6) * 11 + go(t, 5.4, 7) * 18, u = go(t, 2, 3.2) - go(t, 4.2, 5.2); s.dy = -u * 1.6; s.eyes = t > 1.2 ? 'wide' : 'up'; s.legs = u > .1 ? flip(t, 6) + 1 : 0; s.hat = true
  if (t > 1.6 && t < 5.4) for (let i = 0; i < 9; i++) s.b(x + 2.4 - i * .35, -2 + i * 1.1, 1.6 + i * .7, 1.1, 'rgba(150,255,170,.28)')
  s.r(x + 1.6, -4, 3, 1.2, 'C'); s.r(x, -3, 6.2, 1.1, 'G'); for (let i = 0; i < 3; i++) s.r(x + .8 + i * 2, -2.6, .7, .5, (i + Math.floor(t * 5)) % 3 ? 'Y' : 'R')
})
act('kometa', 'Łapie kometę', 6, (s, t) => {
  const k = clamp(t / 2.6), x = -3 + k * 15.6, y = -4 + k * k * 6.4, got = t > 2.6; s.eyes = got ? 'star' : 'up'; s.tent = got ? CURL : UP; s.dy = got && t < 3.6 ? hop(t - 2.6, .5) : 0
  if (!got) for (let i = 1; i < 9; i++) s.r(x - i * .8, y - i * .35, .8, .7, `rgba(255,${200 - i * 14},70,${1 - i / 9})`); s.art(x, y, ['.Y.', 'YWY', '.Y.'], .8 + (got ? sin(t, 1.5) * .12 : 0))
})
act('orbita', 'Planety krążą wokół', 7, (s, t) => {
  s.eyes = 'up'; s.dy = sin(t, .4) * .3
  for (const [r, v, q, c, o] of [[7.4, .3, 1.5, 'O', 0], [8.2, -.2, 1.1, 'B', 2], [6.6, .45, .8, 'N', 4]] as [number, number, number, string, number][]) { const a = t * v * TAU + o, y = 2.4 + Math.sin(a) * 2.4; (Math.sin(a) > 0 ? s.front : s.back).push([6 + Math.cos(a) * r - q / 2, y, q, q, INK[c]]); if (c === 'O') (Math.sin(a) > 0 ? s.front : s.back).push([6 + Math.cos(a) * r - q * .9, y + q * .4, q * 1.8, .3, INK.T]) }
})
act('astronauta', 'Spacer w kosmosie', 7, (s, t) => {
  s.dy = -.4 + sin(t, .25) * .7; s.dx = sin(t, .18) * .7; s.eyes = 'wide'; s.legs = flip(t, 1.2) + 1; s.hat = true; s.tent = flip(t, .8) ? CURL : HOLD; const x = s.dx, y = s.dy
  s.r(.8 + x, -1.6 + y, 10.4, .7, 'L'); s.r(.8 + x, 4.6 + y, 10.4, .8, 'L'); s.r(.2 + x, -.9 + y, .8, 5.6, 'L'); s.r(11 + x, -.9 + y, .8, 5.6, 'L'); s.r(1 + x, -.9 + y, 10, 5.5, 'rgba(140,215,255,.22)'); s.r(2 + x, -.4 + y, 1.8, .5, 'W')
  for (let i = 0; i < 8; i++) s.b(-2 + ((seed(i) * 19 - t * .6 + 38) % 19), -4 + seed(i + 3) * 11, .4, .4, 'Y')
})

group = 'Święta'
act('mikolaj', 'Święty Octo', 7, (s, t) => {
  s.hat = true; s.eyes = 'happy'; s.dy = t > 3 ? hop(t, .7, .4) : 0; s.art(2.2, -4 + s.dy, HAT_RED, 1.25); s.art(2, 4 + s.dy, ['WWWWWWWW', '.WWWWWW.', '...WW...'], 1); s.tent = t < 3 ? HOLD_LOW : UP
  s.r(12.4, 4.4, 4, 3.4, 'N'); s.r(14, 4.4, .8, 3.4, 'R'); s.r(12.4, 5.6, 4, .7, 'R'); s.r(13.2, 3.6, 1, .8, 'R'); s.r(14.7, 3.6, 1, .8, 'R')
})
act('choinka', 'Ubiera choinkę', 7, (s, t) => {
  s.eyes = t > 5 ? 'star' : 'right'; s.tent = flip(t, 1.5) && t < 5 ? UP : CURL
  s.art(12, -1.6, ['..N..', '.NNN.', '.NNN.', 'NNNNN', '.NNN.', 'NNNNN', 'NNNNN', '..o..'], 1.05)
  ;[[14, .6], [13, 2.2], [15.2, 2.6], [12.6, 4], [14.4, 4.4], [16, 4.8]].forEach(([x, y], i) => { if (t > .6 + i * .6) s.r(x, y, .75, .75, t > 5 && flip(t + i * .13, 3) ? 'W' : 'RYBPOR'[i]) }); if (t > 4.6) s.art(13.8, -3.4, ['.Y.', 'YYY', 'Y.Y'], .6)
})
act('fajerwerki', 'Strzela fajerwerkami', 6, (s, t) => {
  s.eyes = 'star'; s.dy = hop(t, .6, .5); s.tent = UP
  ;[[1, -1.6, 'R'], [14, -1, 'Y'], [6, -2.4, 'B'], [15, 3, 'N'], [-.4, 1.6, 'P'], [13, -2.6, 'V']].forEach(([x, y, c], i) => { const k = ((t - i * .45) % 2.7) / 1.1; if (k > 0 && k < 1) for (let j = 0; j < 10; j++) { const a = j * TAU / 10, r = Math.sqrt(k) * 3; s.b(+x + Math.cos(a) * r, +y + Math.sin(a) * r * .85 + k * k, .6 * (1.2 - k), .6 * (1.2 - k), String(c)) } })
})
act('duch', 'Przebiera się za ducha', 7, (s, t) => {
  s.hat = true; s.alpha = .15; s.dy = sin(t, .5) * .4 - .3; const y = s.dy; s.tent = REST
  s.r(2, -.8 + y, 8, 1, 'L'); s.r(1, .2 + y, 10, 6.2, 'L'); for (let i = 0; i < 5; i++) s.r(1 + i * 2, 6.4 + y, 1.2, .9 + (flip(t * 2 + i * .5, 1) ? .4 : 0), 'L')
  s.r(3, 2 + y, 1.7, 2, 'K'); s.r(7, 2 + y, 1.7, 2, 'K'); if (flip(t, .7)) s.r(5.1, 4.4 + y, 1.5, 1.2, 'K'); s.art(12.6, 4.6, ['..n..', '.OOO.', 'OKOKO', 'OOOOO', '.KKK.'], .8)
})
act('tort', 'Świętuje urodziny', 6, (s, t) => {
  const blown = t > 3.4; s.hat = true; s.art(4, -4, ['..Y..', '..P..', '.BPB.', 'PPBPP'], .95); s.eyes = t > 2.8 && t < 3.6 ? 'closed' : blown ? 'happy' : 'right'; s.dx = t > 2.8 && t < 3.6 ? .4 : 0; s.tent = blown ? UP : HOLD_LOW
  s.r(12, 5.2, 5, 2.5, 'T'); s.r(12, 4.6, 5, .9, 'P'); s.r(12.6, 5.3, .7, .7, 'P'); s.r(15, 5.3, .7, .9, 'P')
  for (let i = 0; i < 3; i++) { const x = 12.8 + i * 1.4; s.r(x, 2.9, .5, 1.7, 'BYN'[i]); blown ? s.r(x + .1, 2.2 - ((t - 3.4) % 1), .3, .6, 'G') : s.r(x, 2 + flip(t + i * .1, 6) * .2, .5, .8, 'O') }
  if (blown) for (let i = 0; i < 12; i++) { const k = clamp((t - 3.4) / 2.6); s.r(-2 + seed(i) * 18, -4 + ((seed(i + 2) + k) % 1) * 11, .5, .5, 'RYBNPV'[i % 6]) }
})
act('serca', 'Zakochany', 6, (s, t) => {
  s.eyes = 'heart'; s.dy = -Math.abs(sin(t, .9)) * .4; s.r(2, 4 + s.dy, 1, .6, 'P'); s.r(9, 4 + s.dy, 1, .6, 'P')
  for (let i = 0; i < 6; i++) { const k = (t * .4 + i / 6) % 1; s.art((i % 2 ? 11.6 : -1.6) + sin(t + i, .5) * .6 + seed(i) * 2, 5 - k * 9, ['R.R', 'RRR', '.R.'], .35 + (1 - k) * .35) }
})

group = 'Nastroje'
act('sen', 'Drzemka', 8, (s, t) => {
  s.eyes = 'closed'; s.dy = .3 + sin(t, .25) * .2; s.hat = true; s.art(3, -2.6 + s.dy, ['....BB.', '..BBBBW', '.BBBB..', 'WWWWWW.'], 1)
  for (let i = 0; i < 3; i++) { const k = (t * .3 + i / 3) % 1; s.art(12 + k * 2.4, 2 - k * 5.6, ['VVV', '.V.', 'VVV'], .35 + k * .4) }
})
act('kichniecie', 'Apsik!', 5, (s, t) => {
  const a = t > 2 && t < 2.4; s.eyes = t < .8 ? 'open' : t < 2.4 ? 'closed' : 'wide'; s.dy = t > .8 && t < 2 ? -go(t, .8, 2) * .6 : a ? .5 : 0; s.dx = a ? .8 : 0
  if (t > 2 && t < 3) for (let i = 0; i < 9; i++) { const k = t - 2; s.r(10.5 + k * (3 + seed(i) * 4), 4 + (seed(i + 3) - .5) * 6 * k, .5, .5, `rgba(130,205,255,${1 - k})`) }
  if (t > 3) { s.tent = [[10, 5], [11, 4], [10, 4]]; s.art(6.5, 3.6, ['WLWW', 'WWLW', '.WW.'], .9) } else s.r(5.5, 3.7, 1, .8, t > .8 ? 'P' : 'transparent')
})
act('pizza', 'Je pizzę', 6, (s, t) => {
  const n = Math.min(3, Math.floor(t / 1.4)), m = t % 1.4, near = m > .6 && m < 1.1; s.eyes = t > 4.4 ? 'happy' : near ? 'closed' : 'right'; s.tent = near ? [[10, 5], [11, 4], [11, 3]] : HOLD
  if (n < 3) s.art(near ? 9.8 : 12, 1.6, ['OOOOO', 'YRYYY', '.YYRY', '..YY.', '..Y..'].map(r => '.'.repeat(n) + r.slice(n)), .95); if (near) for (let i = 0; i < 3; i++) s.r(9 + i, 5.4 + (m - .6) * 4, .4, .4, 'Y'); if (t > 4.4) s.art(12.5, 0, ['P.P', 'PPP', '.P.'], .7)
})
act('chowany', 'Bawi się w chowanego', 7, (s, t) => {
  const d = go(t, .4, 1.2) - go(t, 2, 2.6) * .5 + go(t, 3.4, 3.8) * .5 - go(t, 4.8, 5.1); s.dy = d * 7; s.eyes = t > 2 && t < 2.8 ? 'left' : t < 3.4 ? 'right' : t > 4.8 ? 'happy' : 'open'
  s.art(-2, 4, ['.....nn....nn......', '..nnNNNnnnNNNNnnn..', '.nNNNNNNNNNNNNNNNn.', 'nNNRNNNNNNNYNNNNNNn'], 1); if (t > 5 && t < 6.2) s.art(12.4, -2, ['Y', 'Y', 'Y', '.', 'Y'], .8)
})

// Grają tylko wtedy, gdy agent naprawdę wykonuje taką komendę (patrz octo-cmds.tsx) albo w galerii.
group = 'Komendy'
const CLOUD = ['..WWW...', '.WWWWWW.', 'WWWWWWWL', '.LLLLLL.']
const DISK = (s: Stage, x: number, y: number, c: string) => { s.r(x, y, 1.5, 1.5, c); s.r(x + .4, y + .4, .7, .7, 'W') }
act('commit', 'Pieczętuje commit', 5, (s, t) => {
  const m = t % 1.8, hit = m > .9 && m < 1.15, y = -1.6 + go(m, .5, .9) * 3.9 - go(m, 1.2, 1.7) * 3.9
  s.eyes = 'right'; s.tent = y > .8 ? HOLD : UP; s.dy = hit ? .3 : 0
  s.r(11.8, 5.2, 5, 2.6, 'W'); s.r(11.8, 7.4, 5, .4, 'G'); s.r(12.3, 5.7, 2, .35, 'G')
  if (t > .9) { s.r(14, 5.8, 2.1, 1.3, 'N'); s.r(14.5, 6.2, 1.1, .5, 'W') }
  s.r(14.4, y, 1.2, 1.6, 'o'); s.r(13.9, y + 1.5, 2.2, 1, 'r'); if (hit) { s.r(12.6, 4.4, .6, .4, 'Y'); s.r(16.4, 4.4, .6, .4, 'Y') }
})
act('push', 'Wypycha na serwer', 6, (s, t) => {
  s.eyes = flip(t, .5) ? 'up' : 'right'; s.tent = flip(t, 2) ? HIGH : UP; s.dy = -Math.abs(sin(t, 1)) * .3
  s.art(11.6, -4 + sin(t, .4) * .15, CLOUD, .7)
  for (let i = 0; i < 3; i++) { const k = (t * .55 + i / 3) % 1; s.b(13.2, 6.4 - k * 6.6, 1.8, 1.4, i % 2 ? 'N' : 'V'); s.b(13.9, 6.4 - k * 6.6, .4, 1.4, 'W') }
  s.r(16, 2.4 - (t * 1.6 % 1), .5, 3, 'N'); s.art(15.25, 1.6 - (t * 1.6 % 1), ['..N..', '.NNN.', 'NNNNN'], .4)
})
act('pull', 'Ściąga zmiany', 6, (s, t) => {
  s.eyes = flip(t, .5) ? 'right' : 'up'; s.tent = HOLD_LOW
  s.art(11.6, -4 + sin(t, .4) * .15, CLOUD, .7)
  for (let i = 0; i < 3; i++) { const k = (t * .55 + i / 3) % 1; s.b(13.2, -1.6 + k * k * 7, 1.8, 1.4, i % 2 ? 'B' : 'O'); s.b(13.9, -1.6 + k * k * 7, .4, 1.4, 'W') }
  s.r(12, 6.2, 4.4, .4, 'o'); s.r(12, 6.2, .4, 1.6, 'o'); s.r(16, 6.2, .4, 1.6, 'o'); s.r(12, 7.4, 4.4, .4, 'o')
})
act('nowagalaz', 'Zakłada gałąź', 6, (s, t) => {
  const g = go(t, .3, 2.4), b = go(t, 2, 3.4), l = go(t, 3.4, 4.2); s.eyes = l > .5 ? 'happy' : 'right'; s.tent = t < 2 ? HOLD_LOW : CURL
  s.r(12.6, 6.4, 3.2, 1.4, 'O'); s.r(12.2, 5.9, 4, .7, 'r'); s.r(13.9, 5.9 - g * 7.4, .6, g * 7.4, 'o'); if (b > 0) { s.r(14.5, 1.8, b * 1.7, .5, 'o'); s.r(14.5 + b * 1.7 - .5, 1.8 - b * 1.6, .5, b * 1.6 + .5, 'o') }
  if (g > .9) DISK(s, 13.45, -2.6, 'V'); if (b > .95) DISK(s, 15.2, -1, 'N'); if (l > 0) { s.r(12.7, 3.2, 1.3 * l, .7, 'N'); s.r(14.5, 4, 1.3 * l, .7, 'N') }
})
act('rebase', 'Przekłada commity', 6, (s, t) => {
  s.eyes = 'right'; s.tent = flip(t, 1) ? CURL : HOLD; s.r(12.6, -3, .4, 10, 'V'); s.r(15.8, -3, .4, 10, 'D')
  for (let i = 0; i < 3; i++) { const k = go(t, .5 + i * 1.3, 1.5 + i * 1.3); DISK(s, 15.25 - k * 3.2, 4.4 - i * 2.6 - Math.sin(k * Math.PI) * 1, 'BNO'[i]) }
  DISK(s, 12.05, 6.2, 'V'); if (t > 4.6) s.art(14.2, -3.6, ['....N', '...N.', 'N.N..', '.N...'], .55)
})
act('konflikt', 'Konflikt w kodzie', 6, (s, t) => {
  const m = t % 2, k = go(m, 0, .7) - go(m, .8, 1.6) * .8, hit = m > .6 && m < .95; s.eyes = 'wide'; s.dx = hit ? -.4 : 0; s.tent = hit ? CURL : HOLD_LOW
  s.r(11.3 + k * 1.1, 2.6, 1.9, 3, 'N'); s.r(15.6 - k * 1.1, 2.6, 1.9, 3, 'B'); s.r(11.7 + k * 1.1, 3.4, 1.1, .4, 'W'); s.r(16 - k * 1.1, 3.4, 1.1, .4, 'W')
  if (hit) for (const [x, y] of [[13.9, .8], [12.6, 1.4], [15.4, 1.4], [13.9, 6.4]]) s.r(x, y, .7, .7, 'Y')
  if (flip(t, 2)) { s.r(14, -3.4, .9, 2.4, 'R'); s.r(14, -.6, .9, .9, 'R') }
})
act('stash', 'Chowa do szuflady', 6, (s, t) => {
  const o = (go(t, .4, 1.1) - go(t, 3.6, 4.2)) * 1.6, d = go(t, 1.4, 2.8); s.eyes = t > 4.2 ? 'happy' : 'right'; s.tent = t < 2.6 ? UP : HOLD_LOW
  if (d < 1) { s.b(13.2, -2 + d * 6, 2, 2.4, 'W'); s.b(13.6, -1.4 + d * 6, 1.2, .3, 'G'); s.b(13.6, -.7 + d * 6, 1.2, .3, 'G') }
  s.r(12, 3, 5, 4.8, 'o'); s.r(12.3, 5.6, 4.4, 1.8, 'T'); s.r(14.1, 6.3, .8, .4, 'D'); s.r(12.3 - o * .15, 3.4 + o * .4, 4.4 + o * .3, 1.8, 'T'); s.r(14.1, 4.1 + o * .4, .8, .4, 'D')
  if (o > .3) s.r(12.5, 3.3, 4, o * .3, 'K')
})
act('klon', 'Klonuje repozytorium', 6, (s, t) => {
  const k = go(t, 1, 3), y = 3.4 + (t > 3.4 ? hop(t, .6, .5) : 0); s.eyes = t > 3.2 ? 'happy' : 'right'; s.tent = t < 3 ? HOLD : UP
  if (k > 0) { s.art(12.2, y, ['.VVVV.', 'VVVVVV', 'VKVVKV', 'VVVVVV', 'V.VV.V'].slice(0, Math.ceil(k * 5)), .8); if (k < 1) s.r(11.8, y + k * 4, 5.2, .35, 'C') }
  if (t > .4 && t < 3.2) for (let i = 0; i < 4; i++) s.b(11.4 + ((t * 5 + i * 1.4) % 5), 1 + i * .7, .7, .35, 'C')
})
act('cofa', 'Cofa zmiany', 6, (s, t) => {
  s.eyes = 'left'; s.tent = flip(t, 2) ? CURL : HOLD; s.dx = -Math.abs(sin(t, .5)) * .4; s.art(11.8, -1.6, ['.WWWW.', 'WWWWWW', 'WWWWWW', 'WWWWWW', 'WWWWWW', '.WWWW.'], .9)
  const a = -t * 3.2; for (let i = 0; i < 5; i++) { const r = i * .42; s.r(14.25 + Math.cos(a) * r, .85 + Math.sin(a) * r, .5, .5, 'R'); if (i < 4) s.r(14.25 + Math.cos(a / 6) * r * .8, .85 + Math.sin(a / 6) * r * .8, .5, .5, 'K') }
  const x = 12.4 - (t * 1.4 % 1) * .8; for (const o of [0, 2]) s.art(x + o, 5, ['..B', '.BB', 'BBB', '.BB', '..B'], .5)
})
act('diff', 'Porównuje zmiany', 6, (s, t) => {
  const n = Math.floor(t * 1.6) % 6; s.eyes = 'right'; s.tent = CURL; s.r(12, -2.4, 5, 9.4, 'K'); s.r(12, -2.4, 5, .8, 'D')
  for (let i = 0; i < 6; i++) { const y = -1.1 + i * 1.3, plus = 'NRNNRN'[i]; if (i === n) s.r(12.1, y - .3, 4.8, 1.1, 'rgba(255,255,255,.18)'); s.r(12.4, y + .15, .8, .25, plus); if (plus === 'N') s.r(12.68, y - .12, .25, .8, 'N'); s.r(13.6, y + .1, 1.4 + seed(i) * 1.6, .4, plus) }
})
act('paczki', 'Rozpakowuje paczki', 6, (s, t) => {
  const o = go(t, .8, 1.4); s.eyes = o > .5 ? 'star' : 'right'; s.tent = o > .5 ? UP : HOLD_LOW
  if (o > .5) for (let i = 0; i < 5; i++) { const k = (t * .6 + i / 5) % 1; s.b(13.6 + (seed(i) - .5) * 5 * k, 3.6 - Math.sin(k * Math.PI * .8) * 6, 1.1, 1.1, 'RYBNP'[i]) }
  s.r(12.2, 4.4, 4.6, 3.4, 'T'); s.r(14.1, 4.4, .8, 3.4, 'O'); s.r(12.2 - o * 1, 3.8 + o * .4, 2.2 - o * .6, .7, 'o'); s.r(14.6 + o * 1.2, 3.8 + o * .4, 2.2 - o * .8, .7, 'o')
})
act('kosz', 'Wyrzuca do kosza', 6, (s, t) => {
  const m = t % 2, k = go(m, .3, 1.2), y = 1 + k * 3 - Math.sin(k * Math.PI) * 4; s.eyes = k > .3 && k < .9 ? 'up' : 'right'; s.tent = k < .3 ? UP : HOLD
  if (m > .1 && k < 1) s.b(11.2 + k * 2.8, y, 1.5, 1.4, 'W'); const lid = k > .1 && k < .97 ? 1 : 0
  s.r(12.6, 4, 4, 3.8, 'G'); for (let i = 0; i < 3; i++) s.r(13.2 + i * 1.1, 4.7, .4, 2.5, 'D'); s.r(12.3 + lid * 3.6, 3.3 - lid * 1.2, lid ? .7 : 4.6, lid ? 3 : .7, 'D')
})
act('foldery', 'Układa foldery', 6, (s, t) => {
  s.eyes = 'right'; s.tent = flip(t, 1.2) ? HOLD : CURL
  for (let i = 0; i < 4; i++) { const k = go(t, i * 1.1, i * 1.1 + .8), y = 6 - i * 1.9; if (k > 0) { const f = y - (1 - k) * (y + 6); s.r(12.4, f, 1.8, .5, 'YBNO'[i]); s.r(12.4, f + .4, 4.2, 1.3, 'YBNO'[i]); s.r(12.4, f + .6, 4.2, .25, 'rgba(255,255,255,.5)') } }
})
act('kontener', 'Ładuje kontenery', 7, (s, t) => {
  const k = go(t, .6, 2.6), w = sin(t, .4) * .2; s.eyes = k < .5 ? 'up' : 'right'; s.tent = CURL
  s.b(-2, 6.8 + w, 19, 1.4, 'b'); s.r(11.4, 5.6 + w, 5.6, 1.4, 'B'); s.r(16.1, 4 + w, .9, 1.6, 'W')
  for (let i = 0; i < 3; i++) s.r(11.7 + i * 1.45, 4.3 + w, 1.25, 1.25, 'RYN'[i]); const y = -3 + k * 6
  s.r(13.6, -4, .2, Math.max(0, y + 4), 'G'); s.r(13.1, k < 1 ? y : 3 + w, 1.25, 1.25, 'O'); if (t > 3.2) s.r(11.7, 3 + w - (1 - go(t, 3.2, 4)) * 7, 1.25, 1.25, 'P')
})
act('pobiera', 'Pobiera z sieci', 6, (s, t) => {
  const k = go(t, .3, 4.8), x = flip(t, 2); s.eyes = k >= 1 ? 'happy' : 'right'; s.tent = HOLD_LOW
  s.art(12, -2.8, ['.BBBB.', 'BNNBBB', 'BNNNBB', 'BBNBNB', 'BBBBNN', '.BBBB.'], .8); s.r(12 + (t * 1.6 % 4.6), -.5, .3, .5, 'W')
  s.r(14.1, 2.4 + x * .3, .6, 1.6, 'N'); s.art(13.4, 3.8 + x * .3, ['NNNNN', '.NNN.', '..N..'], .4); s.r(12, 6, 5, 1.2, 'K'); s.r(12.2, 6.2, 4.6 * k, .8, 'N')
})
act('zdalnie', 'Łączy się zdalnie', 6, (s, t) => {
  s.eyes = 'right'; s.tent = HOLD_LOW; s.r(13.4, -2, 3.4, 9.8, 'K'); for (let i = 0; i < 3; i++) { s.r(13.8, -1.4 + i * 2.6, 2.6, 1.9, 'D'); s.r(14.1, -.7 + i * 2.6, .5, .5, flip(t + i * .3, 2) ? 'N' : 'n'); s.r(15, -.7 + i * 2.6, 1.1, .3, 'G') }
  s.r(12, 5.3, 1.6, .35, 'Y'); const k = t * 1.6 % 1; s.r(12 + k * 1.3, 5.1, .5, .7, 'W'); s.art(11.4, -3.6, ['.YY.', 'Y..Y', 'YYYY', 'YKKY', 'YYYY'], .45)
})
act('baza', 'Grzebie w bazie', 6, (s, t) => {
  const n = Math.floor(t * 1.5) % 3; s.eyes = 'right'; s.tent = [HOLD_LOW, HOLD, CURL][n]
  for (let i = 0; i < 3; i++) { const y = 5.4 - i * 2.3, on = i === n; s.r(12.4 + (on ? .35 : 0), y, 4.2, 1.9, on ? 'B' : 'b'); s.r(12.8 + (on ? .35 : 0), y - .35, 3.4, .5, 'C'); s.r(15.6 + (on ? .35 : 0), y + .8, .5, .5, on ? 'Y' : 'W') }
})
act('serwer', 'Stawia serwer', 6, (s, t) => {
  const up = t > 2; s.eyes = up ? 'happy' : 'right'; s.tent = up ? CURL : HOLD_LOW; s.r(12.4, 1.6, 4.2, 6.2, 'K')
  for (let i = 0; i < 3; i++) { s.r(12.8, 2.1 + i * 1.9, 3.4, 1.4, 'D'); s.r(13.1, 2.6 + i * 1.9, .5, .5, t > .5 + i * .5 ? 'N' : 'R'); s.r(14.2, 2.7 + i * 1.9, 1.6 * (up ? seed(Math.floor(t * 6) + i) * .7 + .3 : .2), .3, 'C') }
  if (up) for (let i = 0; i < 3; i++) { const k = (t * .8 + i / 3) % 1, w = 1 + k * 3.6; s.r(14.5 - w / 2, 1 - k * 4, w, .35, `rgba(76,195,138,${Math.sin(k * Math.PI)})`) }
})
act('archiwum', 'Pakuje archiwum', 6, (s, t) => {
  const p = Math.abs(sin(t, .4)), h = 5.4 - p * 2.2, y = 7.6 - h; s.eyes = 'right'; s.tent = p > .5 ? HOLD : UP; s.dy = p * .3
  s.r(12.4, y, 4.2, h, 'O'); for (let i = 0; i < 6; i++) s.r(14.1 + (i % 2) * .45, y + i * h / 6, .45, h / 12, 'K'); s.r(14, y + p * (h - 1.2), 1.1, 1.1, 'Y')
  s.r(12, y - 1, 5, .7, 'D'); s.r(12, 7.5, 5, .5, 'D')
})
act('miotla', 'Zamiata kod', 6, (s, t) => {
  const x = sin(t, .8) * 1.4; s.eyes = x > 0 ? 'right' : 'open'; s.tent = HOLD; s.dx = x * .15
  for (let i = 0; i < 5; i++) s.r(12.1 + x * .4 + i * .32, 4 - i * 1.4, .5, 1.5, 'o'); s.r(11.6 + x, 5.2, 2.6, .7, 'R'); s.r(11.4 + x, 5.9, 3, 1.8, 'Y'); for (let i = 0; i < 3; i++) s.r(11.9 + x + i * .9, 6.4, .25, 1.3, 'O')
  for (let i = 0; i < 5; i++) { const k = (t * .8 + seed(i)) % 1; s.r(14.4 + k * 2.4, 7.2 - Math.sin(k * Math.PI) * (1 + seed(i + 4) * 2), .4, .4, `rgba(188,212,245,${1 - k})`) }
})
act('czeka', 'Czeka z klepsydrą', 6, (s, t) => {
  const k = t / 6; s.eyes = flip(t, .5) ? 'right' : 'up'; s.legs = flip(t, 2) + 1; s.tent = REST; s.r(12.4, .6, 4.2, .7, 'o'); s.r(12.4, 7, 4.2, .7, 'o')
  s.art(12.8, 1.3, ['CCCCC', '.CCC.', '..C..', '..C..', '.CCC.', 'CCCCC'], .68); s.b(12.8, 1.3, 3.4, 4.1, 'rgba(143,216,255,.2)'); s.r(13.1 + k * .7, 1.5 + k * .9, 2.8 - k * 1.4, Math.max(0, 1 - k), 'Y')
  s.r(14.3, 2.6, .4, 2.6, 'Y'); s.r(13.2, 5.4 - k * 1, 2.6, k, 'Y'); s.r(12.8, 5.4, 3.4, 1.6, 'rgba(143,216,255,.5)')
})
act('oblane', 'Testy nie przeszły', 6, (s, t) => {
  s.eyes = flip(t, .5) ? 'right' : 'open'; s.dy = .3; s.tent = REST; s.r(12, -1.8, 5, 9.4, 'W'); s.r(13.4, -2.4, 2.2, 1, 'G')
  for (let i = 0; i < 4; i++) { const y = -.2 + i * 1.9; s.r(14.4, y + .4, 2 - seed(i) * .6, .4, 'G'); if (t > .4 + i * .6) s.art(12.5, y, i === 1 || i === 3 ? ['R.R', '.R.', 'R.R'] : ['..N', 'N.N', '.N.'], .45) }
  if (t > 2.8) s.r(9.5, 4.4 + (t * 1.2 % 1) * 2, .5, .8, 'B')
})

const byId = new Map(ACTS.map(a => [a.id, a]))
export const findAct = (id?: string | null) => id ? byId.get(id) : undefined
export function stage(id: string, t: number) { const a = byId.get(id)!, s = new Stage(); a.play(s, Math.min(t, a.len - 1e-6)); return s }

/** Scenki pasujące do pory roku i dnia. Wracają częściej niż pozostałe. */
export function seasonal(d = new Date()): string[] {
  const m = d.getMonth() + 1, day = d.getDate(), h = d.getHours(), out: string[] = []
  if (m === 12 && day < 27) out.push('mikolaj', 'choinka', 'snieg')
  if ((m === 12 && day > 30) || (m === 1 && day === 1)) out.push('fajerwerki')
  if (m === 1 || m === 2) out.push('snieg')
  if (m === 2 && day === 14) out.push('serca')
  if ((m === 10 && day > 24) || (m === 11 && day === 1)) out.push('duch')
  if (m === 7 || m === 8) out.push('slonce', 'fala', 'lodka')
  if (m === 10 || m === 11) out.push('deszcz', 'wiatr')
  if (h >= 22 || h < 5) out.push('sen', 'noc', 'sen')
  else if (h < 10) out.push('kawa')
  return out
}
const SPECIAL = new Set(['mikolaj', 'choinka', 'duch', 'tort', 'serca', 'fajerwerki', 'snieg'])
export function pickAct(last = '', d = new Date(), random = Math.random) {
  const now = seasonal(d), pool = [...ACTS.filter(a => !SPECIAL.has(a.id) && a.group !== 'Komendy').map(a => a.id), ...now, ...now, ...now, ...now].filter(id => id !== last)
  return pool[Math.floor(random() * pool.length)]
}
/** Pierwsza scenka do bieżącego narzędzia agenta. */
export const actFor = (tool?: Running): string => actsFor(tool)[0] || ''
