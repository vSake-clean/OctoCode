// Uruchamiany przez tests/pulpit-kwin.sh wewnątrz ukrytego KWin. Atrapa portalu (start w skrypcie) przyjmuje ruchy myszy,
// a KWin pokazuje, gdzie naprawdę stoi strzałka agenta, jak leci i które okno ma fokus.
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path')
const { spawn } = require('node:child_process')
const root = path.join(__dirname, '..'), OUT = process.env.OUT
if (!OUT || !process.env.WAYLAND_DISPLAY?.startsWith('octo-kwin-') || process.env.DISPLAY) { console.log('Odmawiam: tylko przez tests/pulpit-kwin.sh'); process.exit(2) }
const dbus = require('../desktop/pulpit-dbus.cjs'), { kwinScript } = require('../desktop/pulpit-portal.cjs')
const sleep = ms => new Promise(r => setTimeout(r, ms))
fs.mkdirSync(OUT + '/cfg', { recursive: true }); fs.writeFileSync(OUT + '/cfg/pulpit.json', JSON.stringify({ mode: 'full', cursor: true }))
const log = OUT + '/portal.log'
const env = { ...process.env, XDG_CURRENT_DESKTOP: 'KDE', OCTO_PULPIT_SOCKET: OUT + '/p.sock', OCTO_PULPIT_HOLD: OUT + '/hold', OCTOCODE_CONFIG_DIR: OUT + '/cfg', XDG_DATA_HOME: OUT + '/data', OCTO_AGENT: 'claude-code' }
delete env.ELECTRON_RUN_AS_NODE
const cli = (...a) => new Promise(res => { const p = spawn(path.join(root, 'bin/octo-pulpit'), a, { env, cwd: OUT }); let o = ''; p.stdout.on('data', d => o += d); p.stderr.on('data', d => o += d); p.on('exit', c => res({ ok: c === 0, out: o })) })
const must = async (...a) => { const r = await cli(...a); assert.ok(r.ok, a.join(' ') + ' → ' + r.out); return r.out }
const state = bus => kwinScript(bus, `var arrow = null
  for (var i = 0; i < list.length; i++) { var w = list[i]; if (String(w.caption).indexOf('octo-pulpit-kursor') === 0) { var g = w.frameGeometry; arrow = { x: g.x, y: g.y, w: g.width, h: g.height, keepAbove: w.keepAbove } } }
  done({ arrow: arrow, active: act ? String(act.caption) : null, cursor: { x: ws.cursorPos.x, y: ws.cursorPos.y } })`)
const moves = () => fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(c => c.call === 'move' || c.call === 'button')
  .map(c => c.call === 'move' ? `m${c.x},${c.y}` : `b${c.button}${c.state ? '↓' : '↑'}`)

async function main() {
  const plain = { ...process.env }; delete plain.ELECTRON_RUN_AS_NODE
  // okno, w które klika agent: ma fokus przed i po pojawieniu się strzałki
  fs.writeFileSync(OUT + '/cel.cjs', `const { app, BrowserWindow } = require('electron')
app.whenReady().then(async () => { const w = new BrowserWindow({ width: 600, height: 400, title: 'Cel testu' }); w.on('page-title-updated', e => e.preventDefault()); await w.loadURL('data:text/html,<input autofocus>'); console.log('GOTOWE') })`)
  const target = spawn(path.join(root, 'node_modules/electron/dist/electron'), [OUT + '/cel.cjs'], { env: plain, stdio: ['ignore', 'pipe', 'ignore'] })
  await new Promise((res, rej) => { target.stdout.on('data', d => String(d).includes('GOTOWE') && res()); target.on('exit', c => rej(Error('okno testowe padło: ' + c))) })
  const bus = await dbus.connect()
  try {
    await sleep(600)
    const before = await state(bus)
    assert.equal(before.active, 'Cel testu')
    const home = before.cursor

    // pierwsze kliknięcie: strzałka wylatuje spod myszy użytkownika i staje tuż przy celu
    fs.writeFileSync(log, '')
    await must('click', '300', '200')
    let s = await state(bus)
    assert.deepEqual([s.arrow.x, s.arrow.y, s.arrow.w, s.arrow.h, s.arrow.keepAbove], [301, 201, 20, 22, true])
    assert.equal(s.active, 'Cel testu', 'strzałka nie zabiera fokusu')
    // prawdziwa mysz skacze do celu tylko na czas kliknięcia i wraca do użytkownika
    assert.deepEqual(moves(), ['m300,200', 'b272↓', 'b272↑', `m${home.x},${home.y}`])

    // drugie kliknięcie: strzałka leci płynnie przez punkty pośrednie
    fs.writeFileSync(log, '')
    const pending = cli('click', '1000', '600'), path_ = []
    for (let i = 0; i < 16; i++) { const a = (await state(bus).catch(() => null))?.arrow; if (a) path_.push(a.x + ',' + a.y); await sleep(25) }
    assert.ok((await pending).ok)
    const between = new Set(path_.filter(p => p !== '301,201' && p !== '1001,601'))
    assert.ok(between.size >= 2, 'lot strzałki: ' + path_.join(' '))
    s = await state(bus)
    assert.deepEqual([s.arrow.x, s.arrow.y], [1001, 601])
    assert.deepEqual(moves(), ['m1000,600', 'b272↓', 'b272↑', `m${home.x},${home.y}`])
    assert.match(await must('cursor'), /Twój kursor: 1000,600/)
    await must('stop')
    console.log('KWIN OK')
  } finally {
    try { process.kill(JSON.parse(fs.readFileSync(OUT + '/p.json', 'utf8')).pid) } catch { }
    target.kill(); bus.close()
  }
}
main().then(() => process.exit(0), e => { console.log('KWIN BŁĄD: ' + (e.stack || e)); process.exit(1) })
