// Uruchamiany przez Electron w Xvfb. Zapisuje zrzuty powiadomień na telefon do OCTO_SHOTS. ntfy to lokalna atrapa.
const { app } = require('electron')
const fs = require('node:fs'), http = require('node:http'), path = require('node:path')
const { fixture } = require('./fixture.cjs')
const f = fixture(), out = process.env.OCTO_SHOTS
if (!out) { console.error('Podaj katalog w OCTO_SHOTS'); process.exit(1) }
Object.assign(process.env, f.env); delete process.env.NODE_TEST_CONTEXT
app.setPath('userData', f.home); app.on('quit', f.dispose)
const ntfy = http.createServer((q, r) => { q.resume(); q.on('end', () => r.end('{"event":"message"}')) }).listen(0, '127.0.0.1')
const deadline = setTimeout(() => { console.error('Zrzuty nie powstały w 55 s'); app.exit(1) }, 55000)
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
      clearTimeout(deadline); console.log('Zrzuty gotowe'); win.close()
    } catch (e) { console.error(e); app.exit(1) }
  })
})
app.on('quit', () => ntfy.close())
require('../desktop/main.cjs')
