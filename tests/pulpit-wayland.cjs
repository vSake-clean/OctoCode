// Test ścieżki Wayland: atrapa portalu w prywatnej sesji D-Bus. Uruchamiaj przez: dbus-run-session -- node tests/pulpit-wayland.cjs
const assert = require('node:assert/strict')
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib')
const { spawn, spawnSync } = require('node:child_process')

const real = `/run/user/${process.getuid()}/bus`
if (!process.env.DBUS_SESSION_BUS_ADDRESS || process.env.DBUS_SESSION_BUS_ADDRESS.includes(real)) { console.log('Odmawiam: potrzebna prywatna sesja D-Bus'); process.exit(2) }
const root = path.join(__dirname, '..'), bin = path.join(root, 'bin/octo-pulpit')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-pulpit-wl-')), log = path.join(dir, 'portal.log'), fixture = path.join(dir, 'ekran.png')
fs.mkdirSync(path.join(dir, 'cfg')); fs.writeFileSync(path.join(dir, 'cfg/pulpit.json'), JSON.stringify({ mode: 'full' }))

// ekran 1600x900 w jednym kolorze jako zrzut z atrapy
function solidPng(w, h, [r, g, b]) {
  const crc = buf => { let c = ~0; for (const x of buf) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1 } return ~c >>> 0 }
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [r, g, b]).flat())])
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), chunk('IEND', Buffer.alloc(0))])
}
fs.writeFileSync(fixture, solidPng(1600, 900, [40, 90, 160]))

const env = { ...process.env, WAYLAND_DISPLAY: 'octo-atrapa-nie-istnieje', XDG_CURRENT_DESKTOP: 'Atrapa', OCTO_PULPIT_SOCKET: path.join(dir, 'p.sock'), OCTO_PULPIT_HOLD: path.join(dir, 'hold'),
  OCTOCODE_CONFIG_DIR: path.join(dir, 'cfg'), XDG_DATA_HOME: path.join(dir, 'data'), OCTO_PULPIT_SHOT_CMD: `cp '${fixture}'`, OCTO_PULPIT_KURSOR: '0', PWD: dir }
delete env.DISPLAY
const sleep = ms => new Promise(r => setTimeout(r, ms))
const must = (...args) => { const r = spawnSync(bin, args, { env, cwd: dir, encoding: 'utf8', timeout: 60000 }); assert.equal(r.status, 0, args.join(' ') + ' → ' + r.stdout + r.stderr); return r.stdout }
const calls = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []
const kill = () => { try { process.kill(JSON.parse(fs.readFileSync(path.join(dir, 'p.json'), 'utf8')).pid) } catch { } }

async function main() {
  const portal = spawn('python3', [path.join(__dirname, 'pulpit-portal-atrapa.py'), log], { stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise((res, rej) => { portal.stdout.on('data', d => String(d).includes('GOTOWA') && res()); portal.on('exit', c => rej(Error('atrapa padła: ' + c))) })
  try {
    // zrzut nie prosi o zgodę na sterowanie
    const shot = must('screenshot')
    assert.match(shot, /Zrzut ekranu 1440x810 \(pulpit 1600x900/)
    assert.equal(calls().length, 0)

    must('click', '720', '405')
    let c = calls()
    assert.deepEqual(c.slice(0, 4).map(x => x.call), ['CreateSession', 'SelectDevices', 'SelectSources', 'Start'])
    assert.equal(c[1].persist, 2); assert.equal(c[1].types, 3); assert.equal(c[1].token, '')
    const move = c.find(x => x.call === 'move')
    assert.deepEqual([move.stream, move.x, move.y], [55, 800, 450])
    assert.deepEqual(c.filter(x => x.call === 'button').map(x => [x.button, x.state]), [[272, 1], [272, 0]])
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'data/octocode/pulpit-portal.json'), 'utf8')).token, 'tok123')

    fs.writeFileSync(log, '')
    must('click', '10', '10', '--right')
    must('type', 'Ab ą')
    must('key', 'ctrl+s')
    must('scroll', 'up', '2')
    c = calls()
    assert.ok(!c.some(x => x.call === 'CreateSession'), 'druga akcja używa tej samej sesji')
    assert.deepEqual(c.filter(x => x.call === 'button').map(x => x.button), [273, 273])
    const keys = c.filter(x => x.call === 'keysym').map(x => `${x.keysym.toString(16)}${x.state ? '↓' : '↑'}`)
    assert.deepEqual(keys, ['41↓', '41↑', '62↓', '62↑', '20↓', '20↑', '1b1↓', '1b1↑', 'ffe3↓', '73↓', '73↑', 'ffe3↑'])
    assert.deepEqual(c.filter(x => x.call === 'axis').map(x => [x.axis, x.steps]), [[0, -2]])

    // nowy proces sterowania wznawia zgodę żetonem
    kill(); await sleep(800)
    fs.writeFileSync(log, '')
    must('move', '100', '100')
    assert.equal(calls().find(x => x.call === 'SelectDevices').token, 'tok123')
    console.log('WAYLAND OK')
  } finally { kill(); portal.kill() }
}
main().catch(e => { console.log('WAYLAND BŁĄD: ' + (e.stack || e)); process.exitCode = 1 }).finally(async () => { await sleep(300); fs.rmSync(dir, { recursive: true, force: true }) })
