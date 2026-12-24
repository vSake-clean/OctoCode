const fs = require('node:fs')
const path = require('node:path')
const { git, SECRETS, tilde } = require('octocode')
const KIND = ['klucz prywatny', 'klucz API', 'token GitHub', 'token GitHub', 'token GitLab', 'token Slack', 'klucz AWS', 'klucz Google', 'token Hugging Face', 'token Telegram', 'token JWT']
const ASSIGN = /(?:password|passwd|secret|api[-_]?key|token|has[łl]o)["']?\s*[:=]\s*["']([^"'\s$<{]{8,})["']/i
const FAKE = /example|przyklad|test|dummy|changeme|xxxx|your[-_]|placeholder|\*\*\*/i
function check(text) {
  return text.split('\n').flatMap((line, i) => {
    if (line.length > 5000) return []
    const n = SECRETS.findIndex(r => new RegExp(r.source, r.flags.replace('g', '')).test(line))
    if (n >= 0) return [[i + 1, KIND[n], true]]
    const m = line.match(ASSIGN)
    return m && !FAKE.test(line) ? [[i + 1, 'hasło lub token w kodzie', false]] : []
  })
}
exports.check = check
exports.activate = ctx => {
  const d = ctx.data
  d.auto ??= true
  let hits = [], at = '', note = 'Sprawdzam…', files = 0, last = '', turn = 0
  const show = () => ctx.view({ blocks: [
    { type: 'stats', items: [['Znaleziska', hits.length, hits.length ? 'error' : 'ok'], ['Sprawdzone pliki', files]] },
    { type: 'row', actions: [{ icon: 'Search', label: 'Sprawdź cały projekt', action: 'all', primary: true }, { icon: d.auto ? 'Pause' : 'Play', label: d.auto ? 'Wyłącz pilnowanie zmian' : 'Pilnuj zmian na bieżąco', action: 'auto' }] },
    { type: 'list', id: 'l', title: tilde(at), empty: note, items: hits.slice(0, 200).map(h => ({ title: `${h.file}:${h.line}`, text: h.kind, badge: { text: h.sure ? 'Pewne' : 'Do sprawdzenia', tone: h.sure ? 'error' : 'warn' } })) },
    { type: 'note', text: 'Wartości nie są pokazywane ani zapisywane. Klucz, który był już w commicie, trzeba unieważnić, samo usunięcie z pliku nie wystarczy.' }] })
  async function scan(all) {
    const my = ++turn
    at = ctx.project.cwd
    if (!at) return
    let list
    try { list = (await git(at, 'ls-files', all ? '-co' : '-mo', '--exclude-standard', '-z', '--full-name')).split('\0').filter(Boolean); if (!all) list.push(...(await git(at, 'diff', '--cached', '--name-only', '-z')).split('\0').filter(Boolean)) } catch (e) { hits = []; note = e.message; return show() }
    const root = at, top = (await git(root, 'rev-parse', '--show-toplevel')).trim(), found = []
    // Nowszy skan wygrywa: starszy nie może nadpisać jego wyniku.
    if (my !== turn) return
    files = 0
    for (const f of new Set(list)) try {
      const p = path.join(top, f), s = fs.lstatSync(p)
      if (!s.isFile() || s.size > 1 << 20) continue
      const b = fs.readFileSync(p); files++
      if (!b.includes(0)) for (const [line, kind, sure] of check(b.toString('utf8'))) found.push({ file: f, line, kind, sure })
    } catch { }
    hits = found.sort((a, b) => b.sure - a.sure); note = all ? 'Czysto w całym projekcie.' : 'Czysto w zmienionych plikach.'
    const key = at + JSON.stringify(hits.filter(h => h.sure).map(h => h.file))
    if (!all && hits.some(h => h.sure) && key !== last) ctx.notify('Sekret w zmienionych plikach', hits[0].file)
    last = key; show()
  }
  let full = false
  show(); ctx.every(20000, () => d.auto && !full ? scan(false) : 0); ctx.onProject(p => { if (p.cwd !== at) { full = false; return d.auto && scan(false) } })
  return { async action(name) { if (name === 'auto') { d.auto = !d.auto; full = false; ctx.save(); show() } else { full = true; await scan(true) } }, scan }
}
