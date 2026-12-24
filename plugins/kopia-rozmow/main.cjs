const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { exec, expand, tilde, clock, size, number } = require('octocode')
exports.activate = (ctx, { now = Date.now, home = os.homedir() } = {}) => {
  const d = ctx.data
  d.dir ??= path.join(home, 'Kopie/OctoCode'); d.keep ??= 7; d.auto ??= false; d.made ??= []
  let status = ''
  const show = () => ctx.view({ blocks: [
    { type: 'card', id: 'c', title: 'Kopie', badge: d.auto ? { text: 'Codziennie', tone: 'live' } : { text: 'Ręcznie' }, text: status || (d.made[0] ? 'Ostatnia: ' + clock(d.made[0].time) : 'Nie ma jeszcze żadnej kopii.'), meta: [['Folder', tilde(d.dir)], ['Kopie', d.made.length + ' / ' + d.keep]], actions: [{ icon: 'Play', label: 'Zrób kopię teraz', action: 'now', primary: true }] },
    { type: 'list', id: 'l', title: 'Archiwa', empty: 'Pusto.', items: d.made.map(m => ({ title: path.basename(m.file), text: size(m.size), meta: clock(m.time) })) },
    { type: 'form', id: 'f', title: 'Ustawienia', fields: [{ key: 'dir', type: 'text', label: 'Folder na kopie', value: d.dir }, { key: 'keep', type: 'number', label: 'Ile kopii trzymać', value: d.keep, min: 1, max: 100 }, { key: 'auto', type: 'check', label: 'Rób kopię codziennie', value: d.auto }], actions: [{ icon: 'Save', label: 'Zapisz', action: 'set', primary: true }] },
    { type: 'note', text: 'Archiwum zawiera pełną treść rozmów bez szyfrowania. Kasowane są tylko kopie z tej listy.' }] })
  async function backup() {
    const src = ['.local/share/octocode', '.config/octocode'].filter(p => fs.existsSync(path.join(home, p)))
    if (!src.length) throw Error('Nie ma czego kopiować')
    status = 'Pakuję…'; show()
    fs.mkdirSync(d.dir, { recursive: true, mode: 0o700 })
    const file = path.join(d.dir, 'octocode-' + new Date(now()).toISOString().slice(0, 19).replace(/[T:]/g, '-') + '.tar.gz'), part = file + '.part'
    // bez tokenu bota i bez punktów przywracania misji, bo to pliki projektów
    const r = await exec('tar', ['--exclude=*/plugin-data/telefon.json', '--exclude=*/missions/*.punkty', '-czf', part, '-C', home, ...src], { timeout: 300000 })
    // Kod 1 oznacza, że plik zmienił się w trakcie pakowania. Archiwum jest wtedy poprawne.
    if (![0, 1].includes(r.code)) { fs.rmSync(part, { force: true }); status = 'Kopia się nie udała: ' + r.err.trim().split('\n').pop(); ctx.notify('Kopia się nie udała', status); return show() }
    fs.chmodSync(part, 0o600); fs.renameSync(part, file)
    d.made = [{ file, time: now(), size: fs.statSync(file).size }, ...d.made.filter(m => fs.existsSync(m.file))]
    for (const m of d.made.splice(d.keep)) fs.rmSync(m.file, { force: true })
    status = ''; ctx.save(); show()
  }
  show(); const timer = ctx.every(600000, () => d.auto && now() - (d.made[0]?.time || 0) > 864e5 ? backup() : 0)
  return { async action(name, v) {
    if (name === 'set') { const dir = expand(v.dir); if (!path.isAbsolute(dir)) throw Error('Podaj pełną ścieżkę folderu'); Object.assign(d, { dir, keep: number(v.keep, 1, 100, 7), auto: v.auto === true }); ctx.save(); show() } else await backup()
  }, timer }
}
