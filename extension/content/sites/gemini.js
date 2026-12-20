(() => {
  window.OCTO_SITE = {
    key: "gemini", name: "Gemini", home: "https://gemini.google.com/app",
    chatUrlRe: /^https:\/\/gemini\.google\.com\/app\/[\w-]+(?:[?#].*)?$/,
    isHome: () => /^\/(app\/?)?$/.test(location.pathname),
    msgSel: "model-response, user-query",
    skipSel: "model-thoughts, response-footer, .thoughts-container, button",
    fileInput: 'input[type="file"]',
    findInput: () => OCTO.$(['rich-textarea .ql-editor[contenteditable="true"]', 'rich-textarea [contenteditable="true"]', '.text-input-field [role="textbox"]']),
    submit: (el, attempt) => OCTO.submitWith(el, ['button.send-button:not(.stop)', 'button[aria-label="Send message"]','button[aria-label^="Wyślij"]'], attempt),
    messageNodes: () => OCTO.$$("model-response").map(n => n.querySelector("message-content") || n),
    probe: ['rich-textarea', '.ql-editor', '[role="textbox"]', 'button.send-button', 'model-response', 'message-content', 'user-query', '.model-response-text'],
    isGenerating: () => !!OCTO.$(['button.stop-button', '.send-button.stop', 'button[aria-label^="Stop"]']),
    continuation: el => OCTO.continuation(el, 'model-response'),
  };
})();
