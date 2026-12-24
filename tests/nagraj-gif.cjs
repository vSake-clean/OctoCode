// Uruchamiany przez Electron. Nagrywa docs/screenshots/mission.gif: prawdziwa misja, atrapy modeli zamiast kont.
const { app } = require('electron')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs'), path = require('node:path')
const { fixture } = require('./fixture.cjs')
const f = fixture(), dir = path.join(f.home, 'shopping-list'), frames = path.join(f.home, 'klatki')
const out = process.env.OCTO_GIF || path.join(__dirname, '../docs/screenshots/mission.gif'), FPS = 8
fs.mkdirSync(dir); fs.mkdirSync(frames)
f.write(f.env.OCTOCODE_OPENCODE, `#!${process.env.NODE || '/usr/bin/env node'}
const fs = require('fs'), a = process.argv.slice(2), text = a.at(-1), rest = ms => new Promise(r => setTimeout(r, ms))
if (a[0] === 'models') { console.log('demo/small-free\\ndemo/lite-free\\ndemo/medium\\ndemo/strong-pro'); process.exit() }
if (a[0] === 'session') { console.log('[]'); process.exit() }
const out = v => console.log(JSON.stringify({ sessionID: 'ses_9', ...v })), say = t => out({ type: 'text', part: { id: 'a', text: t } })
const task = text.includes('ANALIZA WYMAGAŃ') ? 'PLAN' : (text.match(/^ZADANIE: (.*)$/m) || [])[1] || ''
const job = (id, title, stage, deps, files, check = []) => ({ id, title, stage, desc: title, deps, files, check })
const plan = { summary: 'A shopping list in the browser.', run: 'node server.js', tasks: [
  job('model', 'List model and file storage', 'Baza danych', [], ['list.js'], ['node --check list.js']),
  job('api', 'Server and API routes', 'Backend', ['model'], ['server.js'], ['node --check server.js']),
  job('ui', 'List view with check-off', 'Frontend', ['model'], ['view.js'], ['node view.js']),
  job('tests', 'List and server tests', 'Testy', ['api', 'ui'], ['list.test.js'])],
  criteria: [{ text: 'Tests pass', cmd: 'node --test' }, { text: 'Server file is valid', cmd: 'node --check server.js' }] }
async function main() {
  if (task === 'PLAN') { await rest(900); return say('\`\`\`json\\n' + JSON.stringify(plan) + '\\n\`\`\`') }
  const t = plan.tasks.find(t => t.title === task), write = file => out({ type: 'tool_use', part: { callID: 'c', tool: 'write', state: { status: 'running', input: { filePath: file } } } })
  if (t) {
    const bad = t.id === 'ui' && !fs.existsSync('view.js')
    write(t.files[0]); await rest(1100)
    fs.writeFileSync(t.files[0], t.id === 'tests' ? "require('node:test')('list', () => {})\\n" : bad ? "throw Error('Missing the Bought button')\\n" : '// ok\\n')
  } else await rest(700)
  if (task.startsWith('README')) { write('README.md'); fs.writeFileSync('README.md', '# Shopping list\\n\\nStart: node server.js\\n') }
  say('Done.' + (task.startsWith('Recenzja') || task.startsWith('RECENZJA') ? '\\n\`\`\`json\\n{"problems":[],"criteria":[]}\\n\`\`\`' : ''))
}
main()
`)
fs.chmodSync(f.env.OCTOCODE_OPENCODE, 0o700)
f.write(f.data + '/state.json', { agent: 'build', engine: 'opencode', cwd: dir, approve: false, memory_on: false, fallback_on: false, max_agents: 3 })
fs.rmSync(f.home + '/legacy', { recursive: true, force: true })
for (const name of fs.readdirSync(f.data + '/chats')) fs.rmSync(path.join(f.data, 'chats', name))
Object.assign(process.env, f.env, { OCTO_OPEN: '' }); delete process.env.NODE_TEST_CONTEXT
app.commandLine.appendSwitch('lang', 'en-US'); app.setPath('userData', f.home); app.on('quit', f.dispose)
const deadline = setTimeout(() => { console.error('GIF nie powstał w 70 s'); app.exit(1) }, 70000)
app.on('browser-window-created', (_, win) => {
  const web = win.webContents
  web.once('did-finish-load', async () => {
    const js = code => web.executeJavaScript(code), sleep = ms => new Promise(r => setTimeout(r, ms))
    const until = async (code, limit = 45000) => { for (const end = Date.now() + limit; Date.now() < end; await sleep(80)) if (await js(code)) return; throw Error('Nie doczekano się: ' + code) }
    try {
      win.setContentSize(1100, 760); await until("innerWidth===1100&&document.querySelector('.composer textarea')"); await sleep(700)
      let n = 0, live = true
      const film = (async () => {
        for (let next = Date.now(); live; next += 1000 / FPS) {
          web.invalidate()
          const png = (await web.capturePage()).toPNG()
          // maszyna bywa wolniejsza niż film: brakujące klatki powtarzamy, żeby zachować tempo
          do fs.writeFileSync(path.join(frames, String(n++).padStart(5, '0') + '.png'), png); while ((next += 1000 / FPS) < Date.now())
          next -= 1000 / FPS
          await sleep(Math.max(0, next + 1000 / FPS - Date.now()))
        }
      })()
      await js("document.querySelector('.composer textarea').focus()"); await sleep(400)
      for (const c of '/mission Build a shopping list app') { await web.insertText(c); await sleep(35) }
      await sleep(400); await js("document.querySelector('.composer textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))")
      await until("document.querySelector('.mission .ship')"); await sleep(3000)
      live = false; await film; clearTimeout(deadline)
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-framerate', String(FPS), '-i', path.join(frames, '%05d.png'), '-vf',
        "scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle", out])
      console.log('GIF gotowy:', n, 'klatek,', Math.round(fs.statSync(out).size / 1024), 'KB'); win.close()
    } catch (e) { console.error(e); app.exit(1) }
  })
})
require('../desktop/main.cjs')
