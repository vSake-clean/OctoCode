// Język okna i procesu głównego. Kod jest po polsku, a en.json podaje angielski odpowiednik.
// `{}` w kluczu łapie zmienną część, więc działa też na komunikaty z Rusta i pluginów. Obcy tekst zostaje bez zmian.
const dict = require('./en.json')
const literal = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const shapes = Object.keys(dict).filter(k => k.includes('{}')).sort((a, b) => b.length - a.length)
  .map(k => [new RegExp('^' + k.split('{}').map(literal).join('([\\s\\S]+?)') + '$'), dict[k]])
const known = new Map()

function find(core) {
  if (Object.hasOwn(dict, core)) return dict[core]
  if (core.length > 600) return
  for (const [shape, out] of shapes) {
    const m = shape.exec(core)
    let i = 0
    if (m) return out.replace(/\{\}/g, () => english(m[++i]))
  }
  if (core.includes('\n')) return core.split('\n').map(english).join('\n')
}
function english(s) {
  const core = s.trim()
  if (!core) return s
  if (!known.has(core)) {
    if (known.size > 2000) known.clear()
    known.set(core, find(core) ?? core)
  }
  return s.replace(core, () => known.get(core))
}
const pick = (choice, system) => choice === 'pl' || choice === 'en' ? choice : /^pl\b/i.test(system || '') ? 'pl' : 'en'
module.exports = { english, pick }
