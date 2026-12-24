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
