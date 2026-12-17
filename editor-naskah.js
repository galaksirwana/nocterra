/* NOCTERRA MANUSCRIPT EDITOR
 * Dedicated rich-text editing controller. Loaded by reader.js so editor logic
 * stays out of index.html. Uses the existing editor DOM contract.
 */
(() => {
  "use strict";

  const CANVAS = "#chapter-rte-canvas";
  const TOOLBAR = "#floating-rte-toolbar";
  let savedRange = null;
  let selectedImage = null;
  let restoring = false;

  const canvas = () => document.querySelector(CANVAS);
  const selection = () => window.getSelection();

  function rangeInsideEditor(range) {
    const root = canvas();
    return !!(root && range && root.contains(range.commonAncestorContainer));
  }

  function saveRange() {
    if (restoring) return;
    const sel = selection();
    if (!sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    if (rangeInsideEditor(range)) savedRange = range.cloneRange();
  }

  function restoreRange({collapse = false, focus = true} = {}) {
    const root = canvas();
    if (!root) return null;
    let range = savedRange && rangeInsideEditor(savedRange) ? savedRange.cloneRange() : null;
    if (!range) {
      range = document.createRange();
      range.selectNodeContents(root);
      range.collapse(false);
    }
    if (collapse) range.collapse(false);
    const sel = selection();
    if (focus) root.focus({preventScroll:true});
    if (sel) {
      restoring = true;
      sel.removeAllRanges();
      sel.addRange(range);
      restoring = false;
    }
    savedRange = range.cloneRange();
    return range;
  }

  function commit() {
    const root = canvas();
    if (!root) return;
    root.dispatchEvent(new InputEvent("input", {bubbles:true, inputType:"format", data:null}));
    saveRange();
    updateImageToolbar();
  }

  function status(message) {
    let el = document.getElementById("noct-editor-status");
    if (!el) {
      el = document.createElement("div");
      el.id = "noct-editor-status";
      el.setAttribute("role","status");
      el.setAttribute("aria-live","polite");
      el.style.cssText = "position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:10000;padding:8px 12px;border-radius:10px;background:var(--bg-surface,#222);color:var(--text-primary,#fff);border:1px solid var(--border-subtle,#666);font:12px system-ui;pointer-events:none;opacity:0;transition:opacity .15s";
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.style.opacity = "1";
    clearTimeout(status._timer);
    status._timer = setTimeout(() => { el.style.opacity = "0"; }, 1700);
  }

  function selectedElement(range) {
    const node = range?.commonAncestorContainer;
    const el = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    return el instanceof Element ? el : null;
  }

  function applyCommand(command) {
    const root = canvas();
    if (!root) return;
    const range = restoreRange();
    if (!range) return;
    const cmd = ({
      justifyKiri:"justifyLeft",
      justifyTengah:"justifyCenter",
      justifyKanan:"justifyRight"
    })[command] || command;
    const box = selectedElement(range)?.closest(".kotak-sistem,.kotak-biasa");
    if (box && root.contains(box) && cmd.startsWith("justify")) {
      const align = cmd === "justifyCenter" ? "center" : cmd === "justifyRight" ? "right" : "left";
      box.style.textAlign = align;
      box.querySelectorAll(":scope > div,:scope > p").forEach(child => child.style.textAlign = align);
    } else {
      document.execCommand(cmd, false, null);
    }
    commit();
  }

  function wrapSelection(className) {
    const root = canvas();
    const range = restoreRange({focus:false});
    if (!root || !range || !rangeInsideEditor(range) || range.collapsed) {
      status("Pilih teks di naskah terlebih dahulu.");
      return;
    }
    const span = document.createElement("span");
    if (className && className !== "default") span.className = className;
    span.appendChild(range.extractContents());
    range.insertNode(span);
    const next = document.createRange();
    next.selectNodeContents(span);
    const sel = selection();
    sel.removeAllRanges();
    sel.addRange(next);
    savedRange = next.cloneRange();
    root.focus({preventScroll:true});
    commit();
  }

  function insertBox(type) {
    const root = canvas();
    const range = restoreRange({focus:false});
    if (!root || !range) return;
    const box = document.createElement("div");
    box.className = type === "sistem" ? "kotak-sistem" : "kotak-biasa";
    if (!range.collapsed) {
      box.appendChild(range.extractContents());
      if (!box.textContent.trim() && !box.querySelector("img,br")) {
        box.textContent = type === "sistem" ? "[NOTIFIKASI SISTEM] Tulis pesan sistem di sini..." : "Tulis kutipan / catatan khusus di sini...";
      }
    } else {
      box.textContent = type === "sistem" ? "[NOTIFIKASI SISTEM] Tulis pesan sistem di sini..." : "Tulis kutipan / catatan khusus di sini...";
    }
    range.insertNode(box);
    const spacer = document.createElement("div");
    spacer.appendChild(document.createElement("br"));
    if (!box.nextSibling) box.parentNode.insertBefore(spacer, box.nextSibling);
    const caret = document.createRange();
    caret.selectNodeContents(box);
    caret.collapse(false);
    const sel = selection();
    sel.removeAllRanges();
    sel.addRange(caret);
    savedRange = caret.cloneRange();
    root.focus({preventScroll:true});
    commit();
  }

  function styleBox(button) {
    const root = canvas();
    const range = restoreRange();
    const box = selectedElement(range)?.closest(".kotak-sistem,.kotak-biasa");
    if (!root || !box || !root.contains(box)) {
      status("Letakkan kursor di dalam Kotak Sistem atau Kotak Kutipan.");
      return;
    }
    const prop = button.dataset.style;
    const value = button.dataset.value;
    if (prop === "font-size" && ["12px","14px","16px"].includes(value)) {
      box.style.setProperty("font-size", value, "important");
    } else if (prop === "text-align" && ["left","center","right"].includes(value)) {
      box.classList.remove("box-centered-bold");
      box.style.setProperty("text-align", value, "important");
      box.querySelectorAll("div,p").forEach(el => el.style.textAlign = value);
    } else if (prop === "preset" && value === "panel-center") {
      box.classList.add("box-centered-bold");
      box.style.cssText += ";text-align:center!important;font-weight:700!important;font-style:normal!important;line-height:1.75!important";
      box.querySelectorAll("div,p").forEach(el => el.style.textAlign = "center");
    }
    commit();
    status("Format kotak diterapkan.");
  }

  function insertFootnote() {
    const root = canvas();
    const input = document.getElementById("footnote-input-text");
    const text = input?.value.trim();
    const range = restoreRange({focus:false});
    if (!root || !text || !range || !rangeInsideEditor(range)) {
      status("Isi catatan kaki dan pastikan posisi kursor berada di naskah.");
      return;
    }
    const mark = document.createElement("sup");
    mark.className = "footnote-ref";
    mark.dataset.footnote = text;
    mark.setAttribute("contenteditable","false");
    mark.textContent = String(root.querySelectorAll(".footnote-ref").length + 1);
    range.deleteContents();
    range.insertNode(mark);
    const caret = document.createRange();
    caret.setStartAfter(mark);
    caret.collapse(true);
    const sel = selection();
    sel.removeAllRanges();
    sel.addRange(caret);
    savedRange = caret.cloneRange();
    input.value = "";
    document.getElementById("footnote-inline-modal")?.classList.add("hidden");
    root.focus({preventScroll:true});
    commit();
    status("Catatan kaki disisipkan.");
  }

  function imageToolbar() {
    return document.getElementById("floating-img-resize-toolbar");
  }

  function imageWidth(img) {
    const attr = Number(img?.dataset.imgWidth);
    if (attr > 0) return attr;
    const css = img?.style.width || "";
    return css.endsWith("%") ? Math.max(15, Math.min(100, parseInt(css,10)||100)) : 100;
  }

  function updateImageToolbar() {
    const root = canvas();
    const bar = imageToolbar();
    if (!bar || !selectedImage || !root?.contains(selectedImage)) {
      bar?.classList.add("hidden");
      return;
    }
    const rect = selectedImage.getBoundingClientRect();
    const width = bar.offsetWidth || 300;
    const height = bar.offsetHeight || 90;
    bar.querySelector("#img-resize-pct-label")?.replaceChildren(document.createTextNode(imageWidth(selectedImage)+"%"));
    bar.querySelectorAll("[data-action='img-align']").forEach(btn => {
      const active = btn.dataset.align === (selectedImage.dataset.imgAlign || "left");
      btn.classList.toggle("btn-accent",active);
      btn.classList.toggle("font-semibold",active);
      btn.classList.toggle("bg-pri",!active);
    });
    bar.classList.remove("hidden");
    bar.style.left = Math.max(12,Math.min(innerWidth-width-12,rect.left+rect.width/2-width/2))+"px";
    let top = rect.top-height-10;
    if (top < 12) top = Math.min(innerHeight-height-12,rect.bottom+10);
    bar.style.top = Math.max(12,top)+"px";
  }

  function selectImage(img) {
    if (selectedImage) selectedImage.classList.remove("selected-editor-img");
    selectedImage = img;
    if (selectedImage) selectedImage.classList.add("selected-editor-img");
    updateImageToolbar();
  }

  function resizeImage(button) {
    if (!selectedImage || !canvas()?.contains(selectedImage)) return;
    let value = imageWidth(selectedImage);
    if (button.dataset.action === "img-resize-step") value += Number(button.dataset.delta)||0;
    else value = Number(button.dataset.pct)||100;
    value = Math.max(15,Math.min(100,Math.round(value)));
    selectedImage.dataset.imgWidth = String(value);
    selectedImage.style.width = value+"%";
    commit();
  }

  function alignImage(button) {
    if (!selectedImage || !canvas()?.contains(selectedImage)) return;
    const align = ["left","center","right"].includes(button.dataset.align) ? button.dataset.align : "left";
    selectedImage.dataset.imgAlign = align;
    selectedImage.style.display = "block";
    selectedImage.style.marginLeft = align === "center" || align === "right" ? "auto" : "0";
    selectedImage.style.marginRight = align === "center" || align === "left" ? "auto" : "0";
    let wrapper = selectedImage.parentElement;
    const simple = wrapper && wrapper !== canvas() &&
      ["DIV","P"].includes(wrapper.tagName) &&
      wrapper.querySelectorAll("img").length === 1 &&
      !wrapper.textContent.trim();
    if (!simple && !wrapper?.classList.contains("story-image-align-wrapper")) {
      wrapper = document.createElement("div");
      wrapper.className = "story-image-align-wrapper";
      selectedImage.parentNode.insertBefore(wrapper,selectedImage);
      wrapper.appendChild(selectedImage);
    } else if (simple) {
      wrapper.classList.add("story-image-align-wrapper");
    }
    wrapper.style.textAlign = align;
    wrapper.style.display = "block";
    wrapper.style.width = "100%";
    commit();
    status("Posisi gambar diperbarui.");
  }

  function handleToolbarClick(event) {
    const button = event.target instanceof Element ? event.target.closest("[data-action]") : null;
    if (!button) return;
    const action = button.dataset.action;
    const editorActions = new Set([
      "rte-cmd","rte-box-style","rte-insert-box","rte-insert-footnote",
      "footnote-confirm","footnote-cancel","rte-highlight","rte-textcolor",
      "img-resize-step","img-resize-preset","img-align","img-delete-selected","img-close-toolbar"
    ]);
    if (!editorActions.has(action)) return;
    if (!canvas()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    switch (action) {
      case "rte-cmd": applyCommand(button.dataset.cmd); break;
      case "rte-box-style": styleBox(button); break;
      case "rte-insert-box": insertBox(button.dataset.box); break;
      case "rte-insert-footnote":
        saveRange();
        document.getElementById("footnote-inline-modal")?.classList.remove("hidden");
        document.getElementById("footnote-input-text")?.focus();
        break;
      case "footnote-confirm": insertFootnote(); break;
      case "footnote-cancel": document.getElementById("footnote-inline-modal")?.classList.add("hidden"); break;
      case "rte-highlight": wrapSelection(button.dataset.hl); break;
      case "rte-textcolor": wrapSelection(button.dataset.tc); break;
      case "img-resize-step":
      case "img-resize-preset": resizeImage(button); break;
      case "img-align": alignImage(button); break;
      case "img-delete-selected":
        if (selectedImage) selectedImage.remove();
        selectImage(null);
        commit();
        break;
      case "img-close-toolbar": selectImage(null); break;
    }
  }

  // Preserve the live selection before the toolbar can take focus on mouse or touch.
  document.addEventListener("pointerdown", event => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const button = target.closest(TOOLBAR+" button, #floating-img-resize-toolbar button, [data-action='rte-insert-footnote'], #floating-synopsis-toolbar button");
    if (!button) return;
    saveRange();
    if (button.closest(TOOLBAR) || button.closest("#floating-synopsis-toolbar") || button.dataset.action === "rte-insert-footnote") event.preventDefault();
  }, true);

  document.addEventListener("selectionchange", saveRange);
  document.addEventListener("click", handleToolbarClick, true);
  document.addEventListener("click", event => {
    const root = canvas();
    if (!root) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const img = target.closest("img.story-inline-img");
    if (img && root.contains(img)) selectImage(img);
    else if (selectedImage && !target.closest("#floating-img-resize-toolbar")) selectImage(null);
    saveRange();
  }, true);
  document.addEventListener("keyup", event => {
    if (event.target?.closest?.(CANVAS)) saveRange();
  }, true);
  document.addEventListener("mouseup", saveRange, true);
  document.addEventListener("touchend", () => requestAnimationFrame(saveRange), true);
  window.addEventListener("scroll", updateImageToolbar, {passive:true});
  window.addEventListener("resize", updateImageToolbar);

  // Keep editor toolbar controls from stealing the selection even when rendered later.
  const observer = new MutationObserver(() => {
    const bar = document.querySelector(TOOLBAR);
    if (bar && !bar.dataset.selectionGuard) {
      bar.dataset.selectionGuard = "true";
      bar.addEventListener("mousedown", event => {
        if (event.target.closest("button")) event.preventDefault();
      });
    }
  });
  observer.observe(document.documentElement,{childList:true,subtree:true});
  window.NocterraManuscriptEditor = {saveRange,restoreRange,updateImageToolbar};
})();
