// Uruchamiany przez Electron. Prowadzi prawdziwą misję na atrapie OpenCode i zapisuje docs/screenshots/mission*.png.
const { app } = require('electron')
const fs = require('node:fs'), path = require('node:path')
const { fixture } = require('./fixture.cjs')
const f = fixture(), dir = path.join(f.home, 'lista-zakupow'), stop = f.home + '/dalej'
fs.mkdirSync(dir)
f.write(f.env.OCTOCODE_OPENCODE, `#!${process.env.NODE || '/usr/bin/env node'}
const fs = require('fs'), a = process.argv.slice(2), text = a.at(-1), model = a[a.indexOf('-m') + 1]
if (a[0] === 'models') { console.log('atrapa/slaby-free\\natrapa/lekki-free\\natrapa/sredni\\natrapa/mocny-pro'); process.exit() }
if (a[0] === 'session') { console.log('[]'); process.exit() }
const out = v => console.log(JSON.stringify({ sessionID: 'ses_9', ...v })), say = t => out({ type: 'text', part: { id: 'a', text: t } })
const task = text.includes('ANALIZA WYMAGAŃ') ? 'PLAN' : (text.match(/^ZADANIE: (.*)$/m) || [])[1] || ''
const job = (id, title, stage, deps, files, check = []) => ({ id, title, stage, desc: title, deps, files, check })
const plan = { summary: 'Lista zakupów w przeglądarce.', run: 'node serwer.js', tasks: [
  job('model', 'Model listy i zapis do pliku', 'Baza danych', [], ['lista.js'], ['node --check lista.js']),
  job('api', 'Serwer i adresy API', 'Backend', ['model'], ['serwer.js'], ['node --check serwer.js']),
  job('ui', 'Widok listy z odhaczaniem', 'Frontend', ['model'], ['widok.js'], ['node widok.js']),
  job('testy', 'Testy listy i serwera', 'Testy', ['api', 'ui'], ['lista.test.js'])],
  criteria: [{ text: 'Testy przechodzą', cmd: 'node --test' }, { text: 'Strona jest czytelna na telefonie', cmd: '' }] }
async function main() {
  if (task === 'PLAN') return say('\`\`\`json\\n' + JSON.stringify(plan) + '\\n\`\`\`')
  const t = plan.tasks.find(t => t.title === task)
  if (t) {
    const bad = t.id === 'ui' && !fs.existsSync('widok.js')
    out({ type: 'tool_use', part: { callID: 'c', tool: 'write', state: { status: 'running', input: { filePath: t.files[0] } } } })
    if (t.id === 'api' || (t.id === 'ui' && !bad)) while (!fs.existsSync(${JSON.stringify(stop)})) await new Promise(r => setTimeout(r, 100))
    fs.writeFileSync(t.files[0], t.id === 'testy' ? "require('node:test')('lista', () => {})\\n" : bad ? "throw Error('Brak przycisku „Kupione”')\\n" : '// ok\\n')
  }
  if (task.startsWith('README')) fs.writeFileSync('README.md', '# Lista zakupów\\n\\nUruchom: node serwer.js\\n')
  say('Zrobione.' + (task.startsWith('Recenzja') ? '\\n\`\`\`json\\n{"problems":[],"criteria":[]}\\n\`\`\`' : ''))
}
main()
`)
fs.chmodSync(f.env.OCTOCODE_OPENCODE, 0o700)
f.write(f.data + '/state.json', { agent: 'build', engine: 'opencode', cwd: dir, approve: false, memory_on: false, fallback_on: false, max_agents: 3 })
const wynik = (first, fixed, failed, crashes, secs) => ({ first, fixed, failed, crashes, secs })
f.write(f.data + '/wyniki.json', { 'atrapa/slaby-free': { 1: wynik(13, 3, 0, 1, 1900) }, 'atrapa/lekki-free': { 1: wynik(4, 1, 3, 0, 700) }, 'atrapa/sredni': { 2: wynik(1, 0, 9, 2, 5200) }, 'atrapa/mocny-pro': { 4: wynik(3, 0, 0, 0, 640) } })
Object.assign(process.env, f.env, { OCTO_OPEN: '' }); delete process.env.NODE_TEST_CONTEXT
app.setPath('userData', f.home); app.on('quit', f.dispose)
const deadline = setTimeout(() => { console.error('Zrzuty misji nie powstały w 170 s'); app.exit(1) }, 170000)
app.on('browser-window-created', (_, win) => {
  const web = win.webContents
  web.on('console-message', e => { if (e.level === 'error') console.error(e.message) })
  web.once('did-finish-load', async () => {
    const js = code => web.executeJavaScript(code), sleep = ms => new Promise(r => setTimeout(r, ms))
    const until = async code => {
      for (const end = Date.now() + 40000; Date.now() < end; await sleep(80)) if (await js(code)) return
      throw Error('Nie doczekano się: ' + code + '\n' + await js("document.querySelector('.mission')?.innerText||document.body.innerText.slice(0,900)"))
    }
    const shot = async (name, theme, top = true) => {
      await js(`document.documentElement.dataset.theme='${theme}'`); if (top) await js("document.querySelector('.mission').scrollIntoView({block:'start'})"); await sleep(500)
      if (await js('document.documentElement.scrollWidth>innerWidth')) throw Error('Poziome przewijanie: ' + name)
      for (let i = 0; i < 3; i++) { web.invalidate(); await sleep(120); await web.capturePage() }
      fs.writeFileSync(path.join(process.env.OCTO_SHOTS || path.join(__dirname, '../docs/screenshots'), name + '.png'), (await web.capturePage()).toPNG())
    }
    // klik jak u użytkownika: we współrzędne, więc przycisk musi być widoczny i niczym niezasłonięty
    const press = async code => {
      const at = () => js(`(()=>{const b=${code};b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect(),x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);return b.contains(document.elementFromPoint(x,y))?[x,y]:null})()`)
      let was = null, now = null
      for (const end = Date.now() + 10000; !(now && String(was) === String(now)); await sleep(150)) { if (Date.now() > end) throw Error('Przycisk zasłonięty albo ucieka: ' + code); was = now; now = await at() }
      for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) web.sendInputEvent({ type, x: now[0], y: now[1], button: 'left', clickCount: 1 })
      await sleep(200)
    }
    const size = async (w, h) => { win.setContentSize(w, h); await until(`innerWidth===${w}&&innerHeight===${h}`) }
    try {
      await size(1340, 900); await until("document.querySelector('.composer textarea')"); await sleep(600)
      await js("document.querySelector('.composer textarea').focus()"); await web.insertText('/mission Zbuduj listę zakupów w przeglądarce')
      await sleep(150); await js("document.querySelector('.composer textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))")
      await until("document.querySelectorAll('.mission .jobs li.running').length===2&&document.querySelector('.mission .jobs pre')")
      await shot('mission', 'dark'); await shot('mission-light', 'light')
      await size(500, 800); await shot('mission-narrow', 'dark'); await size(1340, 900)
      fs.writeFileSync(stop, ''); await until("document.querySelector('.mission .ship')"); await shot('mission-done', 'dark')
      // Cofanie: pierwszy klik pyta, drugi zmienia pliki, a potem da się to odwrócić.
      const undo = "[...document.querySelectorAll('.mission .jobs li')].find(l=>l.textContent.includes('Widok listy')&&l.querySelector('.undo')).querySelector('.undo')"
      await js("document.querySelector('.mission details').open=true"); await until(undo.replace('.querySelector(', '?.querySelector(')); await press(undo); await until("document.querySelector('.mission .sure')")
      if (!fs.existsSync(path.join(dir, 'README.md'))) throw Error('Pierwszy klik nie może niczego zmienić')
      if (process.env.OCTO_SHOTS) {
        const look = async (name, theme) => { await js("document.querySelector('.mission .sure').scrollIntoView({block:'center'})"); await shot(name, theme, false) }
        await look('cofanie-ciemny', 'dark'); await look('cofanie-jasny', 'light'); await size(500, 800); await look('cofanie-waski', 'dark'); await size(1340, 900)
      }
      await press("document.querySelector('.mission .sure button')"); await until("document.querySelector('.mission .redo')")
      if (fs.existsSync(path.join(dir, 'README.md')) || fs.existsSync(path.join(dir, 'widok.js')) || !fs.existsSync(path.join(dir, 'lista.js'))) throw Error('Pliki nie wróciły do stanu sprzed zadania')
      if (process.env.OCTO_SHOTS) await shot('cofniete', 'dark')
      await press("document.querySelector('.mission .redo button')"); await press("document.querySelector('.mission .sure button')"); await until("document.querySelector('.mission .ship')")
      if (!fs.existsSync(path.join(dir, 'README.md'))) throw Error('Cofnięcia nie odwrócono')
      if (process.env.OCTO_SHOTS) {
        // Ranking w ustawieniach: włączenie przelicza drabinę i mówi, kogo przesunięto.
        const pane = async (name, theme) => { await js("document.querySelector('.modal .rank').scrollIntoView({block:'center'})"); await shot(name, theme, false) }
        const open = async () => {
          await js(`document.querySelector('button[title="Ustawienia"]').click()`); await until("document.querySelector('.tabs button[title=\"Misja\"]')")
          await js(`document.querySelector('.tabs button[title="Misja"]').click()`); await until("document.querySelector('.modal .rank')")
        }
        await open(); await js("[...document.querySelectorAll('.modal label.check')].find(l=>l.textContent.startsWith('Układaj')).querySelector('input').click()")
        await js(`document.querySelector('.modal button[title="Zapisz ustawienia"]').click()`); await until("!document.querySelector('.modal')")
        await open(); await until("document.querySelectorAll('.modal .moved').length>=2")
        await pane('ranking-ciemny', 'dark'); await pane('ranking-jasny', 'light')
        await js("document.querySelector('.modal .moved').scrollIntoView({block:'center'})"); await shot('przesuniete-ciemny', 'dark', false)
        await size(500, 800); await pane('ranking-waski', 'dark')
      }
      clearTimeout(deadline); console.log('Zrzuty misji gotowe'); win.close()
    } catch (e) { console.error(e); app.exit(1) }
  })
})
require('../desktop/main.cjs')
