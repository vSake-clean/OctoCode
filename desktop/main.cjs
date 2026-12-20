const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, screen } = require('electron')
const { spawn } = require('node:child_process')
const path = require('node:path')
const readline = require('node:readline')
const { inspect } = require('./git.cjs')
const root = path.join(__dirname, '..')

async function start() {
  Menu.setApplicationMenu(null)
  const { width, height } = screen.getPrimaryDisplay().workAreaSize
  const win = new BrowserWindow({
    title: 'OctoCode', width: Math.min(width, 1340), height: Math.min(height, 840),
    minWidth: 390, minHeight: 480,
    backgroundColor: '#121217', icon: path.join(root, 'assets/octocode-256.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  })
  const web = win.webContents
  web.on('will-navigate', e => e.preventDefault())
  web.setWindowOpenHandler(() => ({ action: 'deny' }))
  web.session.setPermissionRequestHandler((_w, _p, reply) => reply(false))
  const send = (channel, data) => { if (!win.isDestroyed()) web.send(channel, data) }
  const child = spawn(path.join(root, 'target/debug/octocode'), ['--bridge'], { cwd: root, stdio: ['pipe', 'pipe', 'inherit'] })
  let last, initial = '', instructions = '', diff, scanning = false, closed = false
  async function refresh() {
    if (scanning || !last || closed) return
    const cwd = last.cwd
    scanning = true
    const changes = await inspect(cwd)
    scanning = false
    if (last.cwd !== cwd) return refresh()
    const next = { ...changes, cwd }
    if (JSON.stringify(next) !== JSON.stringify(diff)) { diff = next; send('diff', diff) }
  }
  const clock = setInterval(refresh, 4500)
  const fatal = () => { if (!closed) send('fatal', 'Proces Rust zakończył pracę. Uruchom ponownie OctoCode.') }
  child.on('error', fatal)
  child.stdin.on('error', fatal)
  child.on('exit', fatal)
  readline.createInterface({ input: child.stdout }).on('line', line => {
    let s
    try { s = JSON.parse(line) } catch { return }
    if ('initial' in s) { initial = s.initial; instructions = s.instructions }
    const changed = !last || last.cwd !== s.cwd || (last.busy && !s.busy)
    last = s
    send('state', s)
    if (changed) void refresh()
  })
  const valid = e => e.sender === web && e.senderFrame === web.mainFrame
  ipcMain.on('ready', e => {
    if (!valid(e)) return
    if (last) send('state', { ...last, initial, instructions })
    if (diff) send('diff', diff)
    if (child.exitCode !== null || child.signalCode) fatal()
  })
  ipcMain.on('action', (e, v) => {
    if (!valid(e) || !v || typeof v.action !== 'string') return
    if (v.action === 'refresh') void refresh()
    if (v.action === 'instructions') instructions = v.text
    if (child.stdin.writable) child.stdin.write(JSON.stringify(v) + '\n')
  })
  // Schowek przez proces główny: okno odrzuca wszystkie prośby o uprawnienia, także clipboard-write.
  ipcMain.handle('copy', (e, text) => {
    if (!valid(e) || typeof text !== 'string' || text.length > 5_000_000) return false
    clipboard.writeText(text)
    return true
  })
  ipcMain.handle('pick', async (e, dir) => {
    if (!valid(e)) return []
    const result = await dialog.showOpenDialog(win, { defaultPath: last?.cwd, properties: dir ? ['openDirectory'] : ['openFile', 'multiSelections'] })
    return result.filePaths
  })
  win.on('closed', () => {
    closed = true
    clearInterval(clock)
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
