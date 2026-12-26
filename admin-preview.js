(() => {
  "use strict";
  const ROOT_ID = "nocterra-admin-novel-preview";
  let active = null;

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, ch => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[ch]);
  }

  function ensureStyles() {
    if (document.getElementById(ROOT_ID + "-styles")) return;
    const style = document.createElement("style");
    style.id = ROOT_ID + "-styles";
    style.textContent = "#nocterra-admin-novel-preview{position:fixed;inset:0;z-index:10000;background:var(--bg-primary,#fff);color:var(--text-primary,#18232d);display:flex;flex-direction:column}#nocterra-admin-novel-preview *{box-sizing:border-box}#nocterra-admin-novel-preview .np-head{display:flex;align-items:center;gap:12px;padding:12px 16px;border-bottom:1px solid var(--border-subtle,#d8dee4);background:var(--bg-primary,#fff);flex-shrink:0}#nocterra-admin-novel-preview .np-head-title{min-width:0;flex:1}#nocterra-admin-novel-preview .np-head-title strong{display:block;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#nocterra-admin-novel-preview .np-head-title small{display:block;color:var(--text-secondary,#66727d);font-size:11px;margin-top:2px}#nocterra-admin-novel-preview button{font:inherit;cursor:pointer}#nocterra-admin-novel-preview .np-btn{border:1px solid var(--border-subtle,#d8dee4);border-radius:10px;padding:9px 12px;background:var(--bg-secondary,#f1f4f6);color:inherit;font-size:12px;font-weight:650}#nocterra-admin-novel-preview .np-close{width:38px;height:38px;padding:0;font-size:22px;line-height:1}#nocterra-admin-novel-preview .np-layout{display:grid;grid-template-columns:minmax(240px,310px) minmax(0,1fr);min-height:0;flex:1}#nocterra-admin-novel-preview .np-sidebar{overflow:auto;border-right:1px solid var(--border-subtle,#d8dee4);padding:16px;background:var(--bg-secondary,#f5f7f8)}#nocterra-admin-novel-preview .np-book{display:flex;gap:12px;align-items:flex-start;margin-bottom:16px}#nocterra-admin-novel-preview .np-cover{width:76px;height:108px;object-fit:cover;border-radius:8px;background:var(--bg-tertiary,#e5e9ed);border:1px solid var(--border-subtle,#d8dee4);flex-shrink:0}#nocterra-admin-novel-preview .np-book h2{font-family:var(--font-heading,Georgia,serif);font-size:18px;line-height:1.25;margin:2px 0 6px}#nocterra-admin-novel-preview .np-book p{font-size:11px;color:var(--text-secondary,#66727d);margin:0 0 5px}#nocterra-admin-novel-preview .np-synopsis{font-size:12px;line-height:1.6;margin:12px 0 18px;color:var(--text-secondary,#56616c);overflow-wrap:anywhere}#nocterra-admin-novel-preview .np-list-title{font-size:12px;font-weight:750;display:flex;justify-content:space-between;gap:8px;padding:12px 0 8px;border-top:1px solid var(--border-subtle,#d8dee4)}#nocterra-admin-novel-preview .np-chapter-list{display:flex;flex-direction:column;gap:5px}#nocterra-admin-novel-preview .np-chapter{display:flex;align-items:center;gap:8px;text-align:left;width:100%;padding:9px 10px;border:1px solid transparent;border-radius:9px;background:transparent;color:inherit}#nocterra-admin-novel-preview .np-chapter[aria-current=true]{background:var(--bg-primary,#fff);border-color:var(--border-strong,#aab6c0)}#nocterra-admin-novel-preview .np-chapter-copy{min-width:0;flex:1}#nocterra-admin-novel-preview .np-chapter-copy strong{display:block;font-size:11px}#nocterra-admin-novel-preview .np-chapter-copy span{display:block;font-size:11px;color:var(--text-secondary,#66727d);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px}#nocterra-admin-novel-preview .np-status{font-size:9px;font-weight:750;padding:3px 6px;border-radius:20px;background:var(--bg-tertiary,#e5e9ed);color:var(--text-secondary,#59636d);flex-shrink:0}#nocterra-admin-novel-preview .np-status.draft{background:#fff0d6;color:#80510a}#nocterra-admin-novel-preview .np-reader{overflow:auto;min-width:0;padding:clamp(18px,4vw,56px);background:var(--bg-primary,#fff)}#nocterra-admin-novel-preview .np-reader-inner{max-width:760px;margin:0 auto}#nocterra-admin-novel-preview .np-reader-top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:24px}#nocterra-admin-novel-preview .np-kicker{font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--text-secondary,#66727d);font-weight:750}#nocterra-admin-novel-preview .np-reader h1{font-family:var(--font-heading,Georgia,serif);font-size:clamp(24px,4vw,36px);line-height:1.2;margin:0 0 10px}#nocterra-admin-novel-preview .np-reader .np-chapter-subtitle{color:var(--text-secondary,#66727d);font-size:13px;margin:0 0 28px}#nocterra-admin-novel-preview .np-body{font-family:var(--font-body-serif,Georgia,serif);font-size:16px;line-height:1.78}#nocterra-admin-novel-preview .np-body .story-flow-identical{max-width:none}#nocterra-admin-novel-preview .np-body .story-flow-identical>.story-block-item{margin:0 0 1.78em 0!important;padding:0!important;min-height:0!important;line-height:1.78!important}#nocterra-admin-novel-preview .np-body .story-flow-identical>.story-block-item:last-child{margin-bottom:0!important}#nocterra-admin-novel-preview .np-body .story-flow-identical .story-empty-line{display:block!important;height:1.78em!important;min-height:1.78em!important;margin:0!important;padding:0!important;line-height:1.78!important}#nocterra-admin-novel-preview .np-body .story-paragraph-content>:is(p,div,blockquote,pre,h1,h2,h3,h4,h5,h6){margin:0!important;padding:0!important}#nocterra-admin-novel-preview .np-body .story-paragraph-content :is(div,p,blockquote,pre)+:is(div,p,blockquote,pre){margin-top:12px!important}#nocterra-admin-novel-preview .np-body img{max-width:100%;height:auto}#nocterra-admin-novel-preview .np-note{border-top:1px solid var(--border-subtle,#d8dee4);margin-top:32px;padding-top:14px;font-size:12px;line-height:1.6;color:var(--text-secondary,#66727d);white-space:pre-wrap}#nocterra-admin-novel-preview .np-nav{display:flex;justify-content:space-between;gap:10px;margin:36px 0 12px;padding-top:18px;border-top:1px solid var(--border-subtle,#d8dee4)}#nocterra-admin-novel-preview .np-empty{padding:40px 12px;text-align:center;color:var(--text-secondary,#66727d);font-size:13px}#nocterra-admin-novel-preview .np-mobile-list{display:none}@media(max-width:760px){#nocterra-admin-novel-preview .np-head{padding:9px 12px}#nocterra-admin-novel-preview .np-layout{display:flex;flex-direction:column}#nocterra-admin-novel-preview .np-sidebar{display:none;position:absolute;z-index:2;top:57px;bottom:0;left:0;width:min(88vw,340px);box-shadow:12px 0 30px #0002}#nocterra-admin-novel-preview.np-list-open .np-sidebar{display:block}#nocterra-admin-novel-preview .np-mobile-list{display:inline-flex}#nocterra-admin-novel-preview .np-reader{padding:22px 18px 42px}#nocterra-admin-novel-preview .np-reader-top{margin-bottom:18px}}";
    document.head.appendChild(style);
  }

  function open(options) {
    if (!options || options.isAdmin !== true) throw new Error("Preview novel hanya tersedia untuk admin.");
    if (!options.novel || !options.novel.id) throw new Error("Novel yang akan dipratinjau tidak ditemukan.");
    close();
    ensureStyles();
    const chapters = (Array.isArray(options.chapters) ? options.chapters : [])
      .filter(ch => String(ch.novelId) === String(options.novel.id))
      .slice()
      .sort((a, b) => Number(a.number || 0) - Number(b.number || 0) || String(a.id).localeCompare(String(b.id)));
    active = Object.assign({}, options, { chapters, index: 0, cache: new Map() });
    const root = document.createElement("section");
    root.id = ROOT_ID;
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-label", "Pratinjau seluruh novel untuk admin");
    root.innerHTML = [
      '<header class="np-head"><button type="button" class="np-btn np-mobile-list" data-np="list">☷ Daftar isi</button>',
      '<div class="np-head-title"><strong>Pratinjau Novel</strong><small>Mode admin · Termasuk chapter draf</small></div>',
      '<button type="button" class="np-btn np-close" data-np="close" aria-label="Tutup pratinjau">×</button></header>',
      '<div class="np-layout"><aside class="np-sidebar"><div class="np-book"><img class="np-cover" alt="Sampul novel" />',
      '<div><h2 class="np-novel-title"></h2><p class="np-author"></p><p class="np-meta"></p></div></div>',
      '<div class="np-synopsis"></div><div class="np-list-title"><span>Daftar Isi</span><span class="np-count"></span></div><div class="np-chapter-list"></div>',
      '</aside><main class="np-reader"><div class="np-reader-inner"></div></main></div>'
    ].join("");
    document.body.appendChild(root);
    const cover = root.querySelector(".np-cover");
    if (options.novel.customCover) cover.src = options.novel.customCover;
    else cover.style.visibility = "hidden";
    root.querySelector(".np-novel-title").textContent = options.novel.title || "Tanpa Judul";
    root.querySelector(".np-author").textContent = options.novel.author ? "Oleh " + options.novel.author : "";
    root.querySelector(".np-meta").textContent = (Array.isArray(options.novel.categories) ? options.novel.categories : []).concat(options.novel.status || []).filter(Boolean).join(" · ");
    const synopsis = root.querySelector(".np-synopsis");
    synopsis.innerHTML = window.DOMPurify && window.DOMPurify.sanitize
      ? window.DOMPurify.sanitize(String(options.novel.synopsis || "Sinopsis belum ditambahkan."))
      : esc(options.novel.synopsis || "Sinopsis belum ditambahkan.");
    root.addEventListener("click", onClick);
    document.addEventListener("keydown", onKeydown);
    renderList();
    renderCurrent();
  }

  function renderList() {
    if (!active) return;
    const root = document.getElementById(ROOT_ID);
    root.querySelector(".np-count").textContent = active.chapters.length + " chapter";
    root.querySelector(".np-chapter-list").innerHTML = active.chapters.map((ch, index) => [
      '<button type="button" class="np-chapter" data-np="chapter" data-index="', index, '" aria-current="', index === active.index, '">',
      '<span class="np-chapter-copy"><strong>Chapter ', esc(ch.number), ' · ', esc(ch.title || "Tanpa Judul"), '</strong><span>', esc(ch.category || ""), '</span></span>',
      '<span class="np-status ', ch.isDraft ? "draft" : "", '">', ch.isDraft ? "DRAF" : "TERBIT", '</span></button>'
    ].join("")).join("") || '<div class="np-empty">Belum ada chapter di novel ini.</div>';
  }

  async function renderCurrent() {
    if (!active) return;
    const root = document.getElementById(ROOT_ID);
    const target = root.querySelector(".np-reader-inner");
    const chapter = active.chapters[active.index];
    renderList();
    if (!chapter) {
      target.innerHTML = '<div class="np-empty">Belum ada chapter di novel ini.</div>';
      return;
    }
    target.innerHTML = '<div class="np-empty">Memuat naskah chapter…</div>';
    try {
      let full = active.cache.get(chapter.id);
      if (!full) {
        full = await active.loadChapter(chapter.id);
        if (!full || !Array.isArray(full.paragraphs)) throw new Error("Isi chapter tidak tersedia.");
        active.cache.set(chapter.id, full);
      }
      if (!active || !document.getElementById(ROOT_ID)) return;
      const current = active.chapters[active.index];
      if (!current || current.id !== chapter.id) return;
      const body = active.renderBody(full.paragraphs);
      target.innerHTML = [
        '<div class="np-reader-top"><span class="np-kicker">NOCTERRA · Pratinjau Admin</span><span class="np-status ', chapter.isDraft ? "draft" : "", '">', chapter.isDraft ? "DRAF" : "TERBIT", '</span></div>',
        '<h1>Chapter ', esc(chapter.number), '</h1><p class="np-chapter-subtitle">', esc(chapter.title || ""), '</p>',
        '<div class="np-body">', body, '</div>',
        full.translatorNote ? '<div class="np-note"><strong>Catatan Penerjemah (TN)</strong><div>' + esc(full.translatorNote) + '</div></div>' : "",
        '<nav class="np-nav"><button type="button" class="np-btn" data-np="prev" ', active.index <= 0 ? "disabled" : "", '>← Sebelumnya</button>',
        '<button type="button" class="np-btn" data-np="next" ', active.index >= active.chapters.length - 1 ? "disabled" : "", '>Berikutnya →</button></nav>'
      ].join("");
      target.querySelectorAll("a").forEach(a => {
        a.setAttribute("target", "_blank");
        a.setAttribute("rel", "noopener noreferrer");
      });
    } catch (error) {
      if (!active || !document.getElementById(ROOT_ID)) return;
      target.innerHTML = '<div class="np-empty">' + esc(error && error.message ? error.message : "Gagal memuat chapter.") + '</div>';
    }
  }

  function onClick(event) {
    if (!active) return;
    const root = document.getElementById(ROOT_ID);
    const button = event.target.closest("[data-np]");
    if (!button) {
      if (event.target === root) close();
      return;
    }
    const action = button.dataset.np;
    if (action === "close") return close();
    if (action === "list") {
      root.classList.toggle("np-list-open");
      return;
    }
    if (action === "chapter") {
      const index = Number(button.dataset.index);
      if (!Number.isInteger(index) || index < 0 || index >= active.chapters.length) return;
      active.index = index;
      root.classList.remove("np-list-open");
      root.querySelector(".np-reader").scrollTop = 0;
      renderCurrent();
      return;
    }
    if (action === "prev" && active.index > 0) active.index--;
    else if (action === "next" && active.index < active.chapters.length - 1) active.index++;
    else return;
    root.querySelector(".np-reader").scrollTop = 0;
    renderCurrent();
  }

  function onKeydown(event) {
    if (!active) return;
    if (event.key === "Escape") close();
    else if (event.key === "ArrowLeft" && active.index > 0) {
      active.index--;
      renderCurrent();
    } else if (event.key === "ArrowRight" && active.index < active.chapters.length - 1) {
      active.index++;
      renderCurrent();
    }
  }

  function close() {
    const root = document.getElementById(ROOT_ID);
    if (root) root.remove();
    document.removeEventListener("keydown", onKeydown);
    active = null;
  }

  window.NocterraAdminPreview = { open, close };
})();