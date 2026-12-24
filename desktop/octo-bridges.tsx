// Tematyczne łączniki: krótkie efekty grane nad zmieszanymi pozami dwóch scenek. Zaczynają się i kończą pustą sceną.
// Prawie wszystko idzie za Octo; przednia warstwa tylko z prawej (x > 11) i przy ziemi (y > 5.5), żeby nigdy nie zasłonić oczu.
import { findAct, type Stage } from './octo-acts'

export type Bridge = { id: string, len: number, play: (s: Stage, k: number) => void }
export const BRIDGES: Bridge[] = []
const add = (id: string, len: number, play: Bridge['play']) => BRIDGES.push({ id, len, play: (s, k) => { if (k > 0 && k < 1) play(s, k) } })

const TAU = Math.PI * 2, L = -2, T = -4, R = 17, B = 8 // kadr, ten sam co VIEW w octo.tsx
const clamp = (x: number) => Math.min(1, Math.max(0, x))
const seed = (n: number) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x) }
/** Równy rozrzut 0..1 bez zlepiania sąsiadów. */
const even = (i: number) => (i * .618 + .3) % 1
/** Postęp w oknie a..b: cząstki startują jedna po drugiej. */
const part = (k: number, a: number, b: number) => clamp((k - a) / (b - a))
/** 0→1→0: `arc` jak łuk rzutu, `bell` z łagodnym początkiem i końcem. */
const arc = (k: number) => Math.sin(Math.PI * clamp(k)), bell = (k: number) => arc(k) ** 2
/** Szybki start, miękkie lądowanie. */
const out = (k: number) => 1 - (1 - k) ** 2
/** Prostokąt o środku x, y, przycięty do kadru. */
const put = (s: Stage, x: number, y: number, w: number, h: number, c: string, front = false) => {
  const a = Math.max(L, x - w / 2), b = Math.max(T, y - h / 2), e = Math.min(R, x + w / 2) - a, f = Math.min(B, y + h / 2) - b
  if (e > .04 && f > .04) front ? s.r(a, b, e, f, c) : s.b(a, b, e, f, c)
}
/** Obrazek z liter o środku x, y; `q` to rozmiar kratki, więc rośnie i maleje płynnie. */
const pic = (s: Stage, x: number, y: number, rows: string[], q: number, front = false) =>
  rows.forEach((row, j) => [...row].forEach((c, i) => { if (c !== '.') put(s, x + (i - (row.length - 1) / 2) * q, y + (j - (rows.length - 1) / 2) * q, q, q, c, front) }))
/** Kłąb za plecami: obłoczki rozchodzą się na boki i bledną. */
const puff = (s: Stage, k: number, n: number, rgb: string, a: number, big: number) => {
  for (let i = 0; i < n; i++) { const q = part(k, seed(i) * .2, .8 + seed(i + 7) * .2), r = .55 + out(q) * .45, w = i / n * TAU, z = big * (.7 + seed(i + 3) * .5) * (.4 + .6 * arc(q)); put(s, 6 + Math.cos(w) * 7 * r, 3 + Math.sin(w) * 4.6 * r, z, z * .85, `rgba(${rgb},${(a * bell(q)).toFixed(3)})`) }
}

