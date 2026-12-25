const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, Notification, screen, shell } = require('electron')
const { spawn } = require('node:child_process')
const fs = require('node:fs/promises')
const { existsSync } = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const readline = require('node:readline')
const { inspect } = require('./git.cjs')
const { Plugins, manifest, PERMISSIONS } = require('./plugins.cjs')
const { english, pick } = require('./lang.cjs')
const pulpit = require('./pulpit-common.cjs')
const { Remote } = require('./remote.cjs')
const root = path.join(__dirname, '..')
// w zainstalowanej paczce program leży w bin, w repozytorium w target
const engine = [path.join(root, 'bin/octocode'), path.join(root, 'target/debug/octocode')].find(existsSync) || 'octocode'

async function start() {
  Menu.setApplicationMenu(null)
  const { width, height } = screen.getPrimaryDisplay().workAreaSize
  const win = new BrowserWindow({
    title: 'OctoCode', width: Math.min(width, 1340), height: Math.min(height, 840),
    minWidth: 390, minHeight: 480,
    backgroundColor: '#17181b', icon: path.join(root, 'assets/octocode-256.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  })
  const web = win.webContents
  // zmiana języka przeładowuje okno, każde inne przejście jest zablokowane
  web.on('will-navigate', e => { if (e.url !== web.getURL()) e.preventDefault() })
  web.setWindowOpenHandler(() => ({ action: 'deny' }))
  web.session.setPermissionRequestHandler((_w, _p, reply) => reply(false))
  const send = (channel, data) => { if (!win.isDestroyed()) web.send(channel, data) }
  const child = spawn(engine, ['--bridge'], { cwd: engine.includes('/target/') ? root : process.cwd(), stdio: ['pipe', 'pipe', 'inherit'] })
  let last, initial = '', instructions = '', diff, scanning = false, closed = false, greeted = false
  async function refresh() {
    if (scanning || !last || closed) return
    const cwd = last.cwd
    scanning = true
    const changes = await inspect(cwd)
    scanning = false
    if (last.cwd !== cwd) return refresh()
    const next = { ...changes, cwd }
    if (JSON.stringify(next) !== JSON.stringify(diff)) { diff = next; send('diff', diff); remote.emit('diff', diff) }
  }
  const clock = setInterval(refresh, 4500)
  const fatal = () => { if (!closed) { send('fatal', 'Proces Rust zakończył pracę. Uruchom ponownie OctoCode.'); remote.emit('fatal', 'Proces Rust zakończył pracę. Uruchom ponownie OctoCode.') } }
  child.on('error', fatal)
  child.stdin.on('error', fatal)
  child.on('exit', fatal)
  const rust = v => { if (child.stdin.writable) child.stdin.write(JSON.stringify(v) + '\n') }
  // język wybiera okno; do tego czasu obowiązuje język systemu
  let lang = pick('', app.getLocale()), started = false, queued = false
  const say = s => lang === 'pl' ? s : english(s)
  // Telefon w sieci domowej: ten sam stan i te same akcje co okno. Prośbę o parowanie trzeba potwierdzić tutaj.
  const remote = new Remote({
    dir: process.env.OCTOCODE_CONFIG_DIR || path.join(os.homedir(), '.config/octocode'),
    data: path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'octocode'),
    dist: path.join(root, 'dist'), web: path.join(__dirname, 'phone'), version: app.getVersion(),
    action: act, plugin, shot, instructions: () => instructions, pulpit: op => deskOp(op),
    changed: view => send('remote', view),
    ask: p => {
      if (closed) return
      win.flashFrame(true)
      if (!win.isFocused() && Notification.isSupported()) new Notification({ title: say('Telefon chce się połączyć'), body: p.device + (p.code ? ' · ' + say('kod ') + p.code : ''), icon: path.join(root, 'assets/octocode-128.png') }).show()
    }
  })
  void remote.start()
  const plugins = new Plugins({
    config: process.env.OCTOCODE_CONFIG_DIR || path.join(os.homedir(), '.config/octocode'),
    catalog: path.join(root, 'plugins'), lang: () => lang,
    ask: (id, engine, text) => rust({ action: 'pluginAsk', id, engine, text }),
    cancel: id => rust({ action: 'pluginCancel', id }),
    notify: (title, body) => { if (!closed && !win.isFocused() && Notification.isSupported()) new Notification({ title: say(title), body: say(body), icon: path.join(root, 'assets/octocode-128.png') }).show() },
    chat: (kind, text) => {
      if (kind === 'copy') clipboard.writeText(text)
      else if (kind === 'insert') { send('insert', text); remote.emit('insert', text) }
      else { rust({ action: 'new' }); rust({ action: 'send', text: text.replace(/^[\s/]+/, '') }) }
      if (kind !== 'insert') { const note = kind === 'copy' ? 'Skopiowano do schowka' : 'Zlecono zadanie w nowej rozmowie'; send('toast', note); remote.emit('toast', note) }
    },
    changed: () => {
      if (queued || closed) return
      queued = true
      setTimeout(() => { queued = false; if (!closed) { const list = plugins.list(); send('plugins', list); remote.emit('plugins', list) } }, 60)
    }
  })
  readline.createInterface({ input: child.stdout }).on('line', line => {
    let s
    try { s = JSON.parse(line) } catch { return }
    if ('reply' in s) return plugins.answer(s.reply, s.ok, s.text)
    if ('initial' in s) { initial = s.initial; instructions = s.instructions }
    const changed = !last || last.cwd !== s.cwd || (last.busy && !s.busy)
    last = s
    plugins.state(s)
    send('state', s)
    remote.state(s)
    if (changed) void refresh()
  })
  // Pluginy ruszają z językiem okna. Gdy okno go nie poda, po 10 s wystarczy język systemu.
  const begin = () => { if (started || closed) return; started = true; plugins.startAll() }
  setTimeout(begin, 10000).unref?.()
  const valid = e => e.sender === web && e.senderFrame === web.mainFrame
  ipcMain.on('ready', e => {
    if (!valid(e)) return
    // po przeładowaniu szkice trzyma okno, więc tekst startowy nie może ich nadpisać
    if (last) send('state', { ...last, initial: greeted ? null : initial, instructions })
    greeted = true
    if (diff) send('diff', diff)
    send('plugins', plugins.list())
    send('remote', remote.view())
    if (child.exitCode !== null || child.signalCode) fatal()
  })
  // Akcje z okna i z telefonu idą tą samą drogą. Język ustawia tylko okno.
  function act(v) {
    if (v.action === 'refresh') void refresh()
    if (v.action === 'instructions') instructions = v.text
    rust(v)
  }
  ipcMain.on('action', (e, v) => {
    if (!valid(e) || !v || typeof v.action !== 'string' || v.action.startsWith('plugin')) return
    if (v.action === 'lang') {
      const before = lang
      lang = pick(v.text)
      rust({ action: 'lang', text: lang })
      if (!started) begin()
      else if (lang !== before) void plugins.stopAll().then(() => { if (!closed) plugins.startAll() })
      return
    }
    act(v)
  })
  // Zwraca opis błędu albo pusty tekst. Plugin z folderu wymaga zgody, bo to kod uruchamiany z prawami użytkownika.
  ipcMain.handle('plugin', (e, op, id, name, value) => valid(e) ? plugin(op, id, name, value) : 'Odrzucono')
  async function plugin(op, id, name, value) {
    try {
      if (op === 'action') plugins.action(id, name, value)
      else if (op === 'enable' || op === 'disable') await plugins.enable(id, op === 'enable')
      else if (op === 'remove') await plugins.remove(id)
      else if (op === 'install') {
        if (!plugins.scan(plugins.o.catalog).some(p => p.id === id && !p.broken)) throw Error('Nie ma takiego pluginu w katalogu')
        await plugins.install(path.join(root, 'plugins', id))
      } else if (op === 'folder') {
        const { filePaths: [dir] } = await dialog.showOpenDialog(win, { title: say('Folder pluginu'), properties: ['openDirectory'] })
        if (!dir) return ''
        const m = manifest(dir)
        const { response } = await dialog.showMessageBox(win, {
          type: 'warning', buttons: [say('Anuluj'), say('Zainstaluj')], defaultId: 0, cancelId: 0, title: say('Instalacja pluginu'),
          message: say(`Zainstalować ${say(m.name)} ${m.version}?`),
          detail: say(`${dir}\n\nDeklarowane działania:\n${m.permissions.map(p => '• ' + say(PERMISSIONS[p])).join('\n') || '• ' + say('brak')}\n\nPlugin to program uruchamiany z Twoimi uprawnieniami. Zainstaluj go tylko wtedy, gdy ufasz autorowi.`)
        })
        if (response === 1) await plugins.install(dir)
      } else return 'Nieznana operacja'
      return ''
    } catch (error) { return error.message }
  }
  // Schowek przez proces główny: okno odrzuca wszystkie prośby o uprawnienia, także clipboard-write.
  ipcMain.handle('copy', (e, text) => {
    if (!valid(e) || typeof text !== 'string' || text.length > 5_000_000) return false
    clipboard.writeText(text)
    return true
  })
  // Sterowanie pulpitem: polecenia podłączenia innych agentów i Zatrzymaj, które od razu wyłącza sterowanie.
  // Telefon woła to samo przez most.
  async function deskOp(op) {
    if (op === 'setup') { const { setup } = require('./pulpit-cli.cjs'); return Object.fromEntries(['claude', 'codex', 'opencode', 'antigravity'].map(t => [t, setup(t, true)])) }
    if (op === 'stop') { pulpit.setMode('off'); await pulpit.ask(pulpit.paths().socket, { act: 'stop', client: 'octocode' }, 3000).catch(() => {}); desk = 'null'; send('pulpit', null); remote.emit('pulpit', null); return true }
    return null
  }
  ipcMain.handle('pulpit', (e, op) => valid(e) ? deskOp(op) : null)
  // Pasek „agent używa pulpitu” przez 8 s od ostatniego działania, z kolorem jego kursora.
  let desk = ''
  const deskClock = setInterval(() => {
    let st = null
    try { st = JSON.parse(require('node:fs').readFileSync(pulpit.paths().state, 'utf8')) } catch { }
    const live = st && Date.now() - st.at < 8000 && !String(st.text).startsWith('błąd') && st.act !== 'status' ? { client: st.client, act: st.act, color: pulpit.agentColor(st.client) } : null
    const key = JSON.stringify(live)
    if (key !== desk) { desk = key; send('pulpit', live); remote.emit('pulpit', live) }
  }, 1000)
  // Podgląd zdjęcia zrobionego przez agenta. Tylko pliki narzędzia octo-zdjecie, bez dowiązań.
  ipcMain.handle('shot', (e, file) => valid(e) ? shot(file) : '')
  async function shot(file) {
    if (typeof file !== 'string' || !/^\/.+\/\.octocode\/zdjecia\/zdjecie-\d+-\d+\.png$/.test(file)) return ''
    try {
      if (await fs.realpath(file) !== path.normalize(file) || (await fs.stat(file)).size > 8 << 20) return ''
      const data = await fs.readFile(file)
      return data.subarray(1, 4).toString() === 'PNG' ? 'data:image/png;base64,' + data.toString('base64') : ''
    } catch { return '' }
  }
  ipcMain.handle('remote', async (e, op, arg) => {
    if (!valid(e)) return 'Odrzucono'
    try {
      if (op === 'on' || op === 'off') await remote.enable(op === 'on')
      else if (op === 'allow' || op === 'deny') remote.answer(String(arg), op === 'allow')
      else if (op === 'forget') remote.forget(String(arg))
      else if (op !== 'view') return 'Nieznana operacja'
      send('remote', remote.view())
      return ''
    } catch (error) { return error.message }
  })
  // Odnośniki z odpowiedzi otwierają się w przeglądarce dopiero po kliknięciu i tylko dla http(s).
  ipcMain.on('open', (e, url) => { if (valid(e) && typeof url === 'string' && url.length < 4000 && /^https?:\/\/[^\s]+$/i.test(url) && URL.canParse(url)) void shell.openExternal(url) })
  ipcMain.handle('pick', async (e, dir) => {
    if (!valid(e)) return []
    const result = await dialog.showOpenDialog(win, { defaultPath: last?.cwd, properties: dir ? ['openDirectory'] : ['openFile', 'multiSelections'] })
    return result.filePaths
  })
  win.on('closed', () => {
    closed = true
    clearInterval(clock)
    clearInterval(deskClock)
    void plugins.stopAll()
    void remote.stop()
    child.stdin.end()
  })
  await win.loadFile(path.join(root, 'dist/index.html'))
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => BrowserWindow.getAllWindows()[0]?.focus())
  app.on('window-all-closed', () => app.quit())
  app.whenReady().then(start).catch(error => { dialog.showErrorBox('OctoCode', error.message); app.quit() })
}
