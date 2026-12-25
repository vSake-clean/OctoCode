// Test sterowania pulpitem na ukrytym ekranie. Uruchamiaj tylko przez tests/ukryty.sh (Xvfb, bez Waylanda).
const assert = require('node:assert/strict')
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib')
const { spawn, spawnSync } = require('node:child_process')
const { X11 } = require('../desktop/pulpit-x11.cjs')

if (process.env.WAYLAND_DISPLAY || !process.env.DISPLAY || /^:[01](\.0)?$/.test(process.env.DISPLAY)) {
  console.log('Odmawiam: to nie wygląda na ukryty ekran (DISPLAY=' + process.env.DISPLAY + ')'); process.exit(2)
}
const root = path.join(__dirname, '..'), bin = path.join(root, 'bin/octo-pulpit'), electron = path.join(root, 'node_modules/electron/dist/electron')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-pulpit-test-')), cwd = path.join(dir, 'projekt')
fs.mkdirSync(cwd); fs.mkdirSync(path.join(dir, 'cfg'))
const env = { ...process.env, OCTO_PULPIT_SOCKET: path.join(dir, 'p.sock'), OCTO_PULPIT_HOLD: path.join(dir, 'hold'), OCTOCODE_CONFIG_DIR: path.join(dir, 'cfg'), XDG_DATA_HOME: path.join(dir, 'data'), PWD: cwd }
const mode = m => fs.writeFileSync(path.join(dir, 'cfg/pulpit.json'), JSON.stringify({ mode: m }))
const sleep = ms => new Promise(r => setTimeout(r, ms))
const pulpit = (...args) => { const r = spawnSync(bin, args, { env, cwd, encoding: 'utf8', timeout: 60000 }); return { ok: r.status === 0, out: (r.stdout || '') + (r.stderr || '') } }
const must = (...args) => { const r = pulpit(...args); assert.ok(r.ok, args.join(' ') + ' → ' + r.out); return r.out }

/** Wymiary i kolor piksela z PNG (8 bitów, RGB albo RGBA). */
function png(file) {
  const b = fs.readFileSync(file), w = b.readUInt32BE(16), h = b.readUInt32BE(20), type = b[25], bpp = type === 6 ? 4 : 3
  const idat = []
  for (let o = 8; o < b.length;) { const n = b.readUInt32BE(o), t = b.toString('latin1', o + 4, o + 8); if (t === 'IDAT') idat.push(b.subarray(o + 8, o + 8 + n)); o += 12 + n }
  const raw = zlib.inflateSync(Buffer.concat(idat)), row = w * bpp, px = Buffer.alloc(row * h)
  for (let y = 0; y < h; y++) {
    const f = raw[y * (row + 1)], src = raw.subarray(y * (row + 1) + 1, (y + 1) * (row + 1))
    for (let x = 0; x < row; x++) {
      const a = x >= bpp ? px[y * row + x - bpp] : 0, up = y ? px[(y - 1) * row + x] : 0, c = x >= bpp && y ? px[(y - 1) * row + x - bpp] : 0
      const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c)
      px[y * row + x] = (src[x] + [0, a, up, (a + up) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? up : c][f]) & 255
    }
  }
  return { w, h, at: (x, y) => [...px.subarray(y * row + x * bpp, y * row + x * bpp + 3)] }
}

const events = []
const cel = spawn(electron, [path.join(__dirname, 'pulpit-cel.cjs')], { env: process.env, stdio: ['ignore', 'pipe', 'ignore'] })
let buf = ''
cel.stdout.on('data', d => { buf += d; for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) { const l = buf.slice(0, i); buf = buf.slice(i + 1); events.push(l.startsWith('EV ') ? JSON.parse(l.slice(3)) : { type: l }) } })
async function wait(pred, what, ms = 6000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { const e = events.find(pred); if (e) return e }
  throw Error('Brak zdarzenia: ' + what + '\nZdarzenia: ' + JSON.stringify(events.slice(-12)))
}
const clear = () => { events.length = 0 }

