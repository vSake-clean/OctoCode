(() => {
  window.OCTO_SITE = {
    key: "gemini", name: "Gemini", home: "https://gemini.google.com/app",
    chatUrlRe: /^https:\/\/gemini\.google\.com\/app\/[\w-]+(?:[?#].*)?$/,
    isHome: () => /^\/(app\/?)?$/.test(location.pathname),
    msgSel: "model-response, user-query",
    skipSel: "model-thoughts, response-footer, .thoughts-container, button",
    fileInput: 'input[type="file"]',
    findInput: () => OCTO.$(['rich-textarea .ql-editor[contenteditable="true"]', 'rich-textarea [contenteditable="true"]', '.text-input-field [role="textbox"]']),
    // Quill w Firefoksie nie przyjmuje wklejenia ze skryptu, ale sledzi zmiany w swoim polu:
    // wstawiamy zwykle akapity z tekstem.
    async setText(el, text) {
      if (!el.matches(".ql-editor")) return OCTO.setInput(el, text);
      el.focus();
      el.replaceChildren(...text.split("\n").map((line) => {
        const p = document.createElement("p");
        if (line) p.textContent = line; else p.append(document.createElement("br"));
        return p;
      }));
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
      await OCTO.sleep(500);
      if (!OCTO.typed(el, text)) await OCTO.setInput(el, text);
    },
    submit: (el, attempt) => OCTO.submitWith(el, ['button.send-button:not(.stop)', 'button[aria-label="Send message"]','button[aria-label^="Wyślij"]'], attempt),
    messageNodes: () => OCTO.$$("model-response").map(n => n.querySelector("message-content") || n),
    probe: ['rich-textarea', '.ql-editor', '[role="textbox"]', 'button.send-button', 'model-response', 'message-content', 'user-query', '.model-response-text'],
    isGenerating: () => !!OCTO.$(['button.stop-button', '.send-button.stop', 'button[aria-label^="Stop"]']),
    continuation: el => OCTO.continuation(el, 'model-response'),
  };
})();
