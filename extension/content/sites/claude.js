(() => {
  window.OCTO_SITE = {
    key: "claude", name: "Claude", home: "https://claude.ai/new",
    chatUrlRe: /^https:\/\/claude\.ai\/chat\/[\w-]+(?:[?#].*)?$/,
    isHome: () => /^\/(?:new)?\/?$/.test(location.pathname),
    msgSel: '.font-claude-response, [data-is-streaming], [data-testid="user-message"]',
    skipSel: '[data-testid="action-bar"], [data-testid="thinking-block"], button',
    fileInput: 'input[type="file"]',
    findInput: () => OCTO.$(['[data-testid="chat-input"][contenteditable="true"]', '.ProseMirror[contenteditable="true"]', 'fieldset [contenteditable="true"]']),
    submit: (el, attempt) => OCTO.submitWith(el, ['[data-testid="send-button"]','button[aria-label="Send message"]','button[aria-label^="Wyślij"]'], attempt),
    messageNodes() {
      const blocks = OCTO.$$('[data-is-streaming]').filter(n => !n.closest('[data-testid="user-message"]'));
      return blocks.length ? blocks : OCTO.$$('.font-claude-response');
    },
    probe: ['[data-testid="chat-input"]', '.ProseMirror', 'fieldset [contenteditable="true"]', '[data-testid="send-button"]', 'button[aria-label*="Send"]',
      '[data-is-streaming]', '.font-claude-response', '[data-testid="user-message"]', '.font-claude-message'],
    isGenerating: () => !!OCTO.$(['[data-is-streaming="true"]','[data-testid="stop-button"]','button[aria-label^="Stop"]']),
    continuation: el => OCTO.continuation(el, '[data-is-streaming],.font-claude-response'),
  };
})();
