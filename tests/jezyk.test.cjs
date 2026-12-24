// Słownik angielski: wszystkie teksty okna mają tłumaczenie, a cudze teksty zostają bez zmian.
const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), ts = require('typescript')
const { english, pick } = require('../desktop/lang.cjs'), dict = require('../desktop/en.json')
const dir = path.join(__dirname, '../desktop'), polish = /[ąćęłńóśźż]/i
test('Każdy polski tekst w oknie przechodzi przez tr() i ma tłumaczenie', () => {
  const missing = []
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.tsx'))) {
    const src = ts.createSourceFile(file, fs.readFileSync(path.join(dir, file), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const scenes = /^octo-(acts|bridges)/.test(file) // nazwy scenek tłumaczy galeria
    const walk = (n, inside) => {
      const call = ts.isCallExpression(n) && n.expression.getText() === 'tr'
      if (ts.isJsxText(n) && polish.test(n.text)) missing.push(file + ': ' + n.text.trim())
      if (ts.isStringLiteralLike(n) && (inside || polish.test(n.text)) && !(inside || scenes)) missing.push(file + ': ' + n.text)
      if (ts.isStringLiteralLike(n) && (inside || scenes) && polish.test(n.text) && polish.test(english(n.text))) missing.push('bez tłumaczenia: ' + n.text)
      ts.forEachChild(n, c => walk(c, inside || call))
    }
    walk(src, false)
  }
  assert.deepEqual(missing, [])
})
test('Pluginy z katalogu mają angielskie nazwy i opisy', () => {
  for (const id of fs.readdirSync(path.join(dir, '../plugins'))) {
    const file = path.join(dir, '../plugins', id, 'plugin.json')
    if (!fs.existsSync(file)) continue
    const p = JSON.parse(fs.readFileSync(file, 'utf8'))
    assert.ok(Object.hasOwn(dict, p.description), id); assert.doesNotMatch(english(p.name), polish)
  }
})
test('Wzorce, odstępy, zagnieżdżenia i cudzy tekst', () => {
  assert.equal(english('Usuń '), 'Delete ')
  assert.equal(english('Nie udało się: Brak tagów'), 'Failed: No tags')
  assert.equal(english('w kolejce: 3'), 'queued: 3')
  assert.equal(english('Napisz mi wiersz o łące'), 'Napisz mi wiersz o łące')
  assert.equal(english('constructor'), 'constructor')
  for (const [pl, en] of Object.entries(dict)) assert.equal(pl.split('{}').length, en.split('{}').length, pl)
  assert.deepEqual([pick('auto', 'pl-PL'), pick(null, 'de'), pick('en', 'pl'), pick('pl', 'en-US')], ['pl', 'en', 'en', 'pl'])
})
test('Zmiana języka w oknie: od razu, ze szkicem i bez wyjścia na inną stronę', t => {
  const { spawnSync } = require('node:child_process'), electron = path.join(__dirname, '../node_modules/electron/dist/electron')
  if (!fs.existsSync(path.join(__dirname, '../dist/index.html')) || spawnSync('which', ['xvfb-run']).status) return t.skip('potrzebne dist i xvfb-run')
  const r = spawnSync(path.join(__dirname, 'ukryty.sh'), [electron, path.join(__dirname, 'jezyk-okno.cjs')], { encoding: 'utf8', timeout: 90000 })
  assert.match(r.stdout, /^OKNO OK$/m, r.stdout + r.stderr.slice(-800))
})
test('Wynik pluginu nie jest tłumaczony, a jego etykiety tak', () => {
  const src = fs.readFileSync(path.join(dir, 'lang.ts'), 'utf8').replace(/^import .*$/gm, '')
  const out = {}; new Function('english', 'pick', 'exports', 'globalThis', 'navigator', ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(english, pick, out, { localStorage: { getItem: () => 'en' } }, {})
  const view = out.localPlugins({ installed: [{ id: 'x', view: { blocks: [{ type: 'text', title: 'Ustawienia', text: 'Zapisz\nAnuluj' }, { type: 'note', text: 'Anuluj' }] } }], available: [] }).installed[0].view.blocks
  assert.deepEqual(view, [{ type: 'text', title: 'Settings', text: 'Zapisz\nAnuluj' }, { type: 'note', text: 'Cancel' }])
})
