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
