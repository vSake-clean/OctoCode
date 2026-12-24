const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { exec, expand, tilde, size } = require('octocode')
const HEAVY = { node_modules: 'package.json', target: 'Cargo.toml', '.venv': '', venv: '', '.gradle': '', build: 'build.gradle', '.next': '', __pycache__: '', '.pytest_cache': '' }
exports.activate = ctx => {
  const d = ctx.data
  d.root ??= path.join(os.homedir(), 'Projekty')
  let found = [], note = 'Naciśnij „Skanuj”.', busy = false
  const show = () => ctx.view({ blocks: [
    { type: 'form', id: 'f', title: 'Skan', open: true, fields: [{ key: 'root', type: 'text', label: 'Folder', value: d.root, wide: true }], actions: [{ icon: 'Search', label: busy ? 'Skanuję…' : 'Skanuj', action: 'scan', primary: true }] },
    ...(found.length ? [{ type: 'stats', items: [['Do odzyskania', size(found.reduce((n, f) => n + f.size, 0))], ['Foldery', found.length]] }] : []),
    { type: 'list', id: 'l', title: 'Największe', empty: note, items: found.slice(0, 80).map((f, i) => ({ title: tilde(f.dir), text: `Projekt ruszany ${f.age ? f.age + ' dni temu' : 'dzisiaj'}`, badge: { text: size(f.size), tone: f.size > 1 << 30 ? 'warn' : '' }, actions: [{ icon: 'Copy', label: 'Kopiuj ścieżkę', action: 'copy', value: i }] })) },
    { type: 'note', text: 'Te foldery odtworzy ponowna instalacja lub budowanie. Usuwanie zostawiam Tobie.' }] })
  async function scan() {
    if (busy) return
    busy = true; found = []; note = 'Skanuję…'; show()
    const dirs = [], walk = (dir, depth) => {
      let list; try { list = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
      const names = new Set(list.map(e => e.name))
      for (const e of list) {
        if (!e.isDirectory()) continue
        const full = path.join(dir, e.name)
        if (Object.hasOwn(HEAVY, e.name) && (!HEAVY[e.name] || names.has(HEAVY[e.name]))) dirs.push(full)
        else if (e.name !== '.git' && depth < 7) walk(full, depth + 1)
      }
    }
    walk(d.root, 0)
    try {
      for (let i = 0; i < dirs.length; i += 40) {
        const part = dirs.slice(i, i + 40), r = await exec('du', ['-sk', '--', ...part], { timeout: 60000 })
        for (const l of r.out.split('\n')) { const m = l.match(/^(\d+)\t(.*)$/); if (m) { let t = Date.now(); try { t = fs.statSync(path.dirname(m[2])).mtimeMs } catch { } found.push({ dir: m[2], size: m[1] * 1024, age: Math.floor((Date.now() - t) / 864e5) }) } }
        found.sort((a, b) => b.size - a.size); show()
      }
    } finally { busy = false; note = 'Nie ma ciężkich folderów.'; show() }
  }
  show()
  return { action(name, v) { if (name === 'copy') return found[v] && ctx.copy(found[v].dir); const root = expand(v.root); if (!fs.existsSync(root)) throw Error('Nie ma takiego folderu'); d.root = root; ctx.save(); return scan() } }
}
