/* NOCTERRA floating manuscript editor tools */
(() => {
  "use strict";
  const CID = "chapter-rte-canvas", TID = "chapter-manuscript-toolbar";
  const colors = [["#FF3030","Merah"],["#FFC400","Kuning"],["#007BFF","Biru"],["#00A650","Hijau"],["#FF6A00","Oranye"],["#D000A8","Magenta"],["#263F91","Dongker"],["#808080","Abu-abu"]];
  const marks = [["#FFE45C","Kuning"],["#FF7777","Merah"],["#55BFFF","Biru"],["#55D98A","Hijau"]];
  let canvas=null, toolbar=null, range=null, imageInput=null, notePanel=null, editingNote=null, selectedImage=null;

  const btn=(label,tip,act)=>'<button type="button" data-act="'+act+'" title="'+tip+'" aria-label="'+tip+'">'+label+'</button>';
  function install(){
    if(document.getElementById(TID)) { toolbar=document.getElementById(TID); return; }
    toolbar=document.createElement("div"); toolbar.id=TID; toolbar.setAttribute("role","toolbar"); toolbar.setAttribute("aria-label","Toolbar editor naskah");
    toolbar.innerHTML=
      '<div class="ce-tools">'+
      btn("<b>B</b>","Tebal","bold")+btn("<i>I</i>","Miring","italic")+btn("<u>U</u>","Garis bawah","underline")+btn("<s>S</s>","Coret","strikeThrough")+btn("Tx","Hapus format","removeFormat")+
      '<span class="ce-sep"></span>'+btn("A̲","Warna teks","palette-text")+btn("🖍","Stabilo","palette-mark")+
      '<span class="ce-sep"></span>'+btn("H","Judul","heading")+btn("¶","Paragraf","paragraph")+btn("❝","Kutipan","quote")+
      '<span class="ce-sep"></span>'+btn("☰","Rata kiri","justifyLeft")+btn("≡","Rata tengah","justifyCenter")+btn("☷","Rata kanan","justifyRight")+btn("▤","Rata penuh","justifyFull")+
      '<span class="ce-sep"></span>'+btn("•≡","Bullet","insertUnorderedList")+btn("1≡","Nomor","insertOrderedList")+btn("▢","Kotak biasa","box")+btn("▣","Kotak sistem","system")+
      '<span class="ce-sep"></span>'+btn("▧","Gambar","image")+btn("x²","Catatan kaki","footnote")+btn("⌕","Find & Replace Global","global-find")+btn("↶","Urungkan","undo")+btn("↷","Ulangi","redo")+btn("A−","Kecilkan ukuran teks","font-smaller")+btn("A+","Besarkan ukuran teks","font-larger")+
      '<span class="ce-sep"></span><div class="ce-image-tools" hidden><label for="ce-image-width">Ukuran</label><input id="ce-image-width" data-image-width type="range" min="10" max="100" step="5" value="100"><output data-image-width-value>100%</output><span>Posisi</span><button type="button" data-image-align="left" title="Rata kiri" aria-label="Gambar rata kiri">☰</button><button type="button" data-image-align="center" title="Tengah" aria-label="Gambar rata tengah">≡</button><button type="button" data-image-align="right" title="Rata kanan" aria-label="Gambar rata kanan">☷</button></div></div><div class="ce-palette" data-palette="text" hidden>Warna teks '+colors.map(c=>'<button type="button" data-color="'+c[0]+'" data-kind="text" title="'+c[1]+'" style="background:'+c[0]+'"></button>').join("")+'</div>'+
      '<div class="ce-palette" data-palette="mark" hidden>Highlight '+marks.map(c=>'<button type="button" data-color="'+c[0]+'" data-kind="mark" title="'+c[1]+'" style="background:'+c[0]+'"></button>').join("")+'</div>';
    const style=document.createElement("style"); style.id="chapter-editor-floating-style";
    style.textContent=`
      #${TID}{position:fixed;z-index:9999;display:none;max-width:min(96vw,720px);padding:6px;border:1px solid var(--border-strong);border-radius:13px;background:var(--bg-surface);box-shadow:0 8px 28px rgba(0,0,0,.28);transform:translateX(-50%);color:var(--text-primary)}
      #${TID}.ce-visible{display:block}#${TID} .ce-tools{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:4px}
      #${TID} [data-act]{width:34px;min-width:34px;min-height:34px;padding:4px;border:1px solid var(--border-subtle);border-radius:8px;background:var(--bg-primary);color:var(--text-primary);font-size:15px;font-weight:650;white-space:nowrap;display:inline-flex;align-items:center;justify-content:center}
      #${TID} [data-act]:hover,#${TID} [data-act]:focus-visible{background:var(--accent-soft);outline:2px solid var(--accent-primary);outline-offset:1px}#${TID} [data-act]:active{background:var(--accent-soft)}#${TID} .ce-sep{height:22px;border-left:1px solid var(--border-strong);margin:0 2px}
      #${TID} .ce-image-tools{display:flex;align-items:center;gap:6px;padding:5px 4px;font-size:10px;white-space:nowrap}#${TID} .ce-image-tools[hidden]{display:none}#${TID} .ce-image-tools input[type=range]{width:90px;accent-color:var(--accent-primary)}#${TID} .ce-image-tools output{min-width:34px;font-variant-numeric:tabular-nums}#${TID} .ce-image-tools button{width:29px;height:29px;border:1px solid var(--border-subtle);border-radius:7px;background:var(--bg-primary);color:var(--text-primary);font-size:14px}#${TID} .ce-palette{display:flex;align-items:center;gap:7px;padding:7px 3px 2px;font-size:10px;color:var(--text-primary)}#${TID} .ce-palette[hidden]{display:none}
      #${TID} .ce-palette button{width:22px;height:22px;border:2px solid var(--border-strong);border-radius:50%;box-shadow:0 0 0 1px var(--bg-surface)}
      #chapter-footnote-pop{position:fixed;z-index:10000;display:none;width:min(340px,calc(100vw - 24px));padding:12px;border:1px solid var(--border-strong);border-radius:12px;background:var(--bg-surface);box-shadow:0 8px 28px rgba(0,0,0,.3);color:var(--text-primary);color-scheme:light dark}
      #chapter-footnote-pop.open{display:block}#chapter-footnote-pop textarea{width:100%;min-height:88px;padding:9px;border:1px solid var(--border-strong);border-radius:8px;background:var(--bg-primary);color:var(--text-primary);font-size:13px;caret-color:var(--accent-primary)}
      #chapter-footnote-pop button{min-height:32px;padding:6px 10px;border:1px solid var(--border-strong);border-radius:8px;background:var(--bg-elevated);color:var(--text-primary);font-size:12px;font-weight:650}
      #chapter-footnote-pop button[data-note-save]{background:var(--accent-primary);border-color:var(--accent-primary);color:var(--accent-contrast,var(--bg-primary))}
      #chapter-footnote-pop button:focus-visible,#chapter-footnote-pop textarea:focus-visible{outline:2px solid var(--accent-primary);outline-offset:2px}
      #${CID} .footnote-ref{color:var(--accent-primary);font-size:.75em;vertical-align:super;cursor:pointer;text-decoration:underline}
      #${CID} img{max-width:100%;height:auto}#${CID} blockquote{margin:12px 0;padding:9px 13px;border-left:3px solid var(--accent-primary);background:var(--bg-elevated)}
      #${CID} > :is(ul,ol){display:block!important;margin:0 0 1em!important;padding:0 0 0 2.25em!important;line-height:1.6!important}
      #${CID} ul{list-style:disc outside!important}#${CID} ol{list-style:decimal outside!important}
      #${CID} li{display:list-item!important;min-height:1.5em!important;margin:.2em 0!important;padding:0!important;line-height:1.6!important}
      #${CID} li > :is(p,div){margin:0!important;padding:0!important}
      #${CID} li ul{list-style:circle outside!important;padding-left:1.8em!important}#${CID} li ol{list-style:lower-alpha outside!important;padding-left:1.8em!important}
      #${CID} .kotak-biasa,#${CID} .kotak-sistem{margin:12px 0;padding:12px;border:1px solid var(--border-strong);border-radius:9px;background:var(--bg-elevated)}
      #${CID} .kotak-sistem{border-left:4px solid var(--accent-primary)}
      @media(max-width:520px){#${TID}{width:max-content;max-width:calc(100vw - 16px);max-height:42vh;overflow:auto;padding:6px}#${TID} .ce-tools{justify-content:flex-start;flex-wrap:wrap;overflow:visible;gap:4px}#${TID} [data-act]{flex:0 0 auto;width:36px;min-width:36px;min-height:36px;padding:4px;font-size:15px}}
    `;
    document.head.append(style); document.body.append(toolbar);
    const globalFindTrigger=document.createElement("button");globalFindTrigger.type="button";globalFindTrigger.id="ce-global-find-trigger";globalFindTrigger.textContent="⌕ Cari & Ganti";globalFindTrigger.title="Find & Replace Global";globalFindTrigger.addEventListener("click",openGlobalFind);globalFindTrigger.style.cssText="position:fixed;z-index:9998;right:14px;bottom:calc(88px + env(safe-area-inset-bottom));padding:10px 14px;border:1px solid var(--border-strong);border-radius:999px;background:var(--bg-surface);color:var(--text-primary);box-shadow:0 4px 18px #0003;font:600 13px system-ui;cursor:pointer";document.body.append(globalFindTrigger);
    imageInput=document.createElement("input"); imageInput.type="file"; imageInput.accept="image/*"; imageInput.hidden=true; imageInput.addEventListener("change",insertImage); document.body.append(imageInput);
    notePanel=document.createElement("div"); notePanel.id="chapter-footnote-pop";
    notePanel.innerHTML='<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><b style="font-size:12px">Catatan kaki / Translator note</b><button type="button" data-note-close aria-label="Tutup">✕</button></div><textarea placeholder="Tulis penjelasan atau catatan penerjemah..."></textarea><div style="display:flex;justify-content:flex-end;gap:6px;margin-top:8px"><button type="button" data-note-close>Batal</button><button type="button" data-note-save>Sisipkan catatan</button></div>';
    document.body.append(notePanel);
    toolbar.addEventListener("mousedown",e=>{if(e.target.closest("button"))e.preventDefault()});
    toolbar.addEventListener("click",toolbarClick); toolbar.addEventListener("input",imageWidthInput); notePanel.addEventListener("click",noteClick);
  }
  function attach(){
    const next=document.getElementById(CID); if(!next||next===canvas)return;
    canvas=next; install();
    canvas.addEventListener("mouseup",remember); canvas.addEventListener("keyup",remember); canvas.addEventListener("touchend",remember,{passive:true}); canvas.addEventListener("input",remember);
    canvas.addEventListener("click",e=>{const ref=e.target.closest(".footnote-ref");if(ref){e.preventDefault();editingNote=ref;openNote(ref.getAttribute("data-footnote")||"",e.clientX,e.clientY);return;}const img=e.target.closest("img");if(img){e.preventDefault();selectImage(img);}});
  }
  function remember(){
    if(!canvas)return; const sel=getSelection(); if(!sel||!sel.rangeCount)return;
    const r=sel.getRangeAt(0); if(!canvas.contains(r.commonAncestorContainer))return;
    range=r.cloneRange(); if(!r.collapsed)showToolbar(r); else hideToolbar();
  }
  function showToolbar(r){showToolbarForRect(r.getBoundingClientRect());}
  function showToolbarForRect(rect){
    install(); if(!rect||(!rect.width&&!rect.height))return;
    toolbar.classList.add("ce-visible");
    const width=toolbar.getBoundingClientRect().width;
    const height=toolbar.getBoundingClientRect().height;
    const center=rect.left+rect.width/2;
    const x=Math.max(width/2+8,Math.min(innerWidth-width/2-8,center));
    const above=rect.top-height-10;
    const below=rect.bottom+10;
    let y=above>=8?above:below;
    y=Math.max(8,Math.min(innerHeight-height-8,y));
    toolbar.style.left=x+"px"; toolbar.style.top=y+"px";
  }
  function hideToolbar(){toolbar?.classList.remove("ce-visible");}
  function restore(){if(!canvas||!range)return false;try{canvas.focus({preventScroll:true});const s=getSelection();s.removeAllRanges();s.addRange(range);return true}catch(_){return false}}
  function cmd(name,value=null){restore();document.execCommand("styleWithCSS",false,true);document.execCommand(name,false,value);remember();}
  function insert(html){restore();document.execCommand("insertHTML",false,html);remember();}
  function toolbarClick(e){
    const align=e.target.closest("[data-image-align]");if(align){applyImageAlign(align.dataset.imageAlign);return;}
    const sw=e.target.closest("[data-color]"); if(sw){cmd(sw.dataset.kind==="text"?"foreColor":"hiliteColor",sw.dataset.color);toolbar.querySelectorAll(".ce-palette").forEach(p=>p.hidden=true);return}
    const b=e.target.closest("[data-act]");if(!b)return;const a=b.dataset.act;
    if(a==="palette-text"||a==="palette-mark"){const key=a==="palette-text"?"text":"mark",p=toolbar.querySelector('[data-palette="'+key+'"]');p.hidden=!p.hidden;return}
    if(a==="global-find"){openGlobalFind();return}
    if(a==="footnote"){openNote("",toolbar.getBoundingClientRect().left,toolbar.getBoundingClientRect().bottom);return}
    if(a==="image"){restore();imageInput.click();return}
    if(a==="heading"){cmd("formatBlock","h2");return}if(a==="paragraph"){cmd("formatBlock","p");return}if(a==="quote"){cmd("formatBlock","blockquote");return}
    if(a==="font-smaller"){adjustSelectionFont(-1);return}if(a==="font-larger"){adjustSelectionFont(1);return}
    if(a==="box"){insert('<div class="kotak-biasa"><p>Catatan...</p></div><p></p>');return}
    if(a==="system"){insert('<div class="kotak-sistem"><p><strong>Catatan penting</strong></p><p>Tulis informasi penting...</p></div><p></p>');return}
    cmd(a);
  }
  function selectImage(img){
    if(selectedImage)selectedImage.classList.remove("selected-editor-img");selectedImage=img;selectedImage.classList.add("selected-editor-img");
    const tools=toolbar.querySelector(".ce-image-tools");tools.hidden=false;const width=Math.round(parseFloat(img.getAttribute("data-img-width"))||parseFloat(img.style.width)||100);
    const slider=tools.querySelector("[data-image-width]");slider.value=String(Math.max(10,Math.min(100,width)));tools.querySelector("[data-image-width-value]").value=slider.value+"%";showToolbarForRect(img.getBoundingClientRect());
  }
  function applyImageWidth(value){if(!selectedImage||!canvas?.contains(selectedImage))return;const width=Math.max(10,Math.min(100,Number(value)||100));selectedImage.classList.add("story-inline-img");selectedImage.setAttribute("data-img-width",String(width));selectedImage.style.width=width+"%";selectedImage.style.height="auto";toolbar.querySelector("[data-image-width-value]").value=width+"%";showToolbarForRect(selectedImage.getBoundingClientRect());}
  function imageWidthInput(e){if(e.target.matches("[data-image-width]"))applyImageWidth(e.target.value);}
  function applyImageAlign(align){if(!selectedImage||!canvas?.contains(selectedImage))return;const value=["left","center","right"].includes(align)?align:"center";selectedImage.classList.add("story-inline-img");selectedImage.setAttribute("data-img-align",value);selectedImage.style.display="block";selectedImage.style.marginLeft=value==="left"?"0":"auto";selectedImage.style.marginRight=value==="right"?"0":"auto";showToolbarForRect(selectedImage.getBoundingClientRect());}
  function wrapSelectionInBox(className){
    if(!restore())return;const sel=getSelection();if(!sel||!sel.rangeCount)return;const r=sel.getRangeAt(0);
    const box=document.createElement("div");box.className=className;
    if(!r.collapsed){box.appendChild(r.extractContents());r.insertNode(box);}else{box.appendChild(document.createElement("div"));r.insertNode(box);}
    const caret=document.createRange();caret.selectNodeContents(box);caret.collapse(false);sel.removeAllRanges();sel.addRange(caret);range=caret.cloneRange();canvas.focus();remember();
  }
  function adjustSelectionFont(delta){
    if(!restore())return;const sel=getSelection();if(!sel||!sel.rangeCount||sel.getRangeAt(0).collapsed)return;
    const r=sel.getRangeAt(0);const parent=r.commonAncestorContainer.nodeType===1?r.commonAncestorContainer:r.commonAncestorContainer.parentElement;
    const px=parseFloat(getComputedStyle(parent).fontSize)||16;const span=document.createElement("span");span.style.fontSize=Math.max(10,Math.min(40,px+delta*2))+"px";
    try{span.appendChild(r.extractContents());r.insertNode(span);const nr=document.createRange();nr.selectNodeContents(span);sel.removeAllRanges();sel.addRange(nr);range=nr.cloneRange();remember();}catch(_){}
  }
  function nextFootnoteNumber(){return canvas?canvas.querySelectorAll(".footnote-ref").length+1:1;}
  function openNote(value,x,y){
    install();notePanel.querySelector("textarea").value=value;notePanel.classList.add("open");
    const w=Math.min(340,innerWidth-24);notePanel.style.left=Math.max(12,Math.min(innerWidth-w-12,x||innerWidth/2-w/2))+"px";
    notePanel.style.top=Math.max(12,Math.min(innerHeight-190,(y||innerHeight/2)+8))+"px";
  }
  function noteClick(e){
    if(e.target.closest("[data-note-close]")){notePanel.classList.remove("open");editingNote=null;return}
    if(e.target.closest("[data-note-save]")){
      const value=notePanel.querySelector("textarea").value.trim();if(!value){notePanel.querySelector("textarea").focus();return}
      if(editingNote){editingNote.setAttribute("data-footnote",value);editingNote.setAttribute("title",value)}
      else {const safe=value.replace(/&/g,"&amp;").replace(/"/g,"&quot;").replace(/</g,"&lt;").replace(/>/g,"&gt;");const n=nextFootnoteNumber();insert('<sup class="footnote-ref" data-footnote="'+safe+'" data-footnote-number="'+n+'" title="Catatan kaki '+n+'">'+n+'</sup>');}
      notePanel.classList.remove("open");editingNote=null;
    }
  }
  function insertImage(e){const file=e.target.files?.[0];if(!file)return;if(!file.type.startsWith("image/")||file.size>8*1024*1024){alert("Pilih gambar maksimal 8 MB.");e.target.value="";return}
    const reader=new FileReader();reader.onload=()=>{const src=String(reader.result||"");if(src.startsWith("data:image/"))insert('<p><img class="story-inline-img" data-img-width="100" data-img-align="left" src="'+src+'" alt="Ilustrasi naskah" style="width:100%;max-width:100%;height:auto;display:block;margin-left:0;margin-right:auto"></p><p></p>');e.target.value=""};reader.readAsDataURL(file);
  }

  let findPanel=null;
  function findReq(action,payload={}){return new Promise(resolve=>{let settled=false;const finish=value=>{if(settled)return;settled=true;clearTimeout(timer);resolve(value||{});};const timer=setTimeout(()=>finish({message:"Pencarian ke server terlalu lama. Coba lagi; periksa koneksi atau sesi admin."}),60000);document.dispatchEvent(new CustomEvent("nocterra-global-find",{detail:{action,...payload,resolve:finish}}));});}
  function escFind(v){return String(v??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));}
  function ensureFindPanel(){
    if(findPanel)return findPanel;
    findPanel=document.createElement("section");findPanel.id="ce-global-find";
    findPanel.innerHTML='<div class="ce-find-head"><b>Find &amp; Replace Global</b><button type="button" data-fclose>✕</button></div><label>Novel<select data-fnovel><option value="*">Semua novel</option></select></label><label>Cari<input data-fquery placeholder="Kata atau frasa"></label><label>Ganti dengan<input data-freplace placeholder="Teks pengganti"></label><label>Mode<select data-fmode><option value="insensitive">Default — abaikan kapitalisasi</option><option value="sensitive">Huruf besar — cocokkan persis</option><option value="sensitive">Huruf kecil — cocokkan persis</option></select></label><div class="ce-find-hint">Hasil pencarian muncul otomatis saat kamu mengetik.</div><div data-fsummary></div><div data-fresults></div><button type="button" data-fall class="primary" disabled>Ganti semua hasil</button>';
    const st=document.createElement("style");st.textContent='#ce-global-find{position:fixed;z-index:10020;inset:12px;margin:auto;width:min(620px,calc(100vw - 24px));max-height:88vh;overflow:auto;padding:16px;border:1px solid var(--border-strong);border-radius:16px;background:var(--bg-surface);color:var(--text-primary);box-shadow:0 16px 60px #0006;display:none}#ce-global-find.open{display:block}#ce-global-find .ce-find-head{display:flex;justify-content:space-between;margin-bottom:12px;font-size:17px}#ce-global-find label{display:grid;gap:5px;margin:10px 0;font-size:12px;font-weight:650}#ce-global-find input,#ce-global-find select{width:100%;min-height:40px;padding:8px;border:1px solid var(--border-strong);border-radius:8px;background:var(--bg-primary);color:var(--text-primary)}#ce-global-find button{border:1px solid var(--border-strong);border-radius:8px;padding:8px 11px;background:var(--bg-elevated);color:var(--text-primary)}#ce-global-find .ce-find-hint{font-size:11px;color:var(--text-secondary);margin:8px 0}#ce-global-find .primary{background:var(--accent-primary);color:var(--accent-contrast,var(--bg-primary));font-weight:700;margin-top:8px}#ce-global-find [data-fresults]{display:grid;gap:8px;margin:10px 0}#ce-global-find article{padding:10px;border:1px solid var(--border-subtle);border-radius:9px;font-size:12px}#ce-global-find article p{color:var(--text-secondary)}#ce-global-find [data-fall]{width:100%}';
    document.head.append(st);document.body.append(findPanel);
    findPanel.addEventListener("click",async ev=>{
      if(ev.target.closest("[data-fclose]")){findPanel.classList.remove("open");return}
      
      const one=ev.target.closest("[data-fone]");if(one){await findReplace(one.dataset.fone);return}
      if(ev.target.closest("[data-fall]"))await findReplace("*");
    });
    let findTimer=null;const autoFind=()=>{clearTimeout(findTimer);findTimer=setTimeout(()=>findSearch(),220);};
    findPanel.querySelector("[data-fquery]").addEventListener("input",autoFind);
    findPanel.querySelector("[data-fnovel]").addEventListener("change",autoFind);
    findPanel.querySelector("[data-fmode]").addEventListener("change",autoFind);
    return findPanel;
  }
  async function openGlobalFind(){const p=ensureFindPanel();p.classList.add("open");const d=await findReq("init");p.querySelector("[data-fnovel]").innerHTML='<option value="*">Semua novel</option>'+(d.novels||[]).map(n=>'<option value="'+escFind(n.id)+'">'+escFind(n.title)+'</option>').join("");}
  let findSearchSeq=0;
  async function findSearch(){
    const seq=++findSearchSeq,p=ensureFindPanel(),query=p.querySelector("[data-fquery]").value,novelId=p.querySelector("[data-fnovel]").value,mode=p.querySelector("[data-fmode]").value;
    if(!query){p.querySelector("[data-fsummary]").textContent="Masukkan teks pencarian.";p.querySelector("[data-fresults]").innerHTML="";return;}
    p.querySelector("[data-fsummary]").textContent="Mencari…";p.querySelector("[data-fresults]").innerHTML="";
    try{
      const d=await findReq("search",{query,novelId,mode});
      if(seq!==findSearchSeq||query!==p.querySelector("[data-fquery]").value||novelId!==p.querySelector("[data-fnovel]").value||mode!==p.querySelector("[data-fmode]").value)return;
      if(d.message&&!d.matches){p.querySelector("[data-fsummary]").textContent=d.message;return;}
      const ms=d.matches||[];
      p.querySelector("[data-fsummary]").textContent=(d.total||0)+" kecocokan ditemukan di "+(d.chapters||0)+" bab.";
      p.querySelector("[data-fresults]").innerHTML=ms.map(m=>'<article><b>'+escFind(m.novelTitle)+' · '+escFind(m.chapterTitle)+'</b><p>'+escFind(m.location)+' — '+escFind(m.snippet)+'</p>'+(m.replaceable===false?'<small>Judul novel terdeteksi (pencarian saja).</small>':'<button type="button" data-fone="'+escFind(m.key)+'">Ganti semua di bagian ini</button>')+'</article>').join("")||"Tidak ada hasil.";
      p.querySelector("[data-fall]").disabled=!ms.length;
    }catch(error){if(seq===findSearchSeq)p.querySelector("[data-fsummary]").textContent="Pencarian gagal: "+(error.message||"Kesalahan tidak diketahui");}
  }
  async function findReplace(key){const p=ensureFindPanel(),query=p.querySelector("[data-fquery]").value,replacement=p.querySelector("[data-freplace]").value,mode=p.querySelector("[data-fmode]").value;if(!query)return;if(!confirm(key==="*"?"Ganti semua hasil pencarian?":"Ganti kecocokan terpilih?"))return;p.querySelector("[data-fsummary]").textContent="Menyimpan…";const d=await findReq("replace",{query,replacement,mode,novelId:p.querySelector("[data-fnovel]").value,keys:key==="*"?"*":[key]});p.querySelector("[data-fsummary]").textContent=d.message||"Selesai.";await findSearch();}

  document.addEventListener("selectionchange",()=>{if(canvas&&getSelection()?.rangeCount){const r=getSelection().getRangeAt(0);if(canvas.contains(r.commonAncestorContainer)&&!r.collapsed){range=r.cloneRange();showToolbar(r)}}});
  document.addEventListener("focusin",e=>{if(e.target?.id===CID)attach()});
  document.addEventListener("pointerdown",e=>{if(toolbar&&!toolbar.contains(e.target)&&!canvas?.contains(e.target)&&!notePanel?.contains(e.target))hideToolbar()});
  const observer=new MutationObserver(attach);observer.observe(document.documentElement,{childList:true,subtree:true});
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",attach);else attach();
})();