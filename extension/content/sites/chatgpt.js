// Adapter chatgpt.com. Sprawdzone w DOM bez logowania (nowy interfejs "octane"): formularz
// form[data-mobile-composer] ze zwyklym textarea[data-mobile-composer-prompt], przycisk
// [data-composer-submit] (w trakcie generowania ma data-stop-generating), myslenie wlaczone =
// data-thinking-selected na formularzu. Z kodu strony: odpowiedz [data-message-role="assistant"]
// z [data-assistant-markdown], data-message-streaming w trakcie pisania.
// Fallbacki dla starszego interfejsu (po zalogowaniu moze byc inny): #prompt-textarea
// (ProseMirror), [data-testid=send-button|stop-button], [data-message-author-role=assistant] .markdown.
(() => {
  const THINK_RE = /^(think|thinking|think longer|my[sś]lenie|pomy[sś]l d[lł]u[zż]ej)$/i;
  const first = (e) => (e.innerText || "").trim().split("\n")[0].trim();

  window.OCTO_SITE = {
    key: "chatgpt",
    name: "ChatGPT",
    home: "https://chatgpt.com/",
    chatUrlRe: /^https:\/\/chatgpt\.com\/(?:g\/[\w-]+\/)?c\/[\w-]+(?:[?#].*)?$/,
    rateLimitRe: /you['’]ve (reached|hit) (our|your)|limit of messages|usage (cap|limit)|rate limit|too frequent|osi[aą]gn\S* limit|przekroczono limit/i,
    fileInput: ["#octane-mobile-composer-files-input", 'input[type="file"]:not([accept^="image"])', 'input[type="file"]'],
    msgSel: "[data-message-role], [data-message-author-role]",
    skipSel: "[data-assistant-reasoning-summary], [data-assistant-message-actions], [data-message-content-controls], [data-assistant-reasoning-active]",

    findInput: () => OCTO.$([
      "[data-octane-lexical-root][contenteditable='true']",
      "textarea[data-mobile-composer-prompt]",
      "#prompt-textarea",
      ".ProseMirror[contenteditable='true']",
      "[contenteditable='true'][role='textbox']",
      "textarea[name='prompt']",
      "textarea",
    ]),
    setText: (el, text) => OCTO.setInput(el, text),
    // prawdziwy <button type=submit> w formularzu: el.click() wysyla formularz
    submit(el, attempt) {
      const b = OCTO.$([
        "[data-composer-submit]:not([data-stop-generating])",
        "[data-testid='send-button']",
        "#composer-submit-button",
      ]);
      if (b && !OCTO.disabled(b) && attempt % 2 === 0) b.click();
      else OCTO.pressEnter(el);
    },

    // Interfejs octane trzyma ukryte kopie rozmowy (szablon, odzysk); core bierze tylko widoczne.
    messageNodes() {
      for (const sel of ['[data-message-role="assistant"]:not([data-assistant-revoked])', '[data-message-author-role="assistant"]', '[data-turn="assistant"]']) {
        const ms = OCTO.$$(sel).filter((m) => OCTO.visible(m) && !m.parentElement?.closest(sel));
        if (ms.length) return ms.map((m) => m.querySelector("[data-assistant-markdown], .markdown") || m);
      }
      // uklad dla zalogowanych nie ma zadnego z tych znacznikow
      return OCTO.answerAfterSent().map((m) => {
        const mds = OCTO.$$(".markdown, .prose, [class*='markdown']", m).filter((x) => OCTO.visible(x));
        return mds[mds.length - 1] || m;
      });
    },
    clean: (md) => md.replace(/^\s*(?:(?:#{1,6} )?(?:ChatGPT (?:said|powiedzia[lł]|odpowiada|is responding|is thinking|my[sś]li)|Powiedzia[lł]\S* ChatGPT|ChatGPT(?=[ \t]*:?[ \t]*(?:\n|$))):?[ \t]*(?:\n+|$))+/i, "").trim(),
    probe: ['[data-message-role="assistant"]', '[data-message-role="user"]', "[data-assistant-markdown]", '[data-message-author-role="assistant"]',
      '[data-turn="assistant"]', ".markdown", "[data-message-streaming]", "[data-conversation-transcript]", "[data-composer-submit]", "#prompt-textarea", "iframe"],

    isGenerating: () => !!document.querySelector([
      "[data-composer-submit][data-stop-generating]",
      "[data-message-role='assistant'][data-message-streaming]",
      "[data-assistant-reasoning-active]",
      "[data-testid='stop-button']",
      "main button[aria-label^='Stop ' i]",
      "main button[aria-label^='Zatrzymaj' i]",
    ].join(", ")),

    // best-effort: "Myślenie" to pozycja menu "+" przy polu; wybrana pokazuje sie jako
    // pigulka z przyciskiem "kliknij, aby usunac"
    async setThinking(on) {
      const form = document.querySelector("form[data-mobile-composer]");
      if (form) {
        if (form.hasAttribute("data-thinking-selected") === on) return;
        if (!on) {
          const x = OCTO.findButton(/(think|my[sś]l).*(usu|remove|kliknij|click)/i, form);
          if (x) OCTO.click(x);
          return;
        }
      }
      if (OCTO.toggleByText(THINK_RE, on)) return;
      if (!on) return;
      const plus = OCTO.$(["[data-testid='composer-plus-btn']"]) ||
        OCTO.findButton(/^(add files|dodaj pliki|attach|za[lł][aą]cz)/i, form || document);
      if (!plus) return;
      OCTO.click(plus);
      await OCTO.sleep(500);
      const item = OCTO.$$('[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], dialog[open] button')
        .find((e) => OCTO.visible(e) && THINK_RE.test(first(e)));
      if (item) OCTO.click(item);
      else OCTO.escape();
      await OCTO.sleep(300);
    },
  };
})();
