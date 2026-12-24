// Adapter chat.deepseek.com. Pole (textarea), Enter i .ds-markdown pochodza z v0.10 (sprawdzone
// w praktyce). Blok myslenia (.ds-think-content) i przelacznik DeepThink (.ds-toggle-button,
// aria-pressed) wziete z kodu strony; czat wymaga logowania, wiec na zywo niezweryfikowane.
(() => {
  // odpowiedzi modelu bez tresci myslenia DeepThink
  const answers = (root) =>
    OCTO.$$(".ds-markdown", root).filter((m) => !m.closest(".ds-think-content") && !m.parentElement.closest(".ds-markdown"));

  window.OCTO_SITE = {
    key: "deepseek",
    name: "DeepSeek",
    home: "https://chat.deepseek.com/",
    chatUrlRe: /^https:\/\/chat\.deepseek\.com\/a\/chat\/s\/[\w-]+(?:[?#].*)?$/,
    rateLimitRe: /messages? too frequent|operation too frequent|too many requests/i,
    fileInput: 'input[type="file"]',
    msgSel: ".ds-markdown",
    skipSel: ".ds-think-content",

    findInput: () => OCTO.$(["textarea#chat-input", "textarea"]) || document.querySelector("textarea"),
    setText: (el, text) => OCTO.setTextarea(el, text),
    submit: (el) => OCTO.pressEnter(el),
    messageNodes: () => answers(),

    // DeepSeek nie ma pewnego znacznika "generuje"; widac tylko trwajace myslenie DeepThink:
    // ostatnia wiadomosc ma blok myslenia, a jeszcze nie ma odpowiedzi.
    continuation: el => OCTO.continuation(el, ".ds-message"),
    isGenerating() {
      if (OCTO.$(['button[aria-label^="Stop"]', '[role="button"][aria-label^="Zatrzymaj"]'])) return true;
      const msgs = OCTO.$$(".ds-message");
      const last = msgs[msgs.length - 1];
      if (!last || !last.querySelector(".ds-think-content")) return false;
      return answers(last).length === 0;
    },

    // Pasek pod odpowiedzia (kopiuj, ponow, ocena) strona rysuje dopiero, gdy status wiadomosci
    // przestaje byc "w trakcie" (useShowAssistantActions w jej kodzie). Szukamy przyciskow za trescia.
    finished(el) {
      const msg = el.closest(".ds-message");
      const box = el.closest("[data-virtual-list-item-key]") || (msg && msg.parentElement);
      if (!box) return null;
      return OCTO.$$('button, [role="button"]', box).some((b) =>
        !b.closest(".ds-markdown, .ds-think-content") && !!(el.compareDocumentPosition(b) & 4));
    },

    async setThinking(on) {
      const b = OCTO.$$(".ds-toggle-button").find((e) => /deep\s*think|深度思考|my[sś]l/i.test(e.innerText || ""));
      if (b && OCTO.isOn(b) !== on) {
        OCTO.click(b);
        await OCTO.sleep(300);
      }
    },

    // blok kodu z naglowkiem jezyka; bez naglowka zostaje domyslna logika z v0.10
    codeBlock(n) {
      if (!n.classList.contains("md-code-block")) return null;
      const pre = n.querySelector("pre");
      const lang = (n.querySelector(".md-code-block-infostring")?.textContent || "").trim();
      return pre && lang ? { lang, code: pre.innerText } : null;
    },
  };
})();
