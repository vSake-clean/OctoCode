// Menedżer pluginów. Każdy plugin działa w osobnym procesie Node i nie ma dostępu do okna:
// zwraca opis widoku (dane), a OctoCode rysuje go własnymi komponentami.
const { fork } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const API = 1
const PERMISSIONS = {
  ask: 'Wysyła pytania do silników AI wybranych w OctoCode',
  codex: 'Czyta sesje Codex z aplikacji ChatGPT i dodaje do nich wiadomości',
  notify: 'Pokazuje powiadomienia systemowe',
  project: 'Zna katalog, tytuły i stan otwartych rozmów OctoCode',
  chat: 'Wstawia tekst do pola wiadomości i zleca zadania w nowych rozmowach',
  sessions: 'Czyta zapisane sesje OctoCode, Codex i Claude Code',
  system: 'Uruchamia programy na komputerze',
  files: 'Czyta i zapisuje pliki użytkownika',
  network: 'Łączy się z internetem'
}
const MAX_BYTES = 20 << 20, MAX_FILES = 500

function manifest(dir) {
  let m
  try { m = JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8')) } catch { throw Error('Brak poprawnego pliku plugin.json') }
  if (!m || typeof m !== 'object') throw Error('Brak poprawnego pliku plugin.json')
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(m.id || '')) throw Error('plugin.json: niepoprawne id')
  if (m.api !== API) throw Error('Plugin wymaga innej wersji OctoCode (api ' + m.api + ')')
  for (const k of ['name', 'version', 'description', 'main']) if (typeof m[k] !== 'string' || !m[k].trim()) throw Error('plugin.json: brak pola ' + k)
  const main = path.resolve(dir, m.main)
  if (!main.startsWith(path.resolve(dir) + path.sep) || !fs.existsSync(main)) throw Error('plugin.json: niepoprawne pole main')
  const permissions = [].concat(m.permissions || [])
  const unknown = permissions.find(p => !Object.hasOwn(PERMISSIONS, p))
  if (unknown !== undefined) throw Error('plugin.json: nieznane uprawnienie ' + unknown)
  return {
    id: m.id, name: m.name.slice(0, 60), version: m.version.slice(0, 20), description: m.description.slice(0, 400),
    author: String(m.author || '').slice(0, 60), icon: String(m.icon || 'Plug'), category: String(m.category || 'Inne').slice(0, 30), main: m.main, permissions
  }
}
/** Dowiązania mogłyby wyprowadzić kopię poza folder pluginu, więc instalacja je odrzuca. */
function check(dir) {
  let bytes = 0, files = 0
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const file = path.join(d, e.name)
      if (e.isDirectory()) { walk(file); continue }
      if (!e.isFile()) throw Error('Plugin zawiera dowiązanie lub plik specjalny: ' + e.name)
      bytes += fs.statSync(file).size
      if (++files > MAX_FILES || bytes > MAX_BYTES) throw Error('Plugin jest za duży')
    }
  }
  walk(dir)
}

