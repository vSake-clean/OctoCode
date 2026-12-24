const fs = require('node:fs')
const path = require('node:path')
const { exec, tilde } = require('octocode')
const npm = text => Object.entries(JSON.parse(text || '{}')).filter(([, v]) => !v.error || v.latest).flatMap(([name, v]) => [].concat(v).map(x => ({ name, now: x.current || 'brak', next: x.latest, major: String(x.current).split('.')[0] !== String(x.latest).split('.')[0], from: 'npm' })))
const cargo = text => [...text.matchAll(/^\s*(?:Updating|Unchanged) (\S+) v(\S+)(?: -> v(\S+))?(?: \(available: v([^)]+)\))?/gm)].filter(m => m[3] || m[4]).map(m => ({ name: m[1], now: m[2], next: m[4] || m[3], major: !!m[4], from: 'cargo' }))
exports.npm = npm; exports.cargo = cargo
exports.activate = ctx => {
  let items = [], note = 'Naciśnij „Sprawdź”. To zapytanie łączy się z rejestrami paczek.', at = '', busy = false
  const show = () => ctx.view({ blocks: [
    { type: 'stats', items: [['Do aktualizacji', items.length, items.length ? 'warn' : ''], ['Duże zmiany wersji', items.filter(i => i.major).length]] },
    { type: 'row', actions: [{ icon: 'RefreshCw', label: busy ? 'Sprawdzam…' : 'Sprawdź', action: 'scan', primary: true }, ...(items.length ? [{ icon: 'Send', label: 'Zleć aktualizację', action: 'use' }] : [])] },
    { type: 'list', id: 'l', title: tilde(at || ctx.project.cwd), empty: note, items: items.map(i => ({ title: i.name, text: `${i.now} → ${i.next}`, badge: { text: i.from + (i.major ? ' · duża' : ''), tone: i.major ? 'warn' : '' } })) }] })
  show(); ctx.onProject(p => { if (at && p.cwd !== at) { at = ''; items = []; note = 'Zmieniono projekt. Naciśnij „Sprawdź”.'; show() } })
  return { async action(name) {
    if (name === 'use') return ctx.insert(`Zaktualizuj zależności. Po każdej uruchom testy, a przy dużych zmianach wersji przeczytaj listę zmian:\n${items.map(i => `- ${i.name} ${i.now} → ${i.next}${i.major ? ' (duża)' : ''}`).join('\n')}`)
    if (busy) return
    busy = true; at = ctx.project.cwd; items = []; note = 'Pytam rejestry…'; show()
    const has = f => fs.existsSync(path.join(at, f)), errors = [], out = []
    try {
      if (has('package.json')) { const r = await exec('npm', ['outdated', '--json'], { cwd: at, timeout: 60000 }); try { const v = JSON.parse(r.out || '{}'); if (v.error) throw Error(); out.push(...npm(r.out)) } catch { errors.push('npm nie odpowiedział') } }
      if (has('Cargo.toml')) { const r = await exec('cargo', ['update', '--dry-run', '--verbose'], { cwd: at, timeout: 60000, env: { CARGO_TERM_COLOR: 'never' } }); r.code ? errors.push('cargo: ' + r.err.trim().split('\n').pop()) : out.push(...cargo(r.err)) }
      if (at === ctx.project.cwd) { items = out; note = errors.join('. ') || (has('package.json') || has('Cargo.toml') ? 'Wszystko aktualne.' : 'Brak package.json i Cargo.toml.') }
    } finally { busy = false; show() }
  } }
}
