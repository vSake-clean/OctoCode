// Uruchamiany przez bin/octo-zdjecie. Zapisuje PNG w .octocode/zdjecia i wypisuje opis dla modeli, które nie widzą obrazów.
const { app, BrowserWindow, nativeImage, session } = require('electron')
const fs = require('node:fs'), os = require('node:os'), path = require('node:path')
const { pathToFileURL } = require('node:url')
const HELP = `Użycie: octo-zdjecie <adres | plik> [opcje]
  --telefon      okno 390x844
  --szer N       szerokość okna (domyślnie 1280)
  --wys N        wysokość okna (domyślnie 800)
  --cala         cała długość strony, do 6000 px
  --czekaj MS    dodatkowy czas po wczytaniu (domyślnie 500, najwyżej 15000)
  --wzor         wzór wyglądu: obraz bez zmian, nie znika przy sprzątaniu starych zdjęć
Porównanie: octo-zdjecie --porownaj <wzór.png> <zdjęcie.png>, wynik od 0 do 100`
/** Obrazy, które --wzor przerabia na PNG zamiast fotografować. */
const IMAGES = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp', gif: 'gif', bmp: 'bmp', avif: 'avif' }
const KEEP = 60
let over = false
const end = (text, code = 1) => { if (over) return; over = true; fs.writeSync(1, text + '\n'); app.exit(code) }
const line = s => String(s).replace(/\s+/g, ' ').trim()

function options(args) {
  const o = { w: 1280, h: 800, wait: 500, full: false, pattern: false, target: '', image: '' }
  const number = (name, v, min, max) => { if (!/^\d+$/.test(v || '') || +v < min || +v > max) throw Error(`${name}: podaj liczbę od ${min} do ${max}`); return +v }
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--telefon') { o.w = 390; o.h = 844 }
    else if (a === '--cala') o.full = true
    else if (a === '--wzor') o.pattern = true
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
    const type = IMAGES[path.extname(o.target).slice(1).toLowerCase()]
    if (o.pattern && type) {
      if (fs.statSync(o.target).size > 30e6) throw Error('Obraz ma ponad 30 MB')
      o.image = `data:image/${type};base64,` + fs.readFileSync(o.target).toString('base64')
    }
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
  // wzory mają o cyfrę dłuższą nazwę i zostają: misja wraca do nich po wielu zdjęciach
  const old = fs.readdirSync(dir).filter(n => /^zdjecie-\d{1,13}-\d+\.png$/.test(n)).sort((a, b) => a.split('-')[1] - b.split('-')[1])
  for (const n of old.slice(0, Math.max(0, old.length - KEEP + 1))) fs.unlinkSync(path.join(dir, n))
  return dir
}

/**
 * Podobieństwo dwóch obrazów, 0-100. Oba zmniejszone do 128 px szerokości i pocięte na bloki 8x8: w każdym
 * liczy się budowa jasności (SSIM) i zgodność średniego koloru. Bloki z treścią ważą więcej niż puste tło,
 * żeby dwie białe strony z inną treścią nie wyszły na podobne.
 */
function similarity(a, b) {
  const size = a.getSize(), w = 128, h = Math.min(512, Math.max(32, Math.round(size.height / size.width * w / 8) * 8))
  const [p, q] = [a, b].map(x => x.resize({ width: w, height: h, quality: 'best' }).toBitmap()), lum = (d, i) => 0.114 * d[i] + 0.587 * d[i + 1] + 0.299 * d[i + 2]
  let sum = 0, all = 0
  for (let y = 0; y < h; y += 8) for (let x = 0; x < w; x += 8) {
    let ma = 0, mb = 0, aa = 0, bb = 0, ab = 0; const color = [0, 0, 0]
    for (let j = y; j < y + 8; j++) for (let k = x; k < x + 8; k++) {
      const i = 4 * (j * w + k), u = lum(p, i), v = lum(q, i)
      ma += u / 64; mb += v / 64; aa += u * u / 64; bb += v * v / 64; ab += u * v / 64
      for (let c = 0; c < 3; c++) color[c] += (p[i + c] - q[i + c]) / 64
    }
    const va = Math.max(0, aa - ma * ma), vb = Math.max(0, bb - mb * mb), C1 = 6.5, C2 = 58.5
    const ssim = (2 * ma * mb + C1) * (2 * (ab - ma * mb) + C2) / ((ma * ma + mb * mb + C1) * (va + vb + C2))
    const near = Math.max(0, 1 - Math.hypot(...color) / 150), weight = 0.08 + Math.min(1, Math.sqrt(Math.max(va, vb)) / 20)
    sum += weight * Math.max(0, ssim) * near; all += weight
  }
  return Math.round(100 * sum / all)
}