class Plugins {
  /** @param o { config, catalog, ask(id, engine, text), cancel(id), notify(title, body), changed(), chat(kind, text) } */
  constructor(o) {
    this.o = o
    this.dir = path.join(o.config, 'plugins')
    this.data = path.join(o.config, 'plugin-data')
    this.stateFile = path.join(o.config, 'plugins.json')
    this.running = new Map()
    this.asks = new Map()
    this.errors = {}
    this.born = Date.now()
    try { this.enabled = new Set(JSON.parse(fs.readFileSync(this.stateFile, 'utf8')).enabled) } catch { this.enabled = new Set() }
  }
  scan(dir) {
    let names = []
    try { names = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => e.name) } catch { }
    return names.sort().map(name => {
      try {
        const m = manifest(path.join(dir, name))
        if (m.id !== name) throw Error('Nazwa folderu różni się od id')
        return m
      } catch (e) { return { id: name, name, version: '', description: '', author: '', icon: 'Plug', permissions: [], broken: e.message } }
    })
  }
  list() {
    const installed = this.scan(this.dir), catalog = this.scan(this.o.catalog).filter(p => !p.broken)
    const row = p => ({ ...p, permissions: p.permissions.map(k => PERMISSIONS[k]) })
    return {
      installed: installed.map(p => {
        const run = this.running.get(p.id), fresh = catalog.find(c => c.id === p.id)
        return {
          ...row(p), enabled: this.enabled.has(p.id), running: !!run, error: p.broken || this.errors[p.id] || '',
          view: run?.view || null, update: fresh && fresh.version !== p.version ? fresh.version : ''
        }
      }),
      available: catalog.filter(c => !installed.some(p => p.id === c.id)).map(row)
    }
  }
  save() {
    fs.mkdirSync(this.o.config, { recursive: true })
    this.write(this.stateFile, { enabled: [...this.enabled] })
  }
  write(file, value) {
    fs.writeFileSync(file + '.tmp', JSON.stringify(value), { mode: 0o600 })
    fs.renameSync(file + '.tmp', file)
  }
  startAll() { for (const p of this.scan(this.dir)) if (this.enabled.has(p.id) && !p.broken) this.start(p.id) }

  /** Kopiuje plugin z folderu lub katalogu wbudowanego. Aktualizacja zostawia dane i stan włączenia. */
  async install(source) {
    const m = manifest(source)
    check(source)
    const target = path.join(this.dir, m.id), temp = path.join(this.dir, '.' + m.id + '-' + process.pid)
    if (path.resolve(source) === path.resolve(target)) throw Error('Ten plugin jest już zainstalowany')
    fs.mkdirSync(this.dir, { recursive: true })
    fs.rmSync(temp, { recursive: true, force: true })
    try {
      fs.cpSync(source, temp, { recursive: true })
      await this.stop(m.id)
      fs.rmSync(target, { recursive: true, force: true })
      fs.renameSync(temp, target)
    } finally { fs.rmSync(temp, { recursive: true, force: true }) }
    delete this.errors[m.id]
    this.enabled.add(m.id)
    this.save()
    this.start(m.id)
    return m
  }
  known(id) {
    if (!this.scan(this.dir).some(p => p.id === id)) throw Error('Nie ma takiego pluginu')
  }
  async enable(id, on) {
    this.known(id)
    on ? this.enabled.add(id) : this.enabled.delete(id)
    this.save()
    delete this.errors[id]
    if (on) this.start(id); else await this.stop(id)
    this.o.changed()
  }
  async remove(id) {
    this.known(id)
    await this.stop(id)
    this.enabled.delete(id)
    this.save()
    delete this.errors[id]
    fs.rmSync(path.join(this.dir, id), { recursive: true, force: true })
    fs.rmSync(path.join(this.data, id + '.json'), { force: true })
    this.o.changed()
  }
  start(id) {
    if (this.running.has(id)) return
    let m
    try { m = manifest(path.join(this.dir, id)) } catch (e) { this.errors[id] = e.message; return this.o.changed() }
    const file = path.join(this.data, id + '.json')
    let data = {}
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { }
    const child = fork(path.join(__dirname, 'plugin-host.cjs'), [], {
      cwd: path.join(this.dir, id), env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', OCTOCODE_LANG: this.o.lang?.() || 'pl' }, stdio: ['ignore', 'ignore', 'pipe', 'ipc'], execArgv: []
    })
    const run = { child, view: null, project: m.permissions.includes('project') }
    this.running.set(id, run)
    let log = ''
    child.stderr.setEncoding('utf8').on('data', s => { log = (log + s).slice(-2000) })
    const can = p => m.permissions.includes(p)
    child.on('message', msg => {
      if (this.running.get(id) !== run || !msg) return
      if (msg.type === 'view') { run.view = msg.view; this.o.changed() }
      else if (msg.type === 'save') { fs.mkdirSync(this.data, { recursive: true }); this.write(file, msg.data) }
      else if (msg.type === 'notify' && can('notify')) this.o.notify(m.name + ': ' + String(msg.title).slice(0, 80), String(msg.body || '').slice(0, 300))
      else if (['insert', 'copy', 'task'].includes(msg.type) && can('chat')) this.o.chat?.(msg.type, String(msg.text).slice(0, 200000))
      else if (msg.type === 'error') { this.errors[id] = String(msg.text).slice(0, 500); this.o.changed() }
      else if (msg.type === 'ask') {
        if (!can('ask')) return child.send({ type: 'answer', id: msg.id, ok: false, text: 'Plugin nie ma uprawnienia ask' })
        const key = crypto.randomUUID()
        this.asks.set(key, { run, id: msg.id })
        this.o.ask(key, String(msg.engine), String(msg.text))
      } else if (msg.type === 'cancel') {
        for (const [key, a] of this.asks) if (a.run === run && a.id === msg.id) this.o.cancel(key)
      }
    })
    child.on('error', e => { log += e.message })
    child.once('exit', code => {
      for (const [key, a] of this.asks) if (a.run === run) { this.asks.delete(key); this.o.cancel(key) }
      if (this.running.get(id) !== run) return
      this.running.delete(id)
      if (!run.stopping) this.errors[id] = 'Plugin zakończył pracę (kod ' + code + ').' + (log.trim().split('\n').filter(l => /Error/.test(l)).pop()?.slice(0, 300) ?? '').replace(/^(?=.)/, ' ')
      this.o.changed()
    })
    child.send({ type: 'start', main: path.resolve(this.dir, id, m.main), data, project: can('project') ? this.project : null })
    this.o.changed()
  }
  stop(id) {
    const run = this.running.get(id)
    if (!run) return Promise.resolve()
    run.stopping = true
    return new Promise(resolve => {
      const timer = setTimeout(() => run.child.kill('SIGKILL'), 2000)
      run.child.once('exit', () => { clearTimeout(timer); resolve() })
      if (run.child.connected) run.child.disconnect(); else run.child.kill()
    })
  }
  stopAll() { return Promise.all([...this.running.keys()].map(id => this.stop(id))) }
  answer(key, ok, text) {
    const a = this.asks.get(key)
    if (!a) return
    this.asks.delete(key)
    if (a.run.child.connected) a.run.child.send({ type: 'answer', id: a.id, ok, text })
  }
  /** Skrót stanu okna dla pluginów z uprawnieniem project. Wysyłany tylko przy zmianie. Zgoda to sam klucz, bez treści komendy. */
  state(s) {
    const project = { cwd: s.cwd, title: s.title, uid: s.uid, items: s.items.filter(x => x.uid).map(({ uid, title, status, cwd, mission, ask }) => ({ uid, title, status, cwd, mission: mission || undefined, ask: ask ? this.born + '-' + ask : undefined })) }
    if (JSON.stringify(project) === JSON.stringify(this.project)) return
    this.project = project
    for (const run of this.running.values()) if (run.project && run.child.connected) run.child.send({ type: 'project', project })
  }
  action(id, name, value) {
    const run = this.running.get(id)
    if (this.errors[id]) { delete this.errors[id]; this.o.changed() }
    if (run?.child.connected) run.child.send({ type: 'action', name: String(name), value })
  }
}
module.exports = { Plugins, manifest, PERMISSIONS }
