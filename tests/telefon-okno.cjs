// Uruchamiany przez Electron na ukrytym ekranie: prawdziwy OctoCode z mostem i drugie okno wielkości telefonu,
// które łączy się z nim przez HTTPS jak przeglądarka w telefonie. Mowę udaje atrapa Web Speech API.
// Zapisuje zrzuty do katalogu z TELEFON_ZRZUTY i kończy się wierszem „TELEFON OK”.
const { app, BrowserWindow, session } = require('electron')
const crypto = require('node:crypto'), fs = require('node:fs'), https = require('node:https'), path = require('node:path')
const { fixture } = require('./fixture.cjs')
const f = fixture(), TOKEN = crypto.randomBytes(32).toString('base64url'), PORT = 20000 + Math.floor(Math.random() * 20000)
const out = process.env.TELEFON_ZRZUTY || path.join(f.home, 'zrzuty')
fs.mkdirSync(out, { recursive: true })
fs.mkdirSync(f.home + '/.config/octocode', { recursive: true })
f.write(f.home + '/.config/octocode/telefon.json', { on: true, devices: [{ id: 't1', name: 'Pixel testowy', hash: crypto.createHash('sha256').update(TOKEN).digest('hex'), added: Date.now() - 864e5, seen: Date.now() }] })
Object.assign(process.env, f.env, { OCTOCODE_PHONE_PORT: String(PORT) })
app.setPath('userData', f.home)
app.on('quit', f.dispose)
const fail = e => { console.error(e?.stack || e); app.exit(1) }
const deadline = setTimeout(() => fail('Telefon nie skończył w 100 s'), 100000)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const tools = web => {
  const js = code => { if (process.env.KROKI) console.log('krok:', code.slice(0, 90)); return web.executeJavaScript(code) }
  const waitFor = async (code, ms = 12000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) if (await js('!!(' + code + ')')) return; throw Error('Nie doczekano się: ' + code) }
  const click = title => js(`(()=>{const b=document.querySelector('button[title="${title}"]');if(!b)throw Error('brak przycisku ${title}');b.click()})()`)
  const shot = async name => {
    await js('document.fonts.ready.then(()=>new Promise(d=>setTimeout(()=>requestAnimationFrame(()=>d(true)),400)))')
    if (await js('document.documentElement.scrollWidth>innerWidth')) throw Error('Poziome przewijanie: ' + name)
    web.invalidate(); await sleep(150)
    fs.writeFileSync(path.join(out, name + '.png'), (await web.capturePage()).toPNG())
  }
  return { js, waitFor, click, shot }
}
let desktop
app.on('browser-window-created', (_, win) => {
  if (desktop) return
  desktop = win
  win.webContents.on('console-message', e => { if (e.level === 'error') console.error('okno:', e.message) })
  win.webContents.once('did-finish-load', () => run(win).catch(fail))
})
async function run(win) {
  const pc = tools(win.webContents)
  win.setContentSize(1340, 840)
  await pc.waitFor("document.querySelectorAll('article').length===2")
  // telefon: osobna sesja przeglądarki, certyfikat przyjmowany tylko dla 127.0.0.1, klucz w nagłówku
  const ses = session.fromPartition('telefon')
  ses.setCertificateVerifyProc((req, cb) => cb(req.hostname === '127.0.0.1' ? 0 : -3))
  ses.webRequest.onBeforeSendHeaders({ urls: ['https://127.0.0.1/*'] }, (d, cb) => cb({ requestHeaders: { ...d.requestHeaders, Authorization: 'Bearer ' + TOKEN } }))
  const phone = new BrowserWindow({ width: 390, height: 844, useContentSize: true, show: true, webPreferences: { session: ses, preload: path.join(__dirname, 'telefon-mowa.cjs'), contextIsolation: false, sandbox: false } })
  phone.webContents.on('console-message', e => { if (e.level === 'error') console.error('telefon:', e.message) })
  await phone.loadURL(`https://127.0.0.1:${PORT}/`)
  const t = tools(phone.webContents)
  await t.js("localStorage.setItem('theme','dark');document.documentElement.dataset.theme='dark'")
  await t.waitFor("document.querySelectorAll('article').length===2 && document.documentElement.classList.contains('phone')")
  await t.waitFor("!document.querySelector('aside.left')")
  await t.shot('telefon-czat')
  // akcja z telefonu wykonuje komputer, a oba okna pokazują wynik
  await t.js(`(()=>{const e=document.querySelector('.composer textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'/rename Z telefonu');e.dispatchEvent(new Event('input',{bubbles:true}))})()`)
  await t.click('Wyślij (Enter)')
  await pc.waitFor("document.querySelector('main>header b')?.textContent==='Z telefonu'")
  await t.waitFor("document.querySelector('main>header b')?.textContent==='Z telefonu'")
  // komputer: zakładka Telefon z podłączonym telefonem
  await pc.click('Ustawienia'); await pc.waitFor("document.querySelector('.modal')")
  await pc.js("document.querySelector('.tabs button[title=\"Telefon\"]').click()")
  await pc.waitFor("document.querySelector('.device .dot.running') && document.querySelector('code.fp')")
  await pc.shot('pc-telefon')
  await pc.click('Zamknij ustawienia')
  // prośba o parowanie z nowego telefonu: kod na środku okna
  const nonce = crypto.randomBytes(16).toString('hex')
  const asked = new Promise(ok => {
    const req = https.request({ host: '127.0.0.1', port: PORT, path: '/api/pair', method: 'POST', agent: false, rejectUnauthorized: false, headers: { 'Content-Type': 'application/json' } }, res => { res.resume(); res.on('end', () => ok(res.statusCode)) })
    req.on('error', () => ok(0)); req.end(JSON.stringify({ device: 'Galaxy S24', nonce }))
  })
  await pc.waitFor("document.querySelector('.pairing .code')")
  await pc.shot('pc-prosba')
  await pc.click('Odrzuć prośbę telefonu')
  if (await asked !== 403) throw Error('Odrzucona prośba nie dała 403')
  // telefon: ustawienia pokazują połączenie z komputerem
  await t.click('Ustawienia'); await t.waitFor("document.querySelector('.modal')")
  await t.js("document.querySelector('.tabs button[title=\"Telefon\"]').click()")
  await t.waitFor("document.querySelector('.phone-state .dot.running')")
  await t.shot('telefon-ustawienia')
  await t.click('Zamknij ustawienia')
  // sterowanie pulpitem: pasek „kto steruje” na obu ekranach, a Zatrzymaj z telefonu wyłącza sterowanie na komputerze
  f.write(f.home + '/.config/octocode/pulpit.json', { mode: 'full', cursor: true })
  f.write(f.home + '/pulpit.json', { pid: 1, backend: 'x11', at: Date.now() + 20000, client: 'claude-code', act: 'click', text: 'Kliknięto', mode: 'full' })
  await pc.waitFor("document.querySelector('main>.desk b')?.textContent==='claude-code'", 5000)
  await t.waitFor("document.querySelector('main>.desk b')?.textContent==='claude-code'", 5000)
  await t.shot('telefon-pulpit')
  await t.click('Zatrzymaj agenta i wyłącz sterowanie pulpitem')
  await t.waitFor("document.querySelector('.toasts')?.textContent.includes('Sterowanie pulpitem wyłączone')")
  if (JSON.parse(fs.readFileSync(f.home + '/.config/octocode/pulpit.json', 'utf8')).mode !== 'off') throw Error('Zatrzymaj z telefonu nie wyłączyło sterowania')
  f.write(f.home + '/pulpit.json', { pid: 1, backend: 'x11', at: Date.now() - 60000, client: 'octocode', act: 'stop', text: 'zatrzymano', mode: 'off' })
  await pc.waitFor("!document.querySelector('main>.desk')", 5000)
  await t.waitFor("!document.querySelector('main>.desk')", 5000)
  // dyktowanie: atrapa mowy wpisuje tekst do pola
  await t.js("window.__heard.push('Napisz testy do pamięci podręcznej')")
  await t.click('Dyktuj wiadomość')
  if (process.env.KROKI) { await sleep(1500); console.log('DEBUG', await t.js("JSON.stringify({v:document.querySelector('.composer textarea').value,h:window.__heard,voice:!!window.octo.voice,mic:document.querySelector('button.mic')?.className})")) }
  await t.waitFor("document.querySelector('.composer textarea').value==='Napisz testy do pamięci podręcznej'")
  await t.shot('telefon-dyktowanie')
  await t.click('Przestań dyktować')
  await t.js(`(()=>{const e=document.querySelector('.composer textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'');e.dispatchEvent(new Event('input',{bubbles:true}))})()`)
  // rozmowa głosowa w nowej rozmowie z OpenCode (atrapa CLI odpowiada „gotowe”)
  await t.js("window.__heard.push('Jak uruchomić testy w tym projekcie?')")
  await t.click('Rozmowa głosowa'); await t.waitFor("document.querySelector('.voice .choices')")
  await t.shot('telefon-glos-wybor')
  await t.js("document.querySelector('.voice select').value='opencode';document.querySelector('.voice select').dispatchEvent(new Event('change',{bubbles:true}))")
  await t.waitFor("document.querySelector('.voice select').value==='opencode'")
  await t.click('Zacznij nową rozmowę głosową')
  await pc.waitFor("[...document.querySelectorAll('article')].some(a=>a.textContent.includes('Jak uruchomić testy'))")
  await t.waitFor("window.__spoken.some(x=>x.includes('gotowe'))", 15000)
  await t.waitFor("document.querySelector('.voice .reply')?.textContent.includes('gotowe')")
  const sent = await pc.js("[...document.querySelectorAll('article')].map(a=>a.textContent).join('|')")
  if (!sent.includes('Rozmowa głosowa')) throw Error('Pierwsza wiadomość nie ma uwagi o rozmowie głosowej: ' + sent.slice(0, 300))
  await t.shot('telefon-glos')
  // Wstecz w Androidzie zamyka rozmowę głosową, a bez otwartego okna niczego nie zatrzymuje
  if (!await t.js('window.__octoBack()')) throw Error('Wstecz nie zamknęło rozmowy głosowej')
  await t.waitFor("!document.querySelector('.voice')")
  if (await t.js('window.__octoBack()')) throw Error('Wstecz bez otwartego okna powinno oddać sterowanie telefonowi')
  clearTimeout(deadline)
  console.log('TELEFON OK')
  phone.destroy(); win.close()
}
require('../desktop/main.cjs')
