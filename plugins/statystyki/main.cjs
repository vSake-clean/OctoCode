const path = require('node:path')
const { sources, read, clock } = require('octocode')
const top = (o, n = 8) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n)
exports.activate = (ctx, { now = Date.now } = {}) => {
  let days = 14
  async function count() {
    const by = {}, day = {}, engine = {}, project = {}, key = t => new Date(t).toLocaleDateString('sv')
    let total = 0, words = 0, big = 0
    for (const [k, s] of Object.entries(sources)) {
      const all = s.list().filter(f => f.updated > now() - days * 864e5)
      by[s.label.split(' (')[0]] = all.length; total += all.length
      for (const f of all) {
        day[key(f.updated)] = (day[key(f.updated)] || 0) + 1
        if (f.size > 4 << 20) { big++; continue }
        try {
          const c = read(k, f), p = path.basename(c.cwd) || 'brak'
          project[p] = (project[p] || 0) + 1; engine[c.engine] = (engine[c.engine] || 0) + 1
          words += c.messages.filter(m => m.user).reduce((n, m) => n + m.text.split(/\s+/).length, 0)
        } catch { }
        await new Promise(setImmediate)
      }
    }
    ctx.view({ blocks: [
      { type: 'stats', items: [['Sesje', total], ['Średnio dziennie', (total / days).toFixed(1)], ['Twoje słowa', words.toLocaleString('pl-PL')], ['Projekty', Object.keys(project).length]] },
      { type: 'row', actions: [7, 14, 30, 90].map(n => ({ icon: 'Clock', label: n + ' dni', action: 'days', value: n, primary: n === days })) },
      { type: 'bars', title: 'Sesje na dzień', columns: true, items: Array.from({ length: Math.min(days, 30) }, (_, i) => { const t = now() - (Math.min(days, 30) - 1 - i) * 864e5; return [new Date(t).toLocaleDateString('pl-PL', { day: 'numeric', month: 'short' }), day[key(t)] || 0] }) },
      { type: 'bars', title: 'Narzędzia', items: Object.entries(by) }, { type: 'bars', title: 'Silniki', items: top(engine) }, { type: 'bars', title: 'Projekty', items: top(project) },
      { type: 'note', text: `Liczone lokalnie, ${clock(now())}. Dzień to data ostatniej zmiany sesji.${big ? ` ${big} dużych sesji pominięto w silnikach, projektach i słowach.` : ''}` }] })
  }
  ctx.view({ blocks: [{ type: 'note', text: 'Liczę zapisane sesje. Przy dużej historii trwa to kilkanaście sekund.' }] })
  const timer = ctx.every(600000, count)
  return { action(name, v) { if (name === 'days' && [7, 14, 30, 90].includes(v)) days = v; return count() }, timer }
}
