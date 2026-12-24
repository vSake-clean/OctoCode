const { sources, read, clock } = require('octocode')
exports.activate = ctx => {
  let hits = [], note = 'Wpisz szukany tekst.', q = '', run = 0
  const show = () => ctx.view({ blocks: [
    { type: 'form', id: 'f', title: 'Szukaj', open: true, fields: [{ key: 'q', type: 'text', label: 'Tekst', value: q, wide: true }, ...Object.entries(sources).map(([k, s]) => ({ key: k, type: 'check', label: s.label, value: true }))], actions: [{ icon: 'Search', label: 'Szukaj', action: 'find', primary: true }] },
    { type: 'list', id: 'l', title: hits.length ? `Wyniki: ${hits.length}` : 'Wyniki', empty: note, items: hits.map((h, i) => ({ title: h.title, text: h.text, badge: { text: h.where }, meta: `${clock(h.at)} · ${h.cwd.split('/').pop()}`, actions: [{ icon: 'Send', label: 'Cytuj', action: 'use', value: i }] })) }] })
  show()
  return { async action(name, v) {
    if (name === 'use') { const h = hits[v]; if (h) ctx.insert(`Z wcześniejszej sesji „${h.title}”:\n> ${h.full.replace(/\n/g, '\n> ')}\n\n`); return }
    q = String(v.q || '').trim()
    if (q.length < 2) throw Error('Wpisz co najmniej dwa znaki')
    const my = ++run, low = q.toLowerCase(), all = Object.keys(sources).filter(k => v[k]).flatMap(k => sources[k].list().map(f => ({ ...f, k }))).sort((a, b) => b.updated - a.updated)
    hits = []; let n = 0, shown = Date.now()
    for (const f of all) {
      if (my !== run || hits.length >= 60) break
      n++
      try {
        const s = read(f.k, f), m = s.messages.find(m => m.text.toLowerCase().includes(low))
        if (m) { const at = m.text.toLowerCase().indexOf(low); hits.push({ title: s.title, cwd: s.cwd, at: f.updated, where: sources[f.k].label.split(' (')[0], text: (at > 60 ? '…' : '') + m.text.slice(Math.max(0, at - 60), at + 160).replace(/\s+/g, ' '), full: m.text.slice(Math.max(0, at - 500), at + 1500) }) }
      } catch { }
      if (Date.now() - shown > 300) { shown = Date.now(); note = `Przejrzane: ${n} z ${all.length}…`; show() }
      await new Promise(setImmediate)
    }
    if (my !== run) return
    note = `Brak wyników w ${n} sesjach.`; show()
  } }
}
