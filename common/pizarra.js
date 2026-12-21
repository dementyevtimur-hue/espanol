/* Pizarra: una pizarra blanca por clase (botón «Pizarra» a la derecha, debajo de Notas).
   Se dibuja con el ratón, el trackpad (pulsado o arrastre con tres dedos), el dedo o el lápiz.
   Los trazos se guardan como vectores en el almacén común (store, clave "pizarra:<id de la clase>"),
   así se ven en todos los dispositivos (el alumno los ve a los pocos segundos).
   El botón está siempre a la vista (como Notas) y abre la pizarra en una pestaña nueva (?pizarra=<id>):
   en una clase, la pizarra de esa clase; en las demás páginas, una pizarra general.
   Uso: initPizarra(store, () => id de la clase abierta o null); y llamar a window.__pzUpdate() al cambiar de página. */
function initPizarra(store, currentId){
  const only = new URLSearchParams(location.search).get("pizarra");   /* pestaña solo con la pizarra */
  const W = 1600, H = 1000;                      /* espacio lógico de la pizarra (16:10) */
  const COLORS = ["#1d1d1d", "#1f5fbf", "#d23a2a", "#2e8b3e"];
  const SIZES = [3, 6, 12];                      /* grosor del lápiz */
  const TEXT = [30, 44, 64];                     /* tamaño del texto según el grosor */
  const css = `
#pz-tab{position:fixed;right:0;top:calc(50% + 66px);z-index:60;writing-mode:vertical-rl;background:#34506E;color:#fff;border:0;border-radius:10px 0 0 10px;padding:14px 9px;font:inherit;font-size:14px;font-weight:600;letter-spacing:.04em;cursor:pointer;display:none;align-items:center;gap:8px;box-shadow:-2px 2px 10px rgba(0,0,0,.18)}
#pz-tab.on{display:flex}
html.pz-only, html.pz-only body{overflow:hidden}
html.pz-only body > *:not(#pz){display:none !important}
#pz-tab:hover{background:#263D55}
#pz{position:fixed;inset:0;z-index:80;background:#E7EBEF;display:none;flex-direction:column;color:#1d1d1d;color-scheme:light}
#pz.open{display:flex}
.pz-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:6px;padding:8px 10px;background:#fff;border-bottom:1px solid #d5dbe1;box-shadow:0 2px 8px rgba(0,0,0,.06)}
.pz-bar b{font-family:var(--f-display,inherit);font-size:18px;margin-right:6px}
.pz-g{display:flex;align-items:center;gap:4px;padding:0 6px;border-right:1px solid #e3e7eb}
.pz-g:last-child{border-right:0}
.pz-b{font:inherit;font-size:14px;min-width:38px;height:38px;padding:0 10px;border:1px solid #d5dbe1;border-radius:8px;background:#fff;color:#1d1d1d;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px}
.pz-b:hover{background:#f1f4f7}
.pz-b[aria-pressed="true"]{background:#34506E;border-color:#34506E;color:#fff}
.pz-b svg{width:18px;height:18px}
.pz-c{width:28px;height:28px;border-radius:50%;border:3px solid #fff;box-shadow:0 0 0 1px #c9d0d7;cursor:pointer;padding:0}
.pz-c[aria-pressed="true"]{box-shadow:0 0 0 2px #34506E}
.pz-s{display:inline-block;border-radius:50%;background:currentColor}
.pz-b.warn{background:#d23a2a;border-color:#d23a2a;color:#fff}
.pz-stage{position:relative;flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:12px}
.pz-board{position:relative;background:#fff;box-shadow:0 4px 18px rgba(0,0,0,.14);border-radius:6px;touch-action:none}
.pz-board canvas{position:absolute;inset:0;width:100%;height:100%;border-radius:6px;touch-action:none;cursor:crosshair}
.pz-board.t canvas{cursor:text}
.pz-board.e canvas{cursor:cell}
.pz-in{position:absolute;z-index:2;border:1px dashed #9aa6b2;background:rgba(255,255,255,.9);outline:none;padding:0 4px;font-family:var(--f-body,system-ui),sans-serif;min-width:120px;line-height:1.2}
@media (max-width:640px){.pz-bar b{display:none}.pz-b{min-width:34px;height:34px;padding:0 8px}.pz-g{padding:0 3px}}`;
  const st = document.createElement("style"); st.textContent = css; document.head.append(st);

  const ico = {
    pen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg>',
    text: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 6V4h14v2M12 4v16M9 20h6"/></svg>',
    eraser: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M16 3l5 5-11 11H5l-2-2L16 3zM9 19h12"/></svg>',
    undo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
    board: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="transform:rotate(90deg)"><rect x="3" y="4" width="18" height="12" rx="1"/><path d="M8 20l4-4 4 4"/></svg>'
  };

  const tab = document.createElement("button");
  tab.id = "pz-tab"; tab.type = "button"; tab.innerHTML = ico.board + "Pizarra";
  const pz = document.createElement("div");
  pz.id = "pz"; pz.setAttribute("role", "dialog"); pz.setAttribute("aria-label", "Pizarra");
  pz.innerHTML = `<div class="pz-bar">
      <b>Pizarra</b>
      <div class="pz-g">
        <button type="button" class="pz-b" data-tool="pen" title="Lápiz (P)" aria-label="Lápiz">${ico.pen}</button>
        <button type="button" class="pz-b" data-tool="text" title="Texto (T)" aria-label="Texto">${ico.text}</button>
        <button type="button" class="pz-b" data-tool="eraser" title="Borrador (E)" aria-label="Borrador">${ico.eraser}</button>
      </div>
      <div class="pz-g">${COLORS.map((c,i)=>`<button type="button" class="pz-c" data-color="${i}" style="background:${c}" aria-label="Color ${i+1}"></button>`).join("")}</div>
      <div class="pz-g">${SIZES.map((s,i)=>`<button type="button" class="pz-b" data-size="${i}" aria-label="Grosor ${i+1}"><span class="pz-s" style="width:${4+i*4}px;height:${4+i*4}px"></span></button>`).join("")}</div>
      <div class="pz-g">
        <button type="button" class="pz-b" data-act="undo" title="Deshacer (⌘Z)" aria-label="Deshacer">${ico.undo}</button>
        <button type="button" class="pz-b" data-act="clear" title="Borrar todo" aria-label="Borrar todo">${ico.trash}</button>
      </div>
      <div class="pz-g"><button type="button" class="pz-b" data-act="close" title="Cerrar (Esc)" aria-label="Cerrar" style="font-size:20px">×</button></div>
    </div>
    <div class="pz-stage"><div class="pz-board"><canvas></canvas></div></div>`;
  document.body.append(tab, pz);

  const stage = pz.querySelector(".pz-stage"), board = pz.querySelector(".pz-board"), cv = board.querySelector("canvas"), ctx = cv.getContext("2d");
  let id = null, key = null, strokes = [], undo = [], tool = "pen", color = 0, size = 1, scale = 1, cur = null, saveT = null, input = null;
  const recentAdd = new Map(), recentDel = new Map();   /* para mezclar con cambios que llegan de otro dispositivo */
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  /* ---------- datos ---------- */
  const enc = pts => { const o = []; let px = 0, py = 0; pts.forEach(([x,y], i)=>{ x = Math.round(x); y = Math.round(y); o.push(i ? x-px : x, i ? y-py : y); px = x; py = y; }); return o; };
  const dec = a => { const o = []; let x = 0, y = 0; for(let i=0; i<a.length; i+=2){ x += a[i]; y += a[i+1]; o.push([x,y]); } return o; };
  function load(){
    let d = null; try{ d = JSON.parse(store.get(key) || "null"); }catch(e){}
    return (d && Array.isArray(d.s) ? d.s : []).map(s => s.k === "p" ? { ...s, pts: dec(s.p || []) } : s);
  }
  function save(){
    clearTimeout(saveT);
    saveT = setTimeout(()=>{ if(key) store.set(key, JSON.stringify({ v: 1, s: strokes.map(({pts, ...s}) => s.k === "p" ? { ...s, p: enc(pts) } : s) })); }, 250);
  }
  const mark = (m, sid) => m.set(sid, Date.now());
  const fresh = m => { const t = Date.now() - 20000; m.forEach((v,k)=>{ if(v < t) m.delete(k); }); return m; };
  function remote(){
    const r = load(), have = new Set(r.map(s=>s.i));
    fresh(recentAdd); fresh(recentDel);
    const keep = strokes.filter(s => recentAdd.has(s.i) && !have.has(s.i));
    strokes = r.filter(s => !recentDel.has(s.i)).concat(keep);
    if(keep.length) save();
    draw();
  }

  /* ---------- dibujo ---------- */
  function layout(){
    const r = stage.getBoundingClientRect(), pad = 24;
    let w = r.width - pad, h = r.height - pad;
    if(w / h > W / H) w = h * W / H; else h = w * H / W;
    board.style.width = w + "px"; board.style.height = h + "px";
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    scale = w / W;
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
    draw();
  }
  function path(s){
    const p = s.pts;
    ctx.strokeStyle = s.c; ctx.lineWidth = s.w; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.beginPath();
    if(p.length === 1){ ctx.fillStyle = s.c; ctx.arc(p[0][0], p[0][1], s.w/2, 0, Math.PI*2); ctx.fill(); return; }
    ctx.moveTo(p[0][0], p[0][1]);
    for(let i=1; i<p.length-1; i++){ const mx = (p[i][0]+p[i+1][0])/2, my = (p[i][1]+p[i+1][1])/2; ctx.quadraticCurveTo(p[i][0], p[i][1], mx, my); }
    ctx.lineTo(p[p.length-1][0], p[p.length-1][1]);
    ctx.stroke();
  }
  const font = z => `${z}px ${getComputedStyle(document.body).fontFamily || "sans-serif"}`;
  function text(s){ ctx.fillStyle = s.c; ctx.font = font(s.z); ctx.textBaseline = "top"; String(s.t).split("\n").forEach((l,i)=>ctx.fillText(l, s.x, s.y + i*s.z*1.2)); }
  function draw(){
    ctx.save(); ctx.setTransform(1,0,0,1,0,0); ctx.clearRect(0, 0, cv.width, cv.height); ctx.restore();
    strokes.forEach(s => s.k === "p" ? path(s) : text(s));
    if(cur) path(cur);
  }

  /* RDP: menos puntos, misma forma */
  function simplify(p, eps){
    if(p.length < 3) return p;
    const d2 = (q, a, b) => { const dx = b[0]-a[0], dy = b[1]-a[1], l = dx*dx + dy*dy; let t = l ? ((q[0]-a[0])*dx + (q[1]-a[1])*dy) / l : 0; t = Math.max(0, Math.min(1, t)); const x = a[0]+t*dx - q[0], y = a[1]+t*dy - q[1]; return x*x + y*y; };
    const keep = new Uint8Array(p.length); keep[0] = keep[p.length-1] = 1;
    const stack = [[0, p.length-1]];
    while(stack.length){ const [a, b] = stack.pop(); let m = 0, mi = -1; for(let i=a+1; i<b; i++){ const d = d2(p[i], p[a], p[b]); if(d > m){ m = d; mi = i; } } if(m > eps*eps){ keep[mi] = 1; stack.push([a, mi], [mi, b]); } }
    return p.filter((_, i) => keep[i]);
  }
  const pos = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) / scale, (e.clientY - r.top) / scale]; };

  /* borrador: quita los trazos que toca */
  function hit(s, [x, y], r){
    if(s.k === "t"){ ctx.font = font(s.z); const lines = String(s.t).split("\n"), w = Math.max(...lines.map(l=>ctx.measureText(l).width)); return x > s.x - r && x < s.x + w + r && y > s.y - r && y < s.y + lines.length*s.z*1.2 + r; }
    const p = s.pts, rr = (r + s.w/2) ** 2;
    for(let i=0; i<p.length; i++){
      const a = p[i], b = p[i+1] || a, dx = b[0]-a[0], dy = b[1]-a[1], l = dx*dx + dy*dy;
      let t = l ? ((x-a[0])*dx + (y-a[1])*dy) / l : 0; t = Math.max(0, Math.min(1, t));
      const ex = a[0]+t*dx - x, ey = a[1]+t*dy - y; if(ex*ex + ey*ey <= rr) return true;
    }
    return false;
  }
  let erased = null;
  function erase(pt){
    const gone = strokes.filter(s => hit(s, pt, 10));
    if(!gone.length) return;
    gone.forEach(s => { erased.push({ s, idx: strokes.indexOf(s) }); mark(recentDel, s.i); });
    strokes = strokes.filter(s => !gone.includes(s));
    draw();
  }

  cv.addEventListener("pointerdown", e => {
    if(e.button !== 0 && e.pointerType === "mouse") return;
    if(input){ commitText(); return; }
    e.preventDefault();
    const pt = pos(e);
    if(tool === "text"){ openText(pt); return; }
    cv.setPointerCapture(e.pointerId);
    if(tool === "eraser"){ erased = []; erase(pt); return; }
    cur = { i: uid(), k: "p", c: COLORS[color], w: SIZES[size], pts: [pt] };
    draw();
  });
  cv.addEventListener("pointermove", e => {
    if(tool === "eraser" && erased){ (e.getCoalescedEvents ? e.getCoalescedEvents() : [e]).forEach(ev => erase(pos(ev))); return; }
    if(!cur) return;
    (e.getCoalescedEvents ? e.getCoalescedEvents() : [e]).forEach(ev => {
      const p = pos(ev), l = cur.pts[cur.pts.length-1];
      if(Math.hypot(p[0]-l[0], p[1]-l[1]) >= 1.5 / Math.max(scale, .3)) cur.pts.push(p);
    });
    draw();
  });
  const end = () => {
    if(erased){ if(erased.length){ undo.push({ a: "del", items: erased }); save(); } erased = null; return; }
    if(!cur) return;
    cur.pts = simplify(cur.pts, 0.8);
    strokes.push(cur); mark(recentAdd, cur.i); undo.push({ a: "add", i: cur.i });
    cur = null; draw(); save();
  };
  cv.addEventListener("pointerup", end);
  cv.addEventListener("pointercancel", end);
  cv.addEventListener("lostpointercapture", end);

  /* texto */
  function openText(pt){
    input = document.createElement("textarea");
    input.className = "pz-in"; input.rows = 1;
    const z = TEXT[size];
    /* el texto del cuadro cae justo donde quedará dibujado (borde 1px + margen 4px, interlineado 1.2) */
    Object.assign(input.style, { left: (pt[0]*scale - 5) + "px", top: (pt[1] - z*0.1)*scale - 1 + "px", fontSize: z*scale + "px", color: COLORS[color] });
    input.dataset.x = pt[0]; input.dataset.y = pt[1]; input.dataset.z = z; input.dataset.c = COLORS[color];
    board.append(input);
    const grow = () => { input.style.height = "auto"; input.style.height = input.scrollHeight + "px"; input.style.width = "auto"; input.style.width = Math.max(120, input.scrollWidth + 8) + "px"; };
    input.addEventListener("input", grow); grow();
    input.addEventListener("keydown", e => {
      if(e.key === "Escape"){ e.preventDefault(); e.stopPropagation(); input.value = ""; commitText(); }
      else if(e.key === "Enter" && !e.shiftKey){ e.preventDefault(); commitText(); }
    });
    input.addEventListener("blur", () => setTimeout(commitText, 0));
    setTimeout(() => input && input.focus(), 0);
  }
  function commitText(){
    if(!input) return;
    const el = input; input = null;
    const t = el.value.replace(/\s+$/, "");
    if(t){ const s = { i: uid(), k: "t", c: el.dataset.c, z: +el.dataset.z, x: Math.round(+el.dataset.x), y: Math.round(+el.dataset.y), t };
      strokes.push(s); mark(recentAdd, s.i); undo.push({ a: "add", i: s.i }); save(); }
    el.remove(); draw();
  }

  /* ---------- barra ---------- */
  function setTool(t){ if(input) commitText(); tool = t; board.className = "pz-board" + (t === "text" ? " t" : t === "eraser" ? " e" : ""); pz.querySelectorAll("[data-tool]").forEach(b => b.setAttribute("aria-pressed", b.dataset.tool === t)); }
  function setColor(i){ color = i; pz.querySelectorAll("[data-color]").forEach(b => b.setAttribute("aria-pressed", +b.dataset.color === i)); if(tool === "eraser") setTool("pen"); }
  function setSize(i){ size = i; pz.querySelectorAll("[data-size]").forEach(b => b.setAttribute("aria-pressed", +b.dataset.size === i)); }
  function doUndo(){
    const u = undo.pop(); if(!u) return;
    if(u.a === "add"){ strokes = strokes.filter(s => s.i !== u.i); mark(recentDel, u.i); }
    else { [...u.items].sort((a,b)=>a.idx-b.idx).forEach(({s, idx}) => { strokes.splice(Math.min(idx, strokes.length), 0, s); recentDel.delete(s.i); mark(recentAdd, s.i); }); }
    draw(); save();
  }
  let armed = null;
  const clearBtn = pz.querySelector('[data-act="clear"]');
  function doClear(){
    if(!strokes.length) return;
    if(!armed){ clearBtn.classList.add("warn"); clearBtn.title = "Pulsa otra vez para borrar todo"; armed = setTimeout(()=>{ armed = null; clearBtn.classList.remove("warn"); clearBtn.title = "Borrar todo"; }, 3000); return; }
    clearTimeout(armed); armed = null; clearBtn.classList.remove("warn"); clearBtn.title = "Borrar todo";
    undo.push({ a: "del", items: strokes.map((s, idx) => ({ s, idx })) });
    strokes.forEach(s => mark(recentDel, s.i)); strokes = []; draw(); save();
  }
  pz.querySelector(".pz-bar").addEventListener("click", e => {
    const b = e.target.closest("button"); if(!b) return;
    if(b.dataset.tool) setTool(b.dataset.tool);
    else if(b.dataset.color) setColor(+b.dataset.color);
    else if(b.dataset.size) setSize(+b.dataset.size);
    else if(b.dataset.act === "undo") doUndo();
    else if(b.dataset.act === "clear") doClear();
    else if(b.dataset.act === "close") close();
  });

  /* ---------- abrir / cerrar ---------- */
  const MES = ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
  function name(i){ const m = /(\d{4})-(\d{2})-(\d{2})/.exec(i || ""); return m ? "Pizarra · " + (+m[3]) + " " + MES[+m[2]-1] : "Pizarra"; }
  function open(force){
    id = force || currentId() || "general";
    key = "pizarra:" + id; strokes = load(); undo = []; recentAdd.clear(); recentDel.clear();
    pz.classList.add("open"); document.documentElement.style.overflow = "hidden";
    layout(); tab.setAttribute("aria-expanded", "true");
  }
  function close(){
    if(input) commitText();
    if(saveT){ clearTimeout(saveT); saveT = null; store.set(key, JSON.stringify({ v: 1, s: strokes.map(({pts, ...s}) => s.k === "p" ? { ...s, p: enc(pts) } : s) })); }
    if(only){ window.close(); return; }
    pz.classList.remove("open"); document.documentElement.style.overflow = ""; tab.setAttribute("aria-expanded", "false"); tab.focus();
  }
  /* el botón abre la pizarra en otra pestaña (siempre la misma: si ya está abierta, se reutiliza) */
  tab.addEventListener("click", () => {
    const i = currentId() || "general";
    const u = new URL(location.href); u.search = "?pizarra=" + encodeURIComponent(i); u.hash = "";
    const w = window.open(u.href, "pizarra-" + location.pathname.split("/").filter(Boolean)[0]);
    if(w) w.focus(); else open();   /* si el navegador bloquea la pestaña, se abre aquí */
  });
  window.addEventListener("resize", () => { if(pz.classList.contains("open")) layout(); });
  document.addEventListener("keydown", e => {
    if(!pz.classList.contains("open") || input) return;
    if(e.key === "Escape" && !only){ e.preventDefault(); close(); return; }
    if((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z"){ e.preventDefault(); doUndo(); return; }
    if(e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if(k === "p") setTool("pen"); else if(k === "t") setTool("text"); else if(k === "e") setTool("eraser");
  });
  store.onRemote(keys => { if(key && keys.includes(key) && pz.classList.contains("open")) remote(); });
  setTool("pen"); setColor(0); setSize(1);

  if(only){
    document.documentElement.classList.add("pz-only");
    pz.querySelector(".pz-bar b").textContent = document.title = name(only);
    window.__pzUpdate = () => {};
    open(only);
    return;
  }
  window.__pzUpdate = () => { tab.classList.add("on"); if(pz.classList.contains("open") && (currentId() || "general") !== id) close(); };
  window.__pzUpdate();
}
