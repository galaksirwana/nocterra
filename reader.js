/* NOCTERRA READER MODULE
 * Owns Reader-only paragraph selection and jump-control scroll behavior.
 * Application state and rendering remain owned by the main app and are exposed
 * through the narrow window.NocterraReaderBridge interface.
 */
(() => {
  "use strict";

  const INTERACTIVE_SELECTOR = [
    "#reader-top-header",
    "#reader-floating-bar",
    ".footnote-ref",
    "button",
    "[data-action]",
    "a",
    "input",
    "textarea",
    "select",
    "label"
  ].join(", ");

  let lastScrollY = window.scrollY || 0;

  document.addEventListener("click", event => {
    const reader = document.getElementById("reader-wrapper");
    if (!reader) return;

    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest(INTERACTIVE_SELECTOR)) return;

    const paragraph = target.closest("[data-para-block]");
    if (!paragraph || !reader.contains(paragraph)) return;

    const paragraphId = paragraph.getAttribute("data-para-block");
    const openParagraph = window.NocterraReaderBridge?.openParagraph;
    if (!paragraphId || typeof openParagraph !== "function") return;

    event.preventDefault();
    event.stopImmediatePropagation();
    openParagraph(paragraphId);
  }, true);

  document.addEventListener("scroll", () => {
    if (!document.getElementById("reader-wrapper")) {
      lastScrollY = window.scrollY || 0;
      return;
    }

    const currentY = window.scrollY || 0;
    const delta = currentY - lastScrollY;
    if (Math.abs(delta) <= 7) return;

    const controls = document.getElementById("reader-jump-controls");
    if (controls) controls.classList.toggle("is-hidden", delta > 0);
    lastScrollY = currentY;
  }, { passive: true });
})();

// Dedicated manuscript editor controller (kept separate from index.html).
import("./editor-naskah.js").catch(error => console.error("[NOCTERRA] Manuscript editor failed to load:", error));
