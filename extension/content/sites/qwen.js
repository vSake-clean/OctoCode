// Adapter chat.qwen.ai. Sprawdzone w DOM bez logowania: pole textarea.message-input-textarea
// (natywny setter dziala), przycisk button.send-button, menu myslenia .qwen-thinking-selector
// (Auto / Thinking / Fast, pojawia sie dopiero po wpisaniu tekstu), plik #filesUpload.
// Z kodu strony (bez wyslania wiadomosci): odpowiedz .chat-response-message z .qwen-markdown,
// stop .chat-prompt-send-button .stop-button, adres czatu /c/<id>.
(() => {
  const THINK = '[class*="thinking"], [class*="reasoning"]';
  const inThink = (el, root) => {
    const t = el.closest(THINK);
    return !!t && root.contains(t);
  };

  window.OCTO_SITE = {
    key: "qwen",
    name: "Qwen",
    home: "https://chat.qwen.ai/",
    chatUrlRe: /^https:\/\/chat\.qwen\.ai\/c\/(?!new-chat|guest|new-branch)[\w-]+(?:[?#].*)?$/,
    rateLimitRe: /too frequent|rate limit|usage limit|reached (the|your) (daily |usage )?limit|limit (has been )?reached/i,
    fileInput: ["#filesUpload", 'input[type="file"]'],
    msgSel: '.chat-response-message, [class*="user-message"]',
    skipSel: THINK + ", .qwen-markdown-code-header-actions",

    isHome: () => /^\/(c\/new-chat)?$/.test(location.pathname),
    findInput: () => OCTO.$(["textarea.message-input-textarea", ".message-input-editor textarea", "textarea"]),
    setText: (el, text) => OCTO.setInput(el, text),
    submit: (el, attempt) =>
      OCTO.submitWith(el, [".chat-prompt-send-button button.send-button", "button.send-button"], attempt),

    // w kazdej odpowiedzi ostatni blok Markdown poza myśleniem
    messageNodes() {
      return OCTO.$$(".chat-response-message").map((r) => {
        const mds = OCTO.$$(".qwen-markdown", r).filter((m) =>
          !m.classList.contains("qwen-markdown-small") && !m.parentElement.closest(".qwen-markdown") && !inThink(m, r));
        return mds[mds.length - 1] || r;
      });
    },

    isGenerating: () => !!OCTO.$([".chat-prompt-send-button .stop-button", "button.stop-button"]),

    async setThinking(on) {
      const box = OCTO.$(".qwen-thinking-selector");
      if (!box) return;
      const want = on ? /^(thinking|my[sś]lenie|思考)$/i : /^(fast|szybk|快速)/i;
      const cur = (box.querySelector('[class*="select-label"]')?.textContent || "").trim();
      if (want.test(cur)) return;
      OCTO.click(box.querySelector('[class*="dropdown-menu-trigger"]') || box);
      await OCTO.sleep(400);
      const menu = OCTO.$$('[role="menu"]').pop();
      const items = menu ? OCTO.$$('[role="menuitem"]', menu) : [];
      // kolejnosc w menu: Auto, Thinking, Fast (napisy zaleza od jezyka strony)
      const item = items.find((i) => want.test(i.textContent.trim())) || (items.length === 3 ? items[on ? 1 : 2] : null);
      if (item) OCTO.click(item);
      else OCTO.escape();
      await OCTO.sleep(300);
    },

    // blok kodu: naglowek z jezykiem + cialo (CodeMirror albo <pre>)
    codeBlock(n) {
      if (!n.classList.contains("qwen-markdown-code")) return null;
      const head = n.querySelector(".qwen-markdown-code-header");
      const lang = head ? (head.innerText || "").trim().split(/\s+/)[0] : "";
      const body = n.querySelector(".cm-content") || n.querySelector("pre") || n.querySelector(".qwen-markdown-code-body") || n;
      return { lang, code: OCTO.codeText(body) };
    },
  };
})();
