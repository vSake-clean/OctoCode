// Test uruchamiany przez Electron. Korzysta wyłącznie z przykładowego projektu.
const { app } = require('electron')
const { fixture } = require('./fixture.cjs')
const fs = require('node:fs/promises')
const path = require('node:path')
const f = fixture()
Object.assign(process.env, f.env)
app.setPath('userData', f.home)
app.on('quit', f.dispose)
const deadline = setTimeout(() => { console.error('Brak gotowego okna OctoCode'); app.exit(1) }, 60000)
app.on('browser-window-created', (_, win) => {
  const web = win.webContents
  web.on('render-process-gone', () => app.exit(1))
  web.on('did-finish-load', async () => {
    try {
      const sleep = () => new Promise(r => setTimeout(r, 150))
      const waitFor = async expression => {
        while (!await web.executeJavaScript(expression)) await sleep()
      }
      await waitFor("document.querySelectorAll('article').length===2 && document.querySelectorAll('.patch').length===2")
      const capture = async (width, height, name) => {
        win.setContentSize(width, height)
        await waitFor(`window.innerWidth === ${width} && window.innerHeight === ${height}`)
        if (width < 740) {
          await waitFor("!document.querySelector('aside') && document.querySelectorAll('.suggest button').length===2")
        }
        await web.executeJavaScript('document.fonts.ready.then(()=>true)')
        await waitFor('document.querySelector("main").clientWidth > 320')
        await web.executeJavaScript('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))')
        // X11 may briefly return the pre-resize compositor frame after React has reflowed.
        let image = await web.capturePage()
        for (let i = 0; i < 5; i++) {
          await new Promise(resolve => setTimeout(resolve, 450))
          const next = await web.capturePage()
          if (next.toPNG().equals(image.toPNG())) break
          image = next
        }
        if (image.isEmpty()) throw Error('Pusty zrzut')
        await fs.writeFile(path.resolve(__dirname, '../docs/' + name + '.png'), image.toPNG())
      }
      await capture(1340, 840, 'electron')
      web.focus()
      await web.executeJavaScript("document.querySelector('.composer textarea').focus()")
      await web.insertText('/lo')
      await waitFor("document.querySelectorAll('.suggest button').length===2")
      await capture(500, 740, 'electron-waskie')
      clearTimeout(deadline)
      win.close()
    } catch (e) { console.error(e); app.exit(1) }
  })
})
require('../desktop/main.cjs')
