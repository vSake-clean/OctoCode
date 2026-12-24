// Uruchamiany przez bin/octo-zdjecie. Zapisuje PNG w .octocode/zdjecia i wypisuje opis dla modeli, które nie widzą obrazów.
const { app, BrowserWindow, session } = require('electron')
const fs = require('node:fs'), os = require('node:os'), path = require('node:path')
const { pathToFileURL } = require('node:url')
const HELP = `Użycie: octo-zdjecie <adres | plik> [opcje]
  --telefon      okno 390x844
  --szer N       szerokość okna (domyślnie 1280)
  --wys N        wysokość okna (domyślnie 800)
  --cala         cała długość strony, do 6000 px
  --czekaj MS    dodatkowy czas po wczytaniu (domyślnie 500, najwyżej 15000)`
const KEEP = 60
let over = false
const end = (text, code = 1) => { if (over) return; over = true; fs.writeSync(1, text + '\n'); app.exit(code) }
const line = s => String(s).replace(/\s+/g, ' ').trim()

function options(args) {
  const o = { w: 1280, h: 800, wait: 500, full: false, target: '' }
  const number = (name, v, min, max) => { if (!/^\d+$/.test(v || '') || +v < min || +v > max) throw Error(`${name}: podaj liczbę od ${min} do ${max}`); return +v }
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--telefon') { o.w = 390; o.h = 844 }
    else if (a === '--cala') o.full = true
    else if (a === '--szer') o.w = number(a, args[++i], 200, 3000)
    else if (a === '--wys') o.h = number(a, args[++i], 200, 3000)
    else if (a === '--czekaj') o.wait = number(a, args[++i], 0, 15000)
    else if (a.startsWith('--') || o.target) throw Error('Nieznany argument: ' + a)
    else o.target = a
  }
  if (!o.target) throw Error('Brak adresu albo pliku')
  if (/^https?:\/\//i.test(o.target)) { if (!URL.canParse(o.target)) throw Error('Niepoprawny adres') }
  else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(o.target) && !o.target.startsWith('file://')) throw Error('Dozwolone są adresy http, https i pliki')
  else if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(o.target)) o.target = 'http://' + o.target
  else if (!o.target.startsWith('file://')) {
    if (!fs.existsSync(o.target)) throw Error('Nie ma takiego pliku: ' + o.target)
    o.target = pathToFileURL(path.resolve(o.target)).href
  }
  return o
}
/** Katalog na zdjęcia: bez dowiązań i poza Gitem. */
function folder() {
  let dir = process.env.PWD && fs.existsSync(process.env.PWD) ? fs.realpathSync(process.env.PWD) : process.cwd()
  for (const part of ['.octocode', 'zdjecia']) {
    dir = path.join(dir, part)
    fs.mkdirSync(dir, { recursive: true })
    if (!fs.lstatSync(dir).isDirectory()) throw Error(dir + ' nie jest zwykłym katalogiem')
  }
  if (!fs.existsSync(dir + '/.gitignore')) fs.writeFileSync(dir + '/.gitignore', '*\n')
  const old = fs.readdirSync(dir).filter(n => /^zdjecie-\d+-\d+\.png$/.test(n)).sort((a, b) => a.split('-')[1] - b.split('-')[1])
  for (const n of old.slice(0, Math.max(0, old.length - KEEP + 1))) fs.unlinkSync(path.join(dir, n))
  return dir
}

let options_
try { options_ = options(process.argv.slice(2).filter(a => a !== __filename && a !== '--headless')) } catch (e) { end(e.message + '\n' + HELP) }
if (options_) {
  const o = options_, temp = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-zdjecie-'))
  app.setPath('userData', temp)
  app.on('quit', () => fs.rmSync(temp, { recursive: true, force: true }))
  process.on('SIGTERM', () => app.exit(143))
  setTimeout(() => end('Strona nie wczytała się w 40 s'), 40000)
  app.whenReady().then(async () => {
    // offscreen: ukryte okno bez niego przestaje rysować i capturePage nie wraca
    // osobna sesja tylko w pamięci: bez ciasteczek i logowań użytkownika
    const s = session.fromPartition('zdjecie')
    s.setPermissionRequestHandler((_w, _p, reply) => reply(false))
    s.on('will-download', e => e.preventDefault())
    const win = new BrowserWindow({ show: false, useContentSize: true, width: o.w, height: o.h, webPreferences: { session: s, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, offscreen: true } })
    const web = win.webContents, errors = []
    web.setWindowOpenHandler(() => ({ action: 'deny' }))
    web.on('console-message', e => { if (e.level === 'error' && errors.length < 10) errors.push(line(e.message).slice(0, 300)) })
    let status = 0
    web.on('did-navigate', (_e, _u, code) => { status = code })
    const js = code => web.executeJavaScript(code)
    await win.loadURL(o.target)
    win.setContentSize(o.w, o.h)
    await js('document.fonts?.ready.then(() => true)').catch(() => {})
    await new Promise(r => setTimeout(r, o.wait))
    const page = await js(`(() => { const d = document.documentElement; return { title: document.title, w: d.scrollWidth, h: d.scrollHeight, iw: innerWidth, text: (document.body?.innerText || '').slice(0, 6000) } })()`)
    if (o.full) { win.setContentSize(o.w, Math.min(6000, Math.max(o.h, page.h))); await new Promise(r => setTimeout(r, 400)) }
    let image
    for (let i = 0; i < 3; i++) { web.invalidate(); await new Promise(r => setTimeout(r, 120)); image = await web.capturePage() }
    if (image.isEmpty()) throw Error('Pusty obraz')
    const file = path.join(folder(), `zdjecie-${Date.now()}-${process.pid}.png`), size = image.getSize()
    fs.writeFileSync(file, image.toPNG(), { flag: 'wx' })
    // treść strony ma przedrostek, żeby strona nie mogła podrobić wiersza ze zdjęciem
    const text = page.text.split('\n').map(line).filter(Boolean).slice(0, 40).map(l => '| ' + l.slice(0, 200))
    end([`[ZDJECIE] ${file}`, `Obraz: ${size.width}x${size.height}, strona: ${page.w}x${page.h}${status >= 400 ? ', kod HTTP ' + status : ''}, tytuł: ${line(page.title).slice(0, 200) || 'brak'}`,
      `Poziome przewijanie: ${page.w > page.iw ? 'TAK, treść wystaje o ' + (page.w - page.iw) + ' px' : 'nie'}`,
      errors.length ? 'Błędy w konsoli:\n' + errors.map(e => '| ' + e).join('\n') : 'Błędy w konsoli: brak',
      'Widoczny tekst:\n' + (text.join('\n') || '| (brak)')].join('\n'), 0)
  }).catch(e => end('Zdjęcie się nie udało: ' + line(e.message).slice(0, 400)))
}
