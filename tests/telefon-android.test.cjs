// Kod sieciowy aplikacji na Androida (android/src/.../Link.java) na JVM przeciwko prawdziwemu mostowi z komputera:
// przypięty certyfikat, ten sam kod parowania na obu ekranach, wyszukiwanie UDP, akcje, pliki i strumień zdarzeń.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), os = require('node:os'), path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { createInterface } = require('node:readline')
const cert = require('../desktop/cert.cjs')
const { Remote } = require('../desktop/remote.cjs')
const android = path.join(__dirname, '../android')
const jdk = ['/usr/lib/jvm/java-21-openjdk-amd64/bin', '/usr/lib/jvm/java-17-openjdk-amd64/bin', ''].find(d => !spawnSync(path.join(d, 'javac'), ['-version']).error)

test('Aplikacja na Androida paruje się i rozmawia z mostem', { skip: jdk === undefined && 'brak javac' }, async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-android-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const classes = path.join(home, 'classes')
  const sources = [...['Link.java'].map(f => path.join(android, 'src/pl/octocode/telefon', f)), path.join(android, 'test/LinkTest.java'),
    ...['android/content/Context.java', 'android/content/SharedPreferences.java', 'org/json/JSONObject.java', 'org/json/JSONArray.java', 'org/json/JSONException.java'].map(f => path.join(android, 'test/stubs', f))]
  const built = spawnSync(path.join(jdk, 'javac'), ['-nowarn', '-encoding', 'UTF-8', '-d', classes, ...sources], { encoding: 'utf8' })
  assert.equal(built.status, 0, built.stderr)
  const dist = path.join(home, 'dist')
  fs.mkdirSync(dist + '/assets', { recursive: true })
  fs.writeFileSync(dist + '/index.html', '<html><head><script src="./assets/a.js"></script></head></html>')
  const actions = []
  const r = new Remote({ dir: home + '/config', data: home + '/data', dist, web: path.join(__dirname, '../desktop/phone'), port: 0, host: '127.0.0.1', name: 'pracownia', action: v => actions.push(v), plugin: async () => '', shot: async () => '' })
  await r.enable(true)
  t.after(() => r.stop())
  r.state({ uid: 1, messages: [] })
  const java = spawn(path.join(jdk, 'java'), ['-cp', classes, 'pl.octocode.telefon.LinkTest', String(r.o.port)])
  let err = ''
  java.stderr.on('data', d => { err += d })
  const lines = {}
  const done = new Promise(ok => createInterface({ input: java.stdout }).on('line', line => {
    const [key, ...rest] = line.split(' ')
    lines[key] = rest.join(' ')
  }).on('close', ok))
  // telefon pokazuje kod przed wysłaniem prośby, więc komputer odpowiada, gdy prośba dojdzie: pierwsza dostaje zgodę, druga odmowę
  let answered = 0
  const tick = setInterval(() => {
    const p = r.view().pending[0]
    if (!p) return
    if (answered === 0 && lines.CODE) { lines.serverCode = p.code; r.answer(p.id, true); answered++ }
    else if (answered === 1 && lines.CODE2) { r.answer(p.id, false); answered++ }
  }, 20)
  t.after(() => { clearInterval(tick); java.kill() })
  await done
  clearInterval(tick)
  assert.equal(lines.DONE, '', err)
  assert.equal(lines.CODEFORMULA, cert.code('abcdef', '1234'), 'ten sam wzór kodu w Javie i w Node')
  const fp = r.identity().fp
  assert.equal(lines.FOUND, `pracownia 127.0.0.1 ${r.o.port} ${fp}`)
  assert.equal(lines.CODE.split(' ')[0], lines.serverCode, 'telefon i komputer pokazują ten sam kod')
  assert.equal(lines.PAIRED, `true ${fp} pracownia`)
  assert.equal(lines.ACTION, '200'); assert.deepEqual(actions, [{ action: 'send', text: 'z javy' }])
  assert.equal(lines.INDEX, '200 true'); assert.equal(lines.ESCAPE, '404')
  assert.equal(path.dirname(lines.UPLOAD), path.join(home, 'data/telefon')); assert.equal(fs.readFileSync(lines.UPLOAD, 'utf8'), 'PNG!')
  assert.match(lines.EVENT, /^\{"t":"hello","name":"pracownia"/)
  assert.equal(lines.DENIED, 'Odrzucono na komputerze')
  assert.equal(lines.PIN, 'refused', 'inny certyfikat niż zapamiętany jest odrzucany')
})
