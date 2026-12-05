// Adapter chat.z.ai. Sprawdzone w DOM bez logowania: pole textarea#chat-input, przycisk
// #send-message-button (nieaktywny przy pustym polu), wybor modelu [id^=model-selector] z suwakiem
// Effort. Z kodu strony: odpowiedz .chat-assistant > #response-content-container, myslenie
// .thinking-chain-container, stop = przycisk aria-label "Stop", adres czatu /c/<id>.
// Przelacznik myslenia widac tylko po zalogowaniu (niezweryfikowany).
(() => {
  window.OCTO_SITE = {
    key: "zai",
    name: "Z.ai",
    home: "https://chat.z.ai/",
    chatUrlRe: /^https:\/\/chat\.z\.ai\/c\/[\w-]+(?:[?#].*)?$/,
    rateLimitRe: /too frequent|rate limit|usage limit|reached (the|your) (daily |usage )?limit|limit (has been )?reached/i,
    fileInput: ['input[type="file"][multiple]', 'input[type="file"]'],
    msgSel: '.chat-assistant, .chat-user, [class*="user-message"]',
    skipSel: '.thinking-chain-container, .thinking-block, details[type], [class*="thinking-chain"]',

    // po zalogowaniu pole moze byc edytorem (Open WebUI: div#chat-input.ProseMirror)
    findInput: () => OCTO.$([
      "textarea#chat-input",
      "#chat-input[contenteditable='true']",
      ".ProseMirror[contenteditable='true']",
      "[contenteditable='true'][role='textbox']",
      "textarea",
    ]),
    setText: (el, text) => OCTO.setInput(el, text),
    submit: (el, attempt) => OCTO.submitWith(el, ["#send-message-button"], attempt),
    messageNodes: () => OCTO.$$(".chat-assistant").map((m) => m.querySelector("#response-content-container") || m),

    // w trakcie generowania przycisk wysylania zastepuje "Stop"
    isGenerating() {
      if (OCTO.$("#send-message-button")) return false;
      const input = OCTO.$("textarea#chat-input");
      return !!OCTO.findButton(/^(stop|zatrzymaj|停止)/i, (input && input.closest("form")) || document);
    },

    // myslenie wl./wyl. jest w wyborze modelu (po zalogowaniu); na szerokim oknie to menu,
    // na waskim panel [role=dialog]. Bez przelacznika nic nie zmieniamy.
    async setThinking(on) {
      const b = OCTO.$('[id^="model-selector"][id$="-button"]');
      if (!b) return;
      OCTO.click(b);
      await OCTO.sleep(500);
      const menu = OCTO.$$('[role="menu"], [role="dialog"][data-state="open"]').filter(OCTO.visible).pop();
      const sw = menu && OCTO.$$('[role="switch"], [role="checkbox"], [role="menuitemcheckbox"]', menu)
        .find((s) => /think|my[sś]l|思考|reason/i.test(OCTO.label(s) + " " + ((s.parentElement || s).innerText || "")));
      if (sw && OCTO.isOn(sw) !== on) {
        OCTO.click(sw);
        await OCTO.sleep(300);
      }
      OCTO.escape();
      await OCTO.sleep(200);
    },
  };
})();
