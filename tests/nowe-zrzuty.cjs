// Zapisuje zrzuty powiadomień na telefon i testu stron do OCTO_SHOTS. ntfy i karty Firefoksa to lokalne atrapy. Samo xvfb-run nie chowa okna w sesji Wayland:
// env -u WAYLAND_DISPLAY XDG_SESSION_TYPE=x11 xvfb-run -a -s "-screen 0 1400x960x24" npx electron tests/nowe-zrzuty.cjs
const { app } = require('electron')
const fs = require('node:fs'), http = require('node:http'), path = require('node:path')
const { fixture } = require('./fixture.cjs')
const f = fixture(), out = process.env.OCTO_SHOTS
if (!out) { console.error('Podaj katalog w OCTO_SHOTS'); process.exit(1) }
if (process.env.WAYLAND_DISPLAY || process.env.XDG_SESSION_TYPE === 'wayland') { console.error('Okno wyszłoby na prawdziwy pulpit. Uruchom komendą z początku pliku'); process.exit(1) }
const port = 20000 + process.pid % 20000
Object.assign(process.env, f.env, { OCTOCODE_PORT: String(port), OCTOCODE_PROBE_SECS: '4' }); delete process.env.NODE_TEST_CONTEXT
f.write(f.env.OCTOCODE_OPENCODE, fs.readFileSync(f.env.OCTOCODE_OPENCODE, 'utf8').replace('#!/bin/bash\n', `#!/bin/bash
word=$(printf '%s' "$*" | grep -o 'OK[0-9]*KONIEC' | head -1)
if [ "$1" = run ] && [ -n "$word" ]; then echo '{"sessionID":"ses_1","type":"text","part":{"id":"a","text":"'"$word"'"}}'; exit; fi
`))
app.setPath('userData', f.home); app.on('quit', f.dispose)
const ntfy = http.createServer((q, r) => { q.resume(); q.on('end', () => r.end('{"event":"message"}')) }).listen(0, '127.0.0.1')
// Karty: Qwen i Claude odpowiadają, Kimi prosi o logowanie, Z.ai milczy, ChatGPT ma limit, reszty nie ma.
let live = true
const tabs = new Set(), rest = ms => new Promise(r => setTimeout(r, ms))
const post = (url, body) => fetch(`http://127.0.0.1:${port}${url}`, { method: 'POST', headers: { Origin: 'moz-extension://test' }, body: JSON.stringify(body) }).then(r => r.json()).catch(() => ({}))
async function tab(chan) {
  const site = chan.split(':')[0]
  if (tabs.has(chan) || ['deepseek', 'gemini'].includes(site)) return
  tabs.add(chan)
  while (live && site === 'kimi') { await post('/ping', { chan, wait: 'input', note: '/, stan=complete; okno: Zaloguj się, aby kontynuować; pola=0' }); await rest(500) }
  while (live) {
    const { job, spawn = [], close } = await post('/poll', { chan })
    spawn.forEach(c => void tab(c))
    if (close) return void tabs.delete(chan)
    if (!job) { await rest(100); continue }
    if (site === 'chatgpt') await post('/ratelimit', { chan })
    else if (site !== 'zai') { await rest(900); await post('/reply', { chan, id: job.id, done: true, text: job.text.match(/OK\d+KONIEC/)?.[0].slice(0, site === 'claude' ? 6 : 99) || 'ok' }) }
  }
}
for (const s of ['qwen', 'claude', 'kimi', 'zai', 'chatgpt']) void tab(s + ':main')
app.on('quit', () => { live = false })
const deadline = setTimeout(() => { console.error('Zrzuty nie powstały w 110 s'); app.exit(1) }, 110000)
app.on('browser-window-created', (_, win) => {
  const web = win.webContents
  web.on('console-message', e => { if (e.level === 'error') console.error(e.message) })
  web.once('did-finish-load', async () => {
    const js = code => web.executeJavaScript(code), sleep = ms => new Promise(r => setTimeout(r, ms))
    const until = async code => {
      for (const end = Date.now() + 15000; Date.now() < end; await sleep(80)) if (await js(code)) return
      throw Error('Nie doczekano się: ' + code + '\n' + await js('document.body.innerText.slice(0,1500)'))
    }
    const click = tip => js(`document.querySelector('button[title="${tip}"]').click()`)
    const size = async (w, h) => { win.setContentSize(w, h); await until(`innerWidth===${w}&&innerHeight===${h}`) }
    const shot = async (name, theme = 'dark') => {
      await js(`document.documentElement.dataset.theme='${theme}'`); await sleep(500)
      if (await js('document.documentElement.scrollWidth>innerWidth')) throw Error('Poziome przewijanie: ' + name)
      for (let i = 0; i < 3; i++) { web.invalidate(); await sleep(120); await web.capturePage() }
      fs.writeFileSync(path.join(out, name + '.png'), (await web.capturePage()).toPNG())
    }
    const fill = (label, value) => js(`(()=>{const e=[...document.querySelectorAll('.form label')].find(x=>x.textContent.startsWith(${JSON.stringify(label)})).querySelector('input')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}))})()`)
    const scroll = to => js(`document.querySelector('.page').scrollTo(0,${to})`)
    try {
      await size(1340, 1000); await until("document.querySelector('.composer textarea')")
      await click('Pluginy'); await until(`document.querySelector('button[title="Zainstaluj Powiadomienia na telefon"]')`); await click('Zainstaluj Powiadomienia na telefon')
      await until(`document.querySelector('button[title="Otwórz Powiadomienia na telefon"]')`); await click('Otwórz Powiadomienia na telefon'); await until("document.querySelectorAll('.form').length===3")
      await shot('telefon-start'); await shot('telefon-start-jasny', 'light')
      await js("document.querySelectorAll('.form')[1].open=true"); await fill('Token bota', '123456789:AAprzykladowy_token_do_zrzutu_ekranu'); await fill('Id czatu', '123456')
      if (await js("[...document.querySelectorAll('.form label')].find(x=>x.textContent.startsWith('Token')).querySelector('input').type") !== 'password') throw Error('Token widać w polu')
      await js("document.querySelectorAll('.form')[1].querySelector('button[title=Zapisz]').click()"); await until("document.querySelector('input[type=password]')?.placeholder==='zapisany'")
      await fill('Serwer', 'http://127.0.0.1:' + ntfy.address().port); await js(`document.querySelectorAll('.form')[0].querySelector('button[title="Wyślij próbne"]').click()`)
      await until("document.querySelector('.badge')?.textContent==='Działają'"); await js("document.querySelectorAll('.form')[1].open=true"); await shot('telefon'); await shot('telefon-jasny', 'light')
      await size(500, 900); await scroll(0); await shot('telefon-waski'); await scroll(700); await shot('telefon-waski-2'); await size(1340, 1000)
      // Test stron: komenda otwiera zakładkę, pierwsze kliknięcie tylko pyta, drugie wysyła.
      await click('Wróć do rozmowy (Esc)'); await until("document.querySelector('.composer textarea')"); await js("document.querySelector('.composer textarea').focus()"); await web.insertText('/test-stron')
      await sleep(150); await js("document.querySelector('.composer textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))")
      await until("document.querySelectorAll('.probe .site').length===8&&[...document.querySelectorAll('.probe .badge')].some(x=>x.textContent==='Karta gotowa')"); await click('Sprawdź karty bez wysyłania wiadomości'); await sleep(900)
      const send = 'document.querySelector(\'button[title="Wyślij próbne pytanie"]\')', bottom = to => js(`document.querySelector('.modal .fields').scrollTo(0,${to})`)
      await shot('strony-karty'); await js(send + '.click()'); await until(send + ".textContent.includes('Na pewno?')"); await bottom(9999); await shot('strony-pytanie')
      if (await js("[...document.querySelectorAll('.probe small')].some(x=>x.textContent.startsWith('Próbne pytanie:'))")) throw Error('Pytanie poszło bez potwierdzenia')
      await js(send + '.click()'); await until("document.querySelector('button[title=\"Przerwij próbne pytania\"]')"); await bottom(0); await shot('strony-w-toku')
      await until(send); await shot('strony'); await shot('strony-jasny', 'light'); await size(500, 900); await bottom(0); await shot('strony-waski'); await bottom(9999); await shot('strony-waski-2', 'light')
      clearTimeout(deadline); console.log('Zrzuty gotowe'); win.close()
    } catch (e) { console.error(e); app.exit(1) }
  })
})
app.on('quit', () => ntfy.close())
require('../desktop/main.cjs')
