import { english, pick } from './lang.cjs'
import type { PluginState, State } from './types'

const memory = globalThis.localStorage
export const lang = pick(memory?.getItem('lang'), globalThis.document ? navigator.language : 'pl')
if (globalThis.document) document.documentElement.lang = lang
/** Tekst okna albo komunikat programu w wybranym języku. Klucze: en.json. */
export const tr = (s: string) => lang === 'pl' ? s : english(s)
export function setLang(choice: string) { memory.setItem('lang', choice); location.reload() }

const all = (list: string[]) => list.map(tr)
/** Tytuł rozmowy nadany przez program. Własne tytuły zostają. */
const named = (s: string) => s === 'Nowy czat' ? tr(s) : s
/** Pasek stanu misji wymienia kilka zadań po przecinku. */
const live = (s: string) => { const m = /^misja (\d+%) · ([\s\S]+)$/.exec(s); return m ? `mission ${m[1]} · ` + all(m[2].split(', ')).join(', ') : tr(s) }
/** Stan z Rusta: tłumaczymy tylko to, co napisał program. Treść rozmów, zadań i plików zostaje nietknięta. */
export function localState(s: State): State {
  if (lang === 'pl') return s
  const m = s.mission
  return {
    ...s, title: named(s.title), items: s.items.map(x => ({ ...x, title: named(x.title) })), status: live(s.status), error: s.error && tr(s.error), bridgeError: s.bridgeError && tr(s.bridgeError),
    commands: s.commands.map(c => ({ ...c, desc: tr(c.desc), args: tr(c.args) })),
    tasks: s.tasks.map(t => ({ ...t, title: tr(t.title) })),
    ladder: s.ladder?.map(([n, names, moved]) => [n, names, moved?.map(([name, why]) => [name, tr(why)])]),
    ranking: s.ranking?.map(r => ({ ...r, level: tr(r.level) })), probe: s.probe && { ...s.probe, note: tr(s.probe.note), rows: s.probe.rows.map(r => ({ ...r, card: r.card && { ...r.card, tip: tr(r.card.tip) }, ask: r.ask && { ...r.ask, tip: tr(r.ask.tip) } })) },
    mission: m && {
      ...m, reason: tr(m.reason), notes: all(m.notes), stages: m.stages.map(x => ({ ...x, name: tr(x.name) })),
      look: m.look && { ...m.look, note: tr(m.look.note) },
      criteria: m.criteria.map(c => ({ ...c, text: tr(c.text) })),
      tasks: m.tasks.map(t => ({ ...t, title: tr(t.title), stage: tr(t.stage), level: tr(t.level), error: tr(t.error), helpers: t.helpers?.map(h => ({ ...h, title: tr(h.title) })) }))
    }
  }
}
const raw = new Set(['id', 'key', 'type', 'action', 'value', 'icon', 'tone', 'category', 'version', 'author', 'quote', 'details', 'rev'])
function deep(v: unknown, key = ''): unknown {
  if (typeof v === 'string') return raw.has(key) ? v : tr(v)
  if (Array.isArray(v)) return key === 'options' ? v.map(([k, label]) => [k, tr(label)]) : v.map(x => deep(x))
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'value' || k === 'text' && 'type' in v && v.type === 'text' ? x : deep(x, k)])) : v
}
/** Wynik w bloku „text” to treść, więc zostaje bez zmian. Pluginy piszą po polsku, więc ich nazwy, przyciski i komunikaty przechodzą przez ten sam słownik. */
export const localPlugins = (p: PluginState): PluginState => lang === 'pl' ? p : deep(p) as PluginState
