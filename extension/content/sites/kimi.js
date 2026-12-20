// Adapter Kimi (www.kimi.com, ta sama aplikacja pod www.kimi.ai). Sprawdzone w DOM bez logowania:
// pole to edytor Lexical .chat-input-editor (wklejanie przez paste dziala i zachowuje nowe linie,
// insertText gubi \n; czyszczenie przez beforeinput), przycisk .send-button-container (klasa
// disabled przy pustym polu), plik input.hidden-input. Z kodu strony: odpowiedz
// .chat-content-item-assistant (bez .awaiting-assistant-item), myslenie .thinking-container,
// kod .segment-code (.segment-code-lang), limit .segment-429-tip, adres czatu /chat/<id>.
(() => {
  window.OCTO_SITE = {
    key: "kimi",
    name: "Kimi",
    home: "https://www.kimi.com/",
    chatUrlRe: /^https:\/\/(?:www\.)?kimi\.(?:com|ai)\/chat\/[\w-]+(?:[?#].*)?$/,
    rateLimitRe: /过于频繁|请求太多|too frequent|rate limit|usage limit|reached (the|your) (daily |usage )?limit/i,
    fileInput: ['input.hidden-input[type="file"]', 'input[type="file"]'],
    msgSel: ".chat-content-item",
    skipSel: ".thinking-container, .toolcall-container, .segment-assistant-actions, .segment-feedback, .segment-avatar, .segment-generate-tip",

    findInput: () => OCTO.$([".chat-input-editor[contenteditable='true']", "[contenteditable='true'][role='textbox']", "textarea"]),
    setText: (el, text) => OCTO.setInput(el, text),
    submit: (el, attempt) => OCTO.submitWith(el, [".send-button-container"], attempt),
    messageNodes: () =>
      OCTO.$$(".chat-content-item-assistant:not(.awaiting-assistant-item)").map((m) => m.querySelector(".segment-content") || m),

    probe: [".chat-input-editor", "[contenteditable='true']", "textarea", ".send-button-container", ".send-button-container.disabled",
      ".chat-content-item", ".chat-content-item-user", ".chat-content-item-assistant", ".segment-content", ".login-modal-next-mask", "[class*='login']"],

    isGenerating: () => !!document.querySelector([
      ".chat-content-item-assistant.awaiting-assistant-item",
      ".segment-pending-loading",
      ".send-button-container.stop",
      ".send-button-container [class*='stop']",
    ].join(", ")),

    // niezalogowany: wyslanie otwiera okno logowania (.login-modal-next-mask, sprawdzone w DOM)
    loginWall: () => OCTO.visible(document.querySelector(".login-modal-next-mask, [class*='login-modal'][class*='mask']")),

    // komunikat o limicie jest segmentem czatu: liczy sie tylko w ostatniej odpowiedzi
    rateLimited() {
      const items = OCTO.$$(".chat-content-item-assistant");
      const last = items[items.length - 1];
      return !!(last && last.querySelector(".segment-429-tip"));
    },

    async setThinking(on) {
      OCTO.toggleByText(/^(thinking|think|思考|长思考|深度思考)$/i, on);
      await OCTO.sleep(200);
    },

    codeBlock(n) {
      if (!n.classList.contains("segment-code")) return null;
      const lang = (n.querySelector(".segment-code-lang")?.textContent || "").trim();
      const body = n.querySelector(".segment-code-content") || n.querySelector("pre") || n;
      return { lang, code: OCTO.codeText(body) };
    },
  };
})();