async function main() {
  await wait(e => e.type === 'GOTOWE', 'okno testowe', 30000)
  mode('off')
  assert.match(pulpit('screenshot').out, /wyłączone/)

  mode('full')
  const info = must('info')
  const [, W, H, K] = /dla zrzutów (\d+)x(\d+) \(skala ([\d.]+)\)/.exec(info) || []
  assert.ok(W, info)
  const k = Number(K), m = v => Math.round(v * k)
  assert.match(info, /x11, 1400x960/)

  // zrzut trafia do .octocode/zdjecia i widać na nim okno testowe, a nie czarny ekran
  const shot = must('screenshot')
  const file = /^\[ZDJECIE\] (.+\.png)$/m.exec(shot)?.[1]
  assert.ok(file && file.startsWith(fs.realpathSync(cwd) + '/.octocode/zdjecia/zdjecie-'), shot)
  const p = png(file)
  assert.deepEqual([p.w, p.h], [+W, +H])
  const [r, g, b] = p.at(m(50), m(800))
  assert.ok(Math.abs(r - 0x1d) < 12 && Math.abs(g - 0x7a) < 12 && Math.abs(b - 0x5c) < 12, 'tło okna: ' + [r, g, b])
  const yellow = p.at(m(850), m(550))
  assert.ok(yellow[0] > 230 && yellow[1] > 190 && yellow[2] < 90, 'żółte pole: ' + yellow)

  // kliknięcia: lewy, podwójny, prawy, środkowy, z klawiszem. Własny kursor agenta: mysz użytkownika wraca na miejsce.
  const pointer = async () => { const x = await X11.connect(process.env.DISPLAY); try { return await x.pointer() } finally { x.close() } }
  const mine = await pointer()
  clear(); must('click', m(200), m(130))
  const c = await wait(e => e.type === 'click', 'click')
  assert.ok(Math.abs(c.x - 200) <= 2 && Math.abs(c.y - 130) <= 2, JSON.stringify(c))
  const after = await pointer()
  assert.deepEqual([after.x, after.y], [mine.x, mine.y], 'mysz wróciła do użytkownika')
  clear(); must('click', m(200), m(130), '--double'); await wait(e => e.type === 'dblclick', 'dblclick')
  clear(); must('click', m(210), m(140), '--right'); await wait(e => e.type === 'contextmenu', 'contextmenu')
  clear(); must('click', m(210), m(140), '--middle'); await wait(e => e.type === 'auxclick' && e.button === 1, 'środkowy')
  clear(); must('click', m(200), m(130), '--with', 'ctrl+shift'); await wait(e => e.type === 'click' && e.ctrl && e.shift, 'click z ctrl+shift')
  assert.match(must('cursor'), new RegExp(`Twój kursor: ${m(200)},${m(130)}`))
  assert.match(must('screenshot'), new RegExp(`Twój kursor \\(kolorowa strzałka\\): ${m(200)},${m(130)}`))
  assert.match(pulpit('click', 99999, 5).out, /poza ekranem/)

  // pisanie, także polskich liter, których nie ma w układzie klawiatury Xvfb
  clear(); must('click', m(300), m(260))
  const text = 'Zażółć gęślą jaźń 123 ABC!@#'
  must('type', text)
  await wait(e => e.type === 'input' && e.value === text, 'wpisany tekst')
  clear(); must('key', 'ctrl+a'); must('type', 'xyz')
  await wait(e => e.type === 'input' && e.value === 'xyz', 'ctrl+a i nowy tekst')
  clear(); must('type', '--paste', ' wklejone ąę')
  await wait(e => e.type === 'input' && e.value === 'xyz wklejone ąę', 'wklejony tekst')
  clear(); must('key', 'ctrl+a delete'); await wait(e => e.type === 'input' && e.value === '', 'skróty po kolei')

  // przewijanie, przeciąganie, przytrzymanie
  clear(); must('scroll', m(750), m(200), 'down', '4')
  const sc = await wait(e => e.type === 'scroll' && e.top > 0, 'przewinięcie')
  assert.ok(sc.top > 0)
  clear(); must('drag', m(650), m(450), m(1000), m(650), '--ms', '400')
  const down = await wait(e => e.type === 'down', 'wciśnięcie'), up = await wait(e => e.type === 'up', 'puszczenie')
  assert.ok(Math.abs(down.x - 650) <= 2 && Math.abs(up.x - 1000) <= 2 && up.moves >= 5, JSON.stringify([down, up]))
  clear(); must('hold', 'shift', '--ms', '400')
  const kd = await wait(e => e.type === 'keydown' && e.key === 'Shift', 'shift w dół'), ku = await wait(e => e.type === 'keyup' && e.key === 'Shift', 'shift w górę')
  assert.ok(ku.t - kd.t >= 300, 'przytrzymanie trwało ' + (ku.t - kd.t))
  clear(); must('down', m(700), m(500)); must('move', m(900), m(600)); must('up')
  const d2 = await wait(e => e.type === 'up', 'osobne down/up')
  assert.ok(Math.abs(d2.x - 900) <= 2, JSON.stringify(d2))

  // kilka kroków naraz kończy się zrzutem
  clear()
  const steps = must('steps', JSON.stringify([{ action: 'click', x: m(300), y: m(260) }, { action: 'type_text', text: 'kroki' }, { action: 'press_keys', keys: 'shift+home' }]))
  assert.match(steps, /^\[ZDJECIE\] /m)
  await wait(e => e.type === 'input' && e.value === 'kroki', 'kroki')

  // zbliżenie z siatką
  const zoom = must('screenshot', '--region', `${m(600)},${m(400)},${m(500)},${m(300)}`, '--grid')
  assert.match(zoom, /Zbliżenie obszaru/)
  const z = png(/^\[ZDJECIE\] (.+)$/m.exec(zoom)[1])
  assert.ok(z.w >= 480 && z.w <= 520, 'szerokość zbliżenia ' + z.w)

  // okna bez menedżera okien; kursora agenta nie ma na liście
  const list = must('windows')
  assert.match(list, /Cel pulpitu/)
  assert.doesNotMatch(list, /octo-pulpit-kursor/)

  // kursor agenta: kolorowa strzałka obok grotu, nazwa po najechaniu
  const kursor = async () => {
    const x = await X11.connect(process.env.DISPLAY)
    try { return (await x.windows()).find(w => w.title.startsWith('octo-pulpit-kursor')) } finally { x.close() }
  }
  env.OCTO_AGENT = 'octocode-subagent-deepseek-1'
  must('move', m(400), m(500))
  let ov = await kursor()
  assert.ok(ov, 'brak okna kursora agenta')
  // czubek strzałki tuż przy punkcie agenta, okno zaczyna się 1 px za nim
  assert.deepEqual([ov.x, ov.y, ov.w, ov.h], [Math.round(m(400) / k) + 1, Math.round(m(500) / k) + 1, 20, 22])
  assert.match(JSON.parse(fs.readFileSync(env.OCTO_PULPIT_SOCKET.replace(/\.sock$/, '.json'), 'utf8')).client, /^octocode-subagent-deepseek-1$/)
  delete env.OCTO_AGENT
  await sleep(1500)
  const hx = await X11.connect(process.env.DISPLAY)
  await hx.move(ov.x + 4, ov.y + 6); await sleep(150); await hx.move(ov.x + 5, ov.y + 7); hx.close()
  for (let i = 0; i < 30 && (ov = await kursor()).w <= 20; i++) await sleep(100)
  assert.ok(ov.w > 150 && ov.h > 22, 'napis po najechaniu: ' + JSON.stringify(ov))
  // oglądanie napisu nie jest przejęciem myszy
  must('move', m(420), m(520))

  // bez strzałki agenta prawdziwa mysz dojeżdża płynnie, a nie skacze, i zostaje w punkcie kliknięcia
  fs.writeFileSync(path.join(dir, 'cfg/pulpit.json'), JSON.stringify({ mode: 'full', cursor: false }))
  clear(); must('click', m(200), m(130))
  const smooth = await wait(e => e.type === 'click', 'klik bez strzałki')
  assert.ok(smooth.free >= 4, 'ruchy przed kliknięciem: ' + smooth.free)
  const stays = await pointer()
  assert.ok(Math.abs(stays.x - 200) <= 2 && Math.abs(stays.y - 130) <= 2, JSON.stringify(stays))
  mode('full')

  // użytkownik rusza myszą: przerywamy i chwilę czekamy
  const x = await X11.connect(process.env.DISPLAY)
  await x.move(40, 900); x.close()
  assert.match(pulpit('click', m(200), m(130)).out, /poruszył myszą/)
  assert.match(pulpit('click', m(200), m(130)).out, /przejął mysz/)
  await sleep(4300)

  // okno zgody w OctoCode wstrzymuje klikanie, ale nie zrzuty
  fs.writeFileSync(env.OCTO_PULPIT_HOLD, String(process.pid))
  assert.match(pulpit('click', m(200), m(130)).out, /czeka na decyzję/)
  must('screenshot')
  fs.writeFileSync(env.OCTO_PULPIT_HOLD, '999999999')
  clear(); must('click', m(200), m(130)); await wait(e => e.type === 'click', 'klik po zgodzie')

  // tryb tylko podgląd
  mode('look')
  assert.match(pulpit('click', m(200), m(130)).out, /tylko podgląd/)
  must('screenshot')
  mode('full')

  // stop przerywa trwające przytrzymanie i puszcza klawisz
  clear()
  const long = spawn(bin, ['hold', 'ctrl', '--ms', '8000'], { env, cwd })
  await wait(e => e.type === 'keydown' && e.key === 'Control', 'ctrl przytrzymany')
  const t0 = Date.now()
  must('stop')
  await new Promise(r => long.on('exit', r))
  assert.ok(Date.now() - t0 < 3000, 'stop trwał ' + (Date.now() - t0))
  await wait(e => e.type === 'keyup' && e.key === 'Control', 'ctrl puszczony')
  await sleep(2200)

  // serwer MCP: lista narzędzi, zrzut jako obraz, kliknięcie
  const mcp = spawn(bin, ['mcp'], { env, cwd, stdio: ['pipe', 'pipe', 'inherit'] })
  let mbuf = ''; const replies = new Map()
  mcp.stdout.on('data', d => { mbuf += d; for (let i = mbuf.indexOf('\n'); i >= 0; i = mbuf.indexOf('\n')) { const r = JSON.parse(mbuf.slice(0, i)); mbuf = mbuf.slice(i + 1); replies.set(r.id, r) } })
  const rpc = async (id, method, params) => { mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); for (let i = 0; i < 400 && !replies.has(id); i++) await sleep(50); return replies.get(id) }
  const init = await rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '1' } })
  assert.equal(init.result.protocolVersion, '2025-06-18')
  mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
  const tools = (await rpc(2, 'tools/list', {})).result.tools.map(t => t.name)
  for (const n of ['screenshot', 'click', 'drag', 'type_text', 'press_keys', 'hold_keys', 'scroll', 'run_steps', 'list_windows']) assert.ok(tools.includes(n), n)
  const ms = (await rpc(3, 'tools/call', { name: 'screenshot', arguments: {} })).result
  assert.equal(ms.isError, false, JSON.stringify(ms).slice(0, 300))
  assert.equal(ms.content[1].type, 'image'); assert.equal(ms.content[1].mimeType, 'image/png')
  clear()
  const mc = (await rpc(4, 'tools/call', { name: 'click', arguments: { x: m(200), y: m(130), screenshot_after: true } })).result
  assert.equal(mc.isError, false, JSON.stringify(mc).slice(0, 300))
  assert.ok(mc.content.some(c => c.type === 'image'))
  await wait(e => e.type === 'click', 'klik przez MCP')
  const state = JSON.parse(fs.readFileSync(env.OCTO_PULPIT_SOCKET.replace(/\.sock$/, '.json'), 'utf8'))
  assert.equal(state.client, 'claude-code')
  mode('off')
  const off = (await rpc(5, 'tools/call', { name: 'click', arguments: { x: 1, y: 1 } })).result
  assert.ok(off.isError && /wyłączone/.test(off.content[0].text))
  mcp.stdin.end()
  console.log('PULPIT OK')
}

main().catch(e => { console.log('PULPIT BŁĄD: ' + (e.stack || e)); process.exitCode = 1 }).finally(async () => {
  try { const s = JSON.parse(fs.readFileSync(env.OCTO_PULPIT_SOCKET.replace(/\.sock$/, '.json'), 'utf8')); process.kill(s.pid) } catch { }
  cel.kill()
  await sleep(500)
  fs.rmSync(dir, { recursive: true, force: true })
  process.exit()
})