add('kartka', .45, (s, k) => {
  // Kartka robi pół obrotu obok Octo: praca w pracę, więc mało i krótko.
  const q = Math.sin(Math.PI / 2 * clamp(arc(k) * 1.5)), w = 3.8 * q * Math.abs(Math.cos(k * Math.PI)), h = 4 * q, x = 14.6, y = 2.4 - q * .5
  put(s, x, y, w, h, k < .5 ? 'L' : 'W', true); for (let i = 0; i < 3; i++) put(s, x, y + (i - 1) * h * .26, w * .7, .35 * q, k < .5 ? 'G' : 'B', true)
})
add('iskry', .5, (s, k) => {
  s.dx = Math.sin(k * TAU * 2) * bell(k) * .1
  for (let i = 0; i < 8; i++) { const q = part(k, seed(i) * .25, .75 + seed(i + 2) * .25), z = (.55 + seed(i + 4) * .4) * arc(q); put(s, 14.5 + (even(i) - .5) * 5 * out(q), 5 - (2.5 + seed(i + 1) * 5) * out(q) + q * q * 3, z, z, 'YOWY'[i % 4], true) }
})
add('zamiecenie', .6, (s, k) => {
  // Smuga przy ziemi jedzie od lewej do prawej i wymiata okruchy.
  const x = -1 + k * k * (3 - 2 * k) * 15, a = bell(k); s.dx = a * .35
  for (let i = 0; i < 5; i++) put(s, x - i * 1.1, 7.6 - i * .08, 1.2, (1.2 - i * .2) * a, `rgba(200,210,228,${(.85 - i * .16).toFixed(2)})`, true)
  for (let i = 0; i < 6; i++) { const q = part(k, .1 + i * .08, .55 + i * .08); put(s, 1 + i * 2.2 + out(q) * 2.4, 7.5 - arc(q) * (.5 + seed(i)), .55 * arc(q), .55 * arc(q), i % 2 ? 'G' : 'T', true) }
})
add('dym', .7, (s, k) => puff(s, k, 12, '176,184,202', .85, 3.4))
add('atrament', .75, (s, k) => { s.dy = -bell(k) * .3; puff(s, k, 14, '62,44,112', .95, 3.6); puff(s, part(k, .12, 1), 7, '104,78,170', .7, 2) })
add('plusk', .7, (s, k) => {
  s.dy = Math.sin(k * TAU) * arc(k) * .4
  for (let i = 0; i < 10; i++) { const d = i % 2 ? 1 : -1, q = part(k, seed(i) * .15, .7 + seed(i + 3) * .3), z = (.6 + seed(i + 5) * .5) * arc(q); put(s, 6 + d * (4.8 + (.8 + even(i) * 5) * q), 7.4 - arc(q) * (2.5 + seed(i + 8) * 5), z, z * 1.25, i % 3 ? 'B' : 'C') }
  for (const d of [-1, 1]) put(s, 6 + d * (2 + out(k) * 6), 7.6, 3.2 * arc(k), .55 * arc(k), 'C')
})
add('bable', .75, (s, k) => {
  s.dy = -bell(k) * .4
  for (let i = 0; i < 10; i++) { const q = part(k, i * .035, .66 + i * .035), z = (.8 + seed(i + 2) * .9) * arc(q), x = (i % 2 ? 12 + even(i) * 4.2 : -1.2 + even(i) * 3) + Math.sin(q * TAU + i) * .3, y = 7.2 - q * (5 + seed(i + 9) * 5); put(s, x, y, z, z, 'rgba(120,205,255,.8)'); put(s, x - z * .2, y - z * .2, z * .3, z * .3, 'W') }
})
add('podskok', .55, (s, k) => {
  s.dy = -bell(part(k, 0, .8)) * .9
  for (let i = 0; i < 8; i++) { const d = i % 2 ? 1 : -1, q = part(k, .3 + seed(i) * .15, .85 + seed(i + 1) * .15), z = (.8 + seed(i + 2) * .8) * arc(q); put(s, 6 + d * (3.5 + seed(i + 5) * 1.5 + out(q) * 3.4), 7.6 - z / 2 - q * seed(i + 3) * .9, z, z, `rgba(190,180,170,${(.9 * (1 - q * .6)).toFixed(3)})`, true) }
})
add('gwiazdy', .8, (s, k) => {
  // Wir rozkręca się zza pleców i gaśnie na obrzeżach.
  s.dy = -bell(k) * .4
  for (let i = 0; i < 9; i++) { const q = part(k, i * .025, .8 + i * .025), a = i / 9 * TAU + q * 3.6, r = .5 + .5 * out(q); pic(s, 6 + Math.cos(a) * 8.6 * r, 2.2 + Math.sin(a) * 5 * r, ['.Y.', 'YOY', '.Y.'], (i % 3 ? .34 : .55) * bell(q)) }
})
add('konfetti', .8, (s, k) => {
  s.dy = -bell(part(k, 0, .7)) * .5
  for (let i = 0; i < 22; i++) { const q = part(k, seed(i) * .15, .75 + seed(i + 3) * .25), z = .95 * arc(q); put(s, 6 + (even(i) - .5) * 20 * out(q), 2 - (2 + seed(i + 8) * 4) * arc(q * .8) + q * q * 6, z, z * (.45 + .55 * Math.abs(Math.cos(q * 7 + i))), 'RYBNPV'[i % 6]) }
})
add('sniezynki', .8, (s, k) => {
  for (let i = 0; i < 9; i++) { const q = part(k, seed(i) * .25, .75 + seed(i + 3) * .25), x = i % 3 ? (i % 2 ? 12.4 + (i % 4) * 1.1 : -1.2 + (i % 4) * .4) : 2 + i * 1.1; pic(s, x + Math.sin(q * 5 + i) * .4, -3 + (i % 3 ? even(i) * 6 : 0) + q * 4, ['C.C', '.W.', 'C.C'], (i % 2 ? .5 : .36) * arc(q)) }
})
add('magia', .7, (s, k) => {
  // Błyski zapalają się po kolei dookoła, za nimi miękka poświata.
  const a = bell(k); for (let i = 0; i < 3; i++) put(s, 6, 3, 15 - i * 2, 6 + i * 2, `rgba(183,148,255,${(a * .2).toFixed(3)})`)
  ;[[-.6, 5], [.2, -1], [5.6, -2.7], [11.8, -1.8], [14.2, 2], [12.8, 5.8]].forEach(([x, y], i) => { const q = bell(part(k, i * .08, .6 + i * .08)); put(s, x, y, 2.6 * q, .5 * q, 'Y'); put(s, x, y, .5 * q, 2.6 * q, 'Y'); put(s, x, y, .8 * q, .8 * q, 'W') })
})
add('nutki', .75, (s, k) => {
  s.dx = Math.sin(k * TAU) * arc(k) * .35
  for (let i = 0; i < 5; i++) { const q = part(k, i * .08, .68 + i * .08); pic(s, [12.6, -.2, 15.4, 1.6, 14][i] + Math.sin(q * 5 + i) * .4, [4, 3.4, 5, .6, 1][i] - q * 3.4, i % 2 ? ['.PP', '.P.', 'PP.'] : ['.VVV', '.V.V', 'VV.V', 'VV..'], .52 * arc(q)) }
})
add('podmuch', .7, (s, k) => {
  s.dx = bell(k) * .4
  for (let i = 0; i < 5; i++) { const q = part(k, i * .06, .76 + i * .06); put(s, -1 + q * 17, -2.8 + i * 2.3, 4 * arc(q), .3, `rgba(160,190,225,${(.9 * arc(q)).toFixed(3)})`) }
  for (let i = 0; i < 5; i++) { const q = part(k, seed(i) * .2, .8 + seed(i + 2) * .2); put(s, -1 + q * 17, -2 + seed(i + 4) * 8 + Math.sin(q * 6 + i) * .8, .95 * arc(q), .75 * arc(q), i % 2 ? 'O' : 'N') }
})
add('serduszka', .75, (s, k) => {
  s.dy = -bell(k) * .35
  for (let i = 0; i < 6; i++) { const q = part(k, seed(i) * .25, .75 + seed(i + 3) * .25); pic(s, (i % 2 ? 12 + i * .8 : -.9 + i * .5), 6.4 - even(i) * 3 - q * 5, ['R.R', 'RRR', '.R.'], (.35 + seed(i + 5) * .25) * arc(q)) }
})