const args = process.argv.slice(2).filter(a => a !== __filename && a !== '--headless')
// własny profil na czas pracy, żeby nie ruszać katalogów użytkownika; sprząta go bin/octo-zdjecie
app.setPath('userData', process.env.OCTO_PROFIL || fs.mkdtempSync(path.join(os.tmpdir(), 'octo-zdjecie-')))
process.on('SIGTERM', () => app.exit(143))
let stage = 'start Electrona'
const limit = secs => setTimeout(() => end(`Brak zdjęcia po ${secs} s. Zatrzymało się na etapie: ${stage}`), secs * 1000)
// pierwszy start na nowym koncie buduje pamięć czcionek, a na zajętej maszynie trwa to długo, więc strona ma osobny limit
const boot = limit(60)
app.whenReady().then(() => { clearTimeout(boot); limit(40) })
let options_
if (args[0] === '--porownaj') app.whenReady().then(() => {
  const [a, b] = args.slice(1, 3).map(f => nativeImage.createFromPath(path.resolve(f || '')))
  if (args.length !== 3 || a.isEmpty() || b.isEmpty()) return end('Podaj dwa obrazy PNG do porównania\n' + HELP)
  end('[PODOBIENSTWO] ' + similarity(a, b), 0)
}).catch(e => end('Porównanie się nie udało: ' + line(e.message)))
else try { options_ = options(args) } catch (e) { end(e.message + '\n' + HELP) }
if (options_) {
  const o = options_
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
    const save = png => {
      const file = path.join(folder(), `zdjecie-${o.pattern ? '9' : ''}${Date.now()}-${process.pid}.png`)
      fs.writeFileSync(file, png, { flag: 'wx' })
      return file
    }
    if (o.image) {
      await win.loadURL('about:blank')
      // zmniejszany, aż zmieści się w limicie załącznika (8 MB)
      const [w, h, data] = await web.executeJavaScript(`(async () => {
        const img = new Image(); img.src = ${JSON.stringify(o.image)}; await img.decode()
        const c = document.createElement('canvas'); let k = Math.min(1, 4000 / Math.max(img.naturalWidth, img.naturalHeight)), out
        do { c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k)); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); out = c.toDataURL('image/png'); k *= 0.8 } while (out.length > 10e6)
        return [c.width, c.height, out] })()`).catch(() => { throw Error('to nie jest obraz, który da się otworzyć') })
      return end(`[ZDJECIE] ${save(Buffer.from(data.split(',')[1], 'base64'))}\nObraz: ${w}x${h}`, 0)
    }
    let status = 0
    web.on('did-navigate', (_e, _u, code) => { status = code })
    const js = code => web.executeJavaScript(code)
    stage = 'wczytywanie strony'
    await win.loadURL(o.target).catch(e => { throw /^ERR_(CONNECTION|NAME|ADDRESS|EMPTY|TIMED|INTERNET)_/.test(e.code) ? Error(`strona nie odpowiada (${e.code}): ${o.target}`) : e })
    win.setContentSize(o.w, o.h)
    stage = 'czcionki'
    await js('document.fonts?.ready.then(() => true)').catch(() => {})
    await new Promise(r => setTimeout(r, o.wait))
    // strona błędu nie może zostać wzorem; zwykłe zdjęcie zostaje, bo agent widzi kod w opisie
    if (o.pattern && status >= 400) throw Error(`strona zwróciła błąd ${status}: ${o.target}`)
    stage = 'odczyt treści'
    const page = await js(`(() => { const d = document.documentElement; return { title: document.title, w: d.scrollWidth, h: d.scrollHeight, iw: innerWidth, text: (document.body?.innerText || '').slice(0, 6000) } })()`)
    if (o.full) { win.setContentSize(o.w, Math.min(6000, Math.max(o.h, page.h))); await new Promise(r => setTimeout(r, 400)) }
    let image
    stage = 'zdjęcie'
    // capturePage czasem nie wraca, gdy maszyna jest zajęta: po 3 s próbujemy jeszcze raz
    for (let good = 0, i = 0; good < 3 && i < 9; i++) {
      web.invalidate(); await new Promise(r => setTimeout(r, 120))
      const next = await Promise.race([web.capturePage(), new Promise(r => setTimeout(r, 3000))])
      if (next) { image = next; good++ }
    }
    if (!image || image.isEmpty()) throw Error('Pusty obraz')
    const size = image.getSize(), file = save(image.toPNG())
    // treść strony ma przedrostek, żeby strona nie mogła podrobić wiersza ze zdjęciem
    const text = page.text.split('\n').map(line).filter(Boolean).slice(0, 40).map(l => '| ' + l.slice(0, 200))
    end([`[ZDJECIE] ${file}`, `Obraz: ${size.width}x${size.height}, strona: ${page.w}x${page.h}${status >= 400 ? ', kod HTTP ' + status : ''}, tytuł: ${line(page.title).slice(0, 200) || 'brak'}`,
      `Poziome przewijanie: ${page.w > page.iw ? 'TAK, treść wystaje o ' + (page.w - page.iw) + ' px' : 'nie'}`,
      errors.length ? 'Błędy w konsoli:\n' + errors.map(e => '| ' + e).join('\n') : 'Błędy w konsoli: brak',
      'Widoczny tekst:\n' + (text.join('\n') || '| (brak)')].join('\n'), 0)
  }).catch(e => end('Zdjęcie się nie udało: ' + line(e.message).slice(0, 400)))
}
