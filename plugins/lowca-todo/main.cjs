const { exec, tilde } = require('octocode')
exports.activate = ctx => {
  let items = [], note = 'Szukam…', at = ''
  const show = () => ctx.view({ blocks: [
    { type: 'stats', items: ['FIXME', 'TODO', 'HACK'].map(k => [k, items.filter(i => i.kind === k).length, k === 'FIXME' && items.some(i => i.kind === k) ? 'warn' : '']) },
    { type: 'row', actions: [{ icon: 'RefreshCw', label: 'Szukaj ponownie', action: 'scan' }] },
    { type: 'list', id: 'l', title: tilde(at) || 'Projekt', empty: note, items: items.slice(0, 200).map((i, n) => ({ title: i.text || i.kind, text: `${i.file}:${i.line}`, badge: { text: i.kind, tone: i.kind === 'FIXME' ? 'warn' : '' }, actions: [{ icon: 'Send', label: 'Zleć', action: 'use', value: n }] })) }] })
  async function scan() {
    at = ctx.project.cwd
    if (!at) return
    const r = await exec('git', ['grep', '-nIE', '--untracked', '(^|[^A-Za-z_])(TODO|FIXME|HACK)([^A-Za-z_]|$)'], { cwd: at })
    if (r.code > 1 || r.code < 0) { items = []; note = 'Ten katalog nie jest repozytorium Git.' } else {
      const rank = { FIXME: 0, HACK: 1, TODO: 2 }
      items = r.out.split('\n').flatMap(l => { const m = l.match(/^(.*?):(\d+):.*?(?<![A-Za-z_])(TODO|FIXME|HACK)(?![A-Za-z_])(?:\([^)]*\))?[:\s-]*(.*)$/); return m ? [{ file: m[1], line: +m[2], kind: m[3], text: m[4].replace(/\s*(\*\/|-->)\s*$/, '').slice(0, 200) }] : [] }).sort((a, b) => rank[a.kind] - rank[b.kind])
      note = 'Czysto. Żadnych TODO.'
    }
    show()
  }
  show(); void scan(); ctx.onProject(p => p.cwd !== at && scan())
  return { action(name, v) { if (name === 'scan') return scan(); const i = items[v]; if (i) ctx.insert(`Zajmij się tym ${i.kind} w ${i.file}:${i.line}: ${i.text}`) }, scan }
}