const byId = new Map(BRIDGES.map(b => [b.id, b]))
const GROUP: Record<string, string> = { Praca: 'kartka', Morze: 'bable', Pogoda: 'podmuch', Zabawa: 'podskok', Kosmos: 'gwiazdy', 'Święta': 'konfetti', Nastroje: 'dym' }
const ACT: Record<string, string> = {
  pluskwa: 'iskry', zebatki: 'iskry', kask: 'iskry', galaz: 'iskry', pomysl: 'iskry', rakieta: 'dym', kawa: 'dym',
  commit: 'iskry', nowagalaz: 'iskry', rebase: 'iskry', konflikt: 'iskry', push: 'podmuch', pull: 'podmuch', klon: 'magia',
  krab: 'plusk', lodka: 'plusk', fala: 'plusk', kotwica: 'plusk', deszcz: 'plusk', atrament: 'atrament', skarb: 'magia', magia: 'magia', tecza: 'magia',
  snieg: 'sniezynki', choinka: 'sniezynki', mikolaj: 'sniezynki', noc: 'gwiazdy', gitara: 'nutki', taniec: 'nutki', sluchawki: 'nutki', duch: 'dym', serca: 'serduszka', chowany: 'podskok'
}
/** Dobór po scence docelowej, a przy wyjściu do spoczynku po źródłowej. Nieznane id i nowe grupy liczą się jak praca: dyskretnie. */
export function bridgeFor(from: string, to: string): Bridge | null {
  if (from === to) return null
  const work = (id: string) => { const g = findAct(id)?.group; return !g || g === 'Praca' || !Object.hasOwn(GROUP, g) }
  const pick = (id: string) => (Object.hasOwn(ACT, id) && ACT[id]) || GROUP[findAct(id)?.group || ''] || 'kartka'
  if (!to) return byId.get(work(from) ? 'zamiecenie' : pick(from))!
  // Praca po pracy zdarza się często, więc bez kłębów na pół ekranu.
  return byId.get(from && work(from) && work(to) && pick(to) !== 'iskry' ? 'kartka' : pick(to))!
}
