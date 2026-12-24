// Uruchamiany przez Electron z jezyk.test.cjs: zmiana języka w prawdziwym oknie.
const { app } = require('electron'), { fixture } = require('./fixture.cjs')
const f = fixture(); Object.assign(process.env, f.env); delete process.env.NODE_TEST_CONTEXT
app.commandLine.appendSwitch('lang', 'pl'); app.setPath('userData', f.home); app.on('quit', f.dispose)
setTimeout(() => { console.log('BŁĄD nie skończył w 50 s'); app.exit(1) }, 50000)
app.on('browser-window-created', (_, win) => {
  const web = win.webContents, js = code => web.executeJavaScript(code), sleep = ms => new Promise(r => setTimeout(r, ms))
  const until = async (code, what) => { for (const end = Date.now() + 15000; Date.now() < end; await sleep(80)) if (await js(code).catch(() => false)) return; throw Error('Nie doczekano się: ' + what) }
  web.once('did-finish-load', async () => {
    try {
      await until("document.documentElement.lang==='pl'&&document.querySelector('.composer textarea')", 'okno po polsku')
      await js("document.querySelector('.composer textarea').focus()"); await web.insertText('mój szkic')
      await until("sessionStorage.getItem('drafts').includes('mój szkic')", 'szkic'); const url = web.getURL()
      await js("localStorage.setItem('lang','en');setTimeout(()=>location.reload(),0);1")
      await until("document.documentElement.lang==='en'&&document.querySelector('.composer textarea')?.value==='mój szkic'", 'angielskie okno ze szkicem')
      await until("document.body.innerText.includes('New task')", 'angielskie napisy')
      await js("setTimeout(()=>location.assign('https://example.invalid/'),0);1"); await sleep(600)
      if (web.getURL() !== url) throw Error('okno wyszło na inną stronę: ' + web.getURL())
      console.log('OKNO OK'); app.exit(0)
    } catch (e) { console.log('BŁĄD ' + e.message); app.exit(1) }
  })
})
require('../desktop/main.cjs')
