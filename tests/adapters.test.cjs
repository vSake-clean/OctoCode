const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const manifest = require('../extension/manifest.json')
const read = name => fs.readFileSync('extension/' + name, 'utf8')
const samples = {
  deepseek: ['https://chat.deepseek.com/a/chat/s/abc', 'textarea#chat-input', '.ds-markdown'],
  qwen: ['https://chat.qwen.ai/c/abc', 'textarea.message-input-textarea', '.chat-response-message'],
  zai: ['https://chat.z.ai/c/abc', 'textarea#chat-input', '.chat-assistant'],
  chatgpt: ['https://chatgpt.com/c/abc', '#prompt-textarea', '[data-message-author-role="assistant"]'],
  kimi: ['https://www.kimi.com/chat/abc', '.chat-input-editor[contenteditable=\'true\']', '.chat-content-item-assistant:not(.awaiting-assistant-item)'],
  claude: ['https://claude.ai/chat/abc', '.ProseMirror[contenteditable="true"]', '[data-is-streaming]'],
  gemini: ['https://gemini.google.com/app/abc', 'rich-textarea .ql-editor[contenteditable="true"]', 'model-response']
}
const fake = () => ({
  isConnected: true, innerText: '', className: '', getAttribute: () => null, getClientRects: () => [1],
  closest: () => null, querySelector: () => null, querySelectorAll: () => [], matches: () => false, childNodes: [], parentElement: { closest: () => null }
})
function adapter(key) {
  const [url, inputSel, outSel] = samples[key]
  const entry = manifest.content_scripts.find(x => x.js[0] === 'content/sites/' + key + '.js')
  assert.ok(entry.matches.includes(new URL(url).origin + '/*'))
  const input = fake(), answer = fake()
  answer.innerText = 'Odpowiedź'
  const document = {
    readyState: 'loading', body: { appendChild() { } }, createElement: () => ({ style: {} }),
    querySelectorAll: sel => sel === inputSel ? [input] : sel === outSel ? [answer] : [], querySelector: () => null
  }
  const scope = {
    document, location: new URL(url), URL, setTimeout: () => 0, getComputedStyle: () => ({ visibility: 'visible' }),
    KeyboardEvent: class { constructor(type, o) { Object.assign(this, { type }, o) } }
  }
  scope.window = scope
  vm.createContext(scope)
  for (const name of entry.js) vm.runInContext(read(name), scope)
  return { input, answer, A: scope.OCTO_SITE, helpers: scope.OCTO, url }
}
for (const k of Object.keys(samples)) test(k + ' · pole, Enter, odpowiedź, adres sesji', () => {
  const { input, answer, A, helpers, url } = adapter(k)
  assert.equal(A.key, k)
  assert.ok(A.chatUrlRe.test(url))
  assert.ok(!A.chatUrlRe.test('https://example.org/c/abc'))
  assert.equal(A.findInput(), input)
  let pressed
  input.dispatchEvent = e => { pressed = e.key }
  A.submit(input, 1)
  assert.equal(pressed, 'Enter')
  assert.equal(A.messageNodes().at(-1), answer)
  assert.equal(helpers.toMarkdown(answer), 'Odpowiedź')
  assert.ok(!A.isGenerating())
})
for (const k of ['deepseek', 'claude', 'gemini']) test(k + ' · Continue tylko przy odpowiedzi', () => {
  const { answer, A } = adapter(k)
  const button = { ...fake(), matches: () => true, innerText: 'Continue' }
  answer.querySelectorAll = () => [button]
  assert.equal(A.continuation(answer), button)
  button.innerText = 'Continue with Google'
  assert.equal(A.continuation(answer), undefined)
  button.innerText = 'Kontynuuj generowanie'
  button.closest = s => s.includes('dialog') ? {} : null
  assert.equal(A.continuation(answer), undefined)
  button.closest = () => null
  button.disabled = true
  assert.equal(A.continuation(answer), undefined)
  button.disabled = false
  assert.equal(A.continuation(answer), button)
})
test('qwen · blok kodu bez numerów wierszy i bez ucinania', () => {
  const { A } = adapter('qwen')
  const block = extra => ({ ...fake(), classList: { contains: c => c === 'qwen-markdown-code' }, ...extra })
  const code = Array.from({ length: 70 }, (_, i) => 'echo ' + (i + 1)).join('\n')
  const own = (o, sel) => o[sel] || null
  // pełne źródło ze składnika strony
  const full = block({ __reactFiber$x: { memoizedProps: {}, return: { memoizedProps: { token: { lang: 'bash', text: code } }, return: null } } })
  assert.equal(A.codeBlock(full).code, code)
  assert.equal(A.codeBlock(full).lang, 'bash')
  // zapas: wiersze Monaco w kolejności położenia, nie w kolejności DOM
  const monaco = (rows, height) => {
    const lines = rows.map(([top, textContent]) => ({ style: { top: top + 'px', height: '20px' }, textContent }))
    const layer = { style: { height: height + 'px' }, querySelectorAll: () => lines }
    return block({ querySelector: sel => own({ '.qwen-markdown-code-header': { innerText: 'bash\nCopy' }, '.view-lines': layer }, sel) })
  }
  const ok = A.codeBlock(monaco([[20, 'cat\u00a0b'], [0, 'cat a']], 40))
  assert.equal(ok.lang + '|' + ok.code, 'bash|cat a\ncat b')
  // narysowana tylko część skryptu: nie może zostać uruchomiona jako bash
  assert.equal(A.codeBlock(monaco([[0, 'cat a'], [20, 'cat b']], 1400)).lang, 'text')
  assert.equal(A.codeBlock(monaco([[200, 'cat a'], [220, 'cat b']], 40)).lang, 'text')
})
test('claude · bez nagłówka czytnika ekranu i godziny pod odpowiedzią', () => {
  const { A } = adapter('claude')
  assert.equal(A.clean('### Claude responded: Wyszło 100.\n\nWyszło 100.\n\njust now7:28 AM'), 'Wyszło 100.')
  assert.equal(A.clean('Spotkanie jest o 7:28 i trwa godzinę.'), 'Spotkanie jest o 7:28 i trwa godzinę.')
  assert.equal(A.clean('Gotowe.\n\n```bash\nls\n```'), 'Gotowe.\n\n```bash\nls\n```')
})
test('edytor z formatowaniem · tekst uznany za wpisany, gdy brakuje tylko znaków Markdown', () => {
  const { helpers } = adapter('gemini')
  const el = text => ({ ...fake(), tagName: 'DIV', innerText: text })
  assert.ok(helpers.typed(el('Zasady\nraz\ndwa'), '# Zasady\n- raz\n- dwa'))
  assert.ok(!helpers.typed(el('raz'), '- raz\n- dwa'))
  assert.ok(!helpers.typed(el(''), '- '))
})
test('tło · karta pokazana na czas wysyłki, po kolei, z powrotem do karty użytkownika', async () => {
  let active = 1, listener, removed; const log = []
  const browser = {
    tabs: { onRemoved: { addListener: f => { removed = f } }, get: async id => ({ id, windowId: 7, active: id === active }),
      query: async () => [{ id: active }], update: async id => { active = id; log.push(id) }, create: async () => ({ id: 99 }), remove: async () => { } },
    runtime: { onMessage: { addListener: f => { listener = f } } }
  }
  const scope = { browser, URL, setTimeout: () => 0, clearTimeout() { }, fetch: () => new Promise(() => { }) }
  vm.createContext(scope); vm.runInContext(read('background.js'), scope)
  const send = (id, path) => listener({ site: 'zai', path }, { tab: { id }, url: 'https://chat.z.ai/' })
  await send(2, '/__show'); let second = false; const wait = send(3, '/__show').then(() => { second = true })
  await new Promise(setImmediate); assert.equal(active, 2); assert.equal(second, false)
  await send(2, '/__hide'); await wait; assert.deepEqual(log, [2, 1, 3])
  active = 5; await send(3, '/__hide'); assert.equal(active, 5)
  await send(4, '/__show'); removed(4); await new Promise(setImmediate); await send(6, '/__show'); assert.equal(active, 6)
})
test('tło · milcząca karta jest odświeżana, żywa i świeża nie', async () => {
  let time = 1e6, reply, listener; const reloaded = [], created = []
  const browser = {
    tabs: { onRemoved: { addListener() { } }, create: async o => { created.push(o.url); return { id: 40 } }, reload: async id => { reloaded.push(id) } },
    runtime: { onMessage: { addListener: f => { listener = f } } }
  }
  const scope = { browser, URL, Date: { now: () => time }, setTimeout: f => { setImmediate(f) }, clearTimeout() { }, fetch: () => new Promise(r => { reply = () => r({ json: async () => ({ spawn: ['zai:c2'], urls: {} }) }) }) }
  vm.createContext(scope); vm.runInContext(read('background.js'), scope)
  const ask = async () => { reply(); for (let i = 0; i < 6; i++) await new Promise(setImmediate) }
  await ask(); assert.deepEqual(created, ['https://chat.z.ai/'])
  time += 30000; await ask(); assert.deepEqual(reloaded, [])
  void listener({ site: 'zai', path: '/__close-nieznana' }, { tab: { id: 40 }, url: 'https://chat.z.ai/' })
  time += 40000; await ask(); assert.deepEqual(reloaded, [])
  time += 10000; await ask(); assert.deepEqual(reloaded, [40]); await ask(); assert.deepEqual(reloaded, [40])
  assert.equal(created.length, 1)
})
test('chatgpt · bez etykiety nadawcy, ale z nazwą w zdaniu', () => {
  const { A } = adapter('chatgpt')
  assert.equal(A.clean('ChatGPT\n\nWyszło 100.'), 'Wyszło 100.')
  assert.equal(A.clean('ChatGPT said:\nWyszło 100.'), 'Wyszło 100.')
  assert.equal(A.clean('###### ChatGPT said:\n\nChatGPT\n\n300'), '300')
  assert.equal(A.clean('ChatGPT to model językowy.'), 'ChatGPT to model językowy.')
})
test('nasz dymek rozpoznany mimo napisów strony, cudzy tekst nie', () => {
  const { helpers, A } = adapter('chatgpt')
  const sent = '[WYNIK]\n```\n$ awk {s+=$1} liczby.txt\n100\n```\nKontynuuj zadanie użytkownika.'
  assert.ok(helpers.isMine('[WYNIK]\n$ awk {s+=$1} liczby.txt\n100\nKopiuj\nKontynuuj zadanie użytkownika.', sent))
  assert.ok(helpers.isMine('kot', 'kot')); assert.ok(!helpers.isMine('kotlet', 'kot'))
  assert.ok(!helpers.isMine('Suma liczb z pliku wynosi 100 i jest zapisana.', sent)); assert.ok(!helpers.isMine('[WYNIK]', sent))
  assert.equal(A.clean('ChatGPT odpowiada'), '')
})
test('załącznik · obraz nie trafia do pola na dokumenty', () => {
  const { accepts } = adapter('gemini').helpers, png = { name: 'Obraz.PNG', mime: 'image/png' }
  assert.ok(!accepts('.txt,.pdf,.docx', png)); assert.ok(accepts('image/*,video/*', png)); assert.ok(accepts('.png,.jpg', png)); assert.ok(accepts('', png)); assert.ok(accepts('image/png', png))
  assert.ok(accepts('.txt, .pdf', { name: 'a.pdf', mime: 'application/pdf' })); assert.ok(!accepts('image/*', { name: 'a.pdf', mime: 'application/pdf' }))
})
test('blok zlecenia · silnik po spacji zostaje w nagłówku, śmieci nie', () => {
  const { helpers } = adapter('zai')
  assert.equal(helpers.fenceCode('subagent deepseek', 'zadanie'), '```subagent deepseek\nzadanie\n```')
  assert.equal(helpers.fenceCode('ask opencode/big-pickle', 'x'), '```ask opencode/big-pickle\nx\n```')
  assert.equal(helpers.orderOf('subagent hljs'), 'subagent'); assert.equal(helpers.orderOf('ask me anything'), ''); assert.equal(helpers.orderOf('bash'), '')
  assert.equal(helpers.fenceCode('bash', 'ls'), '```bash\nls\n```'); assert.equal(helpers.fenceCode('zły język; rm', 'x'), '```\nx\n```')
  // nagłówek z paska bloku, tak jak rysuje go strona
  const pre = { ...fake(), tagName: 'PRE', nodeType: 1, innerText: 'subagent deepseek\nile to 17 razy 3?', classList: { contains: () => false } }
  assert.equal(helpers.toMarkdown({ childNodes: [pre] }), '```subagent deepseek\nile to 17 razy 3?\n```')
})
test('DeepSeek · koniec odpowiedzi poznajemy po pasku przycisków za treścią', () => {
  const { A: site, helpers } = adapter('deepseek')
  const button = (after, inside) => ({ closest: s => inside && s.includes('.ds-markdown') ? {} : null, after })
  const answer = list => { const box = { querySelectorAll: () => list }; return { closest: s => s.startsWith('[data-virtual') ? box : null, compareDocumentPosition: b => b.after ? 4 : 2 } }
  assert.equal(site.finished(answer([])), false)
  assert.equal(site.finished(answer([button(false), button(true, true)])), false, 'nagłówek myślenia i kopiowanie kodu to nie koniec')
  assert.equal(site.finished(answer([button(true)])), true)
  assert.equal(site.finished({ closest: () => null }), null)
  const cut = '```bash\ncat\n```'
  assert.ok(helpers.settleMs(cut, false, false, true) >= 90000); assert.ok(helpers.settleMs(cut, false, false, false) >= 25000)
  assert.ok(helpers.settleMs(cut, false, true) < 3500); assert.equal(helpers.settleMs(cut, false), 8000); assert.equal(helpers.settleMs('tekst', false), 3500)
})
