/* NOCTERRA Chapter Manuscript Editor
 * Isolated toolbar module. It only enhances #chapter-rte-canvas and leaves
 * synopsis formatting and chapter persistence owned by the main application.
 */
(() => {
  "use strict";

  const CANVAS_ID = "chapter-rte-canvas";
  const TOOLBAR_ID = "chapter-manuscript-toolbar";
  const COLORS = [
    ["#F0EDF4", "Putih"], ["#FF8585", "Merah"], ["#FBBF24", "Emas"],
    ["#83BFFF", "Biru"], ["#86EFAC", "Hijau"], ["#C4C1CA", "Abu"]
  ];
  const HIGHLIGHTS = [
    ["#FEF08A", "Kuning"], ["#FECACA", "Merah muda"],
    ["#BAE6FD", "Biru"], ["#BBF7D0", "Hijau"]
  ];

  let canvas = null;
  let toolbar = null;
  let savedRange = null;
  let imageInput = null;

  const button = (label, title, action, extra = "") =>
    `<button type="button" data-editor-action="${action}" title="${title}" aria-label="${title}" class="chapter-tool-btn ${extra}">${label}</button>`;

  function buildToolbar() {
    if (document.getElementById(TOOLBAR_ID)) return;
    toolbar = document.createElement("div");
    toolbar.id = TOOLBAR_ID;
    toolbar.className = "chapter-manuscript-toolbar";
    toolbar.setAttribute("role", "toolbar");
    toolbar.setAttribute("aria-label", "Peralatan editor naskah");
    toolbar.innerHTML = `
      <div class="chapter-tool-group">
        ${button("<b>B</b>", "Tebal", "bold")}
        ${button("<i>I</i>", "Miring", "italic")}
        ${button("<u>U</u>", "Garis bawah", "underline")}
        ${button("<s>S</s>", "Coret", "strikeThrough")}
        ${button("Tx", "Hapus format", "removeFormat")}
      </div>
      <div class="chapter-tool-group">
        ${button("A", "Warna teks", "text-color", "chapter-tool-color")}
        ${button("▰", "Warna sorotan", "highlight", "chapter-tool-highlight")}
        ${button("H1", "Judul bagian", "format-h2")}
        ${button("¶", "Paragraf normal", "format-p")}
      </div>
      <div class="chapter-tool-group">
        ${button("☰", "Rata kiri", "justifyLeft")}
        ${button("≡", "Rata tengah", "justifyCenter")}
        ${button("☷", "Rata kanan", "justifyRight")}
        ${button("☷", "Rata penuh", "justifyFull")}
      </div>
      <div class="chapter-tool-group">
        ${button("• List", "Daftar berpoin", "insertUnorderedList")}
        ${button("1. List", "Daftar bernomor", "insertOrderedList")}
        ${button("❝", "Kutipan", "blockquote")}
        ${button("Kotak", "Kotak catatan", "plain-box")}
        ${button("Penting", "Kotak sistem", "system-box")}
      </div>
      <div class="chapter-tool-group">
        ${button("＋ Gambar", "Sisipkan gambar", "image")}
        ${button("↶", "Urungkan", "undo")}
        ${button("↷", "Ulangi", "redo")}
      </div>
      <div class="chapter-tool-palette" data-palette="text" hidden>
        <span>Warna teks</span>${COLORS.map(([c,n]) => `<button type="button" data-color="${c}" data-color-mode="text" title="${n}" style="--swatch:${c}"></button>`).join("")}
      </div>
      <div class="chapter-tool-palette" data-palette="highlight" hidden>
        <span>Sorotan</span>${HIGHLIGHTS.map(([c,n]) => `<button type="button" data-color="${c}" data-color-mode="highlight" title="${n}" style="--swatch:${c}"></button>`).join("")}
      </div>`;
    const style = document.createElement("style");
    style.id = "chapter-manuscript-toolbar-style";
    style.textContent = `
      #${TOOLBAR_ID}{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:8px;margin:0 0 9px;border:1px solid var(--border-strong);border-radius:12px;background:var(--bg-surface);position:sticky;top:8px;z-index:30;box-shadow:0 5px 18px rgba(0,0,0,.22)}
      #${TOOLBAR_ID} .chapter-tool-group{display:flex;align-items:center;flex-wrap:wrap;gap:4px;padding-right:6px;border-right:1px solid var(--border-subtle)}
      #${TOOLBAR_ID} .chapter-tool-group:last-of-type{border-right:0}
      #${TOOLBAR_ID} .chapter-tool-btn{min-height:32px;min-width:32px;padding:5px 8px;border:1px solid var(--border-subtle);border-radius:7px;background:var(--bg-primary);color:var(--text-primary);font:600 11px var(--font-sans);cursor:pointer}
      #${TOOLBAR_ID} .chapter-tool-btn:active{background:var(--accent-soft);border-color:var(--accent-primary)}
      #${TOOLBAR_ID} .chapter-tool-palette{display:flex;align-items:center;gap:7px;flex-wrap:wrap;width:100%;padding:5px 2px 1px;color:var(--text-secondary);font-size:10px}
      #${TOOLBAR_ID} .chapter-tool-palette[hidden]{display:none}
      #${TOOLBAR_ID} .chapter-tool-palette button{width:23px;height:23px;border-radius:50%;border:2px solid rgba(255,255,255,.35);background:var(--swatch);cursor:pointer}
      #${CANVAS_ID} img{max-width:100%;height:auto}
      #${CANVAS_ID} blockquote{margin:12px 0;padding:9px 13px;border-left:3px solid var(--accent-primary);background:var(--bg-elevated);color:var(--text-secondary)}
      #${CANVAS_ID} .kotak-biasa,#${CANVAS_ID} .kotak-sistem{margin:12px 0;padding:12px;border:1px solid var(--border-strong);border-radius:9px;background:var(--bg-elevated)}
      #${CANVAS_ID} .kotak-sistem{border-left:4px solid var(--accent-primary)}
      @media(max-width:520px){#${TOOLBAR_ID}{top:4px;gap:5px;padding:6px}#${TOOLBAR_ID} .chapter-tool-group{gap:3px;padding-right:4px}#${TOOLBAR_ID} .chapter-tool-btn{min-height:34px;padding:6px 7px}}
    `;
    document.head.appendChild(style);
    imageInput = document.createElement("input");
    imageInput.type = "file";
    imageInput.accept = "image/*";
    imageInput.hidden = true;
    imageInput.addEventListener("change", insertSelectedImage);
    toolbar.appendChild(imageInput);
    toolbar.addEventListener("mousedown", event => {
      if (event.target.closest("button")) event.preventDefault();
    });
    toolbar.addEventListener("click", onToolbarClick);
  }

  function attach() {
    const nextCanvas = document.getElementById(CANVAS_ID);
    if (!nextCanvas || nextCanvas === canvas) return;
    canvas = nextCanvas;
    buildToolbar();
    canvas.parentNode.insertBefore(toolbar, canvas);
    canvas.addEventListener("keyup", saveSelection);
    canvas.addEventListener("mouseup", saveSelection);
    canvas.addEventListener("touchend", saveSelection, { passive: true });
    canvas.addEventListener("focus", () => toolbar.classList.add("is-active"));
    canvas.addEventListener("input", saveSelection);
    toolbar.classList.remove("is-active");
  }

  function saveSelection() {
    if (!canvas) return;
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (canvas.contains(range.commonAncestorContainer)) savedRange = range.cloneRange();
  }

  function restoreSelection() {
    if (!canvas || !savedRange) return false;
    try {
      canvas.focus({ preventScroll: true });
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(savedRange);
      return true;
    } catch (_) { return false; }
  }

  function runCommand(command, value = null) {
    if (!restoreSelection()) {
      canvas?.focus();
    }
    try {
      document.execCommand("styleWithCSS", false, true);
      document.execCommand(command, false, value);
      saveSelection();
    } catch (error) {
      console.warn("Chapter editor command failed:", command, error);
    }
  }

  function insertHtml(html) {
    restoreSelection();
    runCommand("insertHTML", html);
  }

  function onToolbarClick(event) {
    const colorButton = event.target.closest("[data-color]");
    if (colorButton) {
      const mode = colorButton.dataset.colorMode;
      runCommand(mode === "text" ? "foreColor" : "hiliteColor", colorButton.dataset.color);
      toolbar.querySelectorAll(".chapter-tool-palette").forEach(p => p.hidden = true);
      return;
    }
    const actionButton = event.target.closest("[data-editor-action]");
    if (!actionButton) return;
    const action = actionButton.dataset.editorAction;
    if (action === "text-color" || action === "highlight") {
      const target = toolbar.querySelector(`[data-palette="${action === "text-color" ? "text" : "highlight"}"]`);
      const shouldShow = target.hidden;
      toolbar.querySelectorAll(".chapter-tool-palette").forEach(p => p.hidden = true);
      target.hidden = !shouldShow;
      return;
    }
    if (action === "image") { restoreSelection(); imageInput.click(); return; }
    if (action === "format-h2") { runCommand("formatBlock", "h2"); return; }
    if (action === "format-p") { runCommand("formatBlock", "p"); return; }
    if (action === "blockquote") { runCommand("formatBlock", "blockquote"); return; }
    if (action === "plain-box") {
      insertHtml('<div class="kotak-biasa"><p>Tulis catatan di sini...</p></div><p></p>');
      return;
    }
    if (action === "system-box") {
      insertHtml('<div class="kotak-sistem"><p><strong>Catatan penting</strong></p><p>Tulis informasi penting di sini...</p></div><p></p>');
      return;
    }
    runCommand(action);
  }

  function insertSelectedImage(event) {
    const file = event.target.files && event.target.files[0];
    if (!file || !file.type.startsWith("image/")) return;
    if (file.size > 8 * 1024 * 1024) {
      window.alert("Ukuran gambar maksimal 8 MB.");
      event.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const src = String(reader.result || "");
      if (!src.startsWith("data:image/")) return;
      insertHtml(`<p><img src="${src}" alt="Ilustrasi naskah" style="max-width:100%;height:auto"></p><p></p>`);
      event.target.value = "";
    };
    reader.readAsDataURL(file);
  }

  document.addEventListener("selectionchange", saveSelection);
  document.addEventListener("focusin", event => {
    if (event.target && event.target.id === CANVAS_ID) {
      attach();
      toolbar?.classList.add("is-active");
    }
  });
  document.addEventListener("focusout", event => {
    if (event.target && event.target.id === CANVAS_ID) {
      window.setTimeout(() => {
        if (!toolbar?.contains(document.activeElement) && document.activeElement !== canvas) {
          toolbar?.classList.remove("is-active");
        }
      }, 180);
    }
  });
  const observer = new MutationObserver(() => attach());
  observer.observe(document.documentElement, { childList: true, subtree: true });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", attach);
  else attach();
})();
