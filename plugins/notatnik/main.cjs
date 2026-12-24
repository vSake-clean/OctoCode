const path = require('node:path')
const { clock, tilde } = require('octocode')
exports.activate = ctx => {
  const d = ctx.data
  d.notes ??= {}
  let at = ctx.project.cwd
  const show = () => { const n = d.notes[at]; ctx.view({ blocks: [
    { type: 'form', id: 'f', rev: at + (n?.time || ''), title: path.basename(at) || 'Projekt', sub: n ? 'Zapisano ' + clock(n.time) : 'Pusta kartka', open: true, fields: [{ key: 'at', type: 'hidden', label: '', value: at }, { key: 'text', type: 'area', label: 'Notatki', rows: 14, value: n?.text || '' }], actions: [{ icon: 'Save', label: 'Zapisz', action: 'save', primary: true }, { icon: 'Send', label: 'Wstaw do rozmowy', action: 'use' }] },
    { type: 'list', id: 'l', title: 'Inne projekty', empty: 'Brak innych notatek.', items: Object.entries(d.notes).filter(([k]) => k !== at).map(([k, n]) => ({ title: path.basename(k), text: n.text.replace(/\s+/g, ' ').slice(0, 120), meta: tilde(k) })) }] }) }
  show(); ctx.onProject(p => { if (p.cwd !== at) { at = p.cwd; show() } })
  return { action(name, v) {
    const text = String(v.text || ''), key = String(v.at || at)
    if (text.trim()) d.notes[key] = { text: text.slice(0, 200000), time: Date.now() }; else delete d.notes[key]
    ctx.save(); show()
    if (name === 'use' && text.trim()) ctx.insert(text)
  } }
}
