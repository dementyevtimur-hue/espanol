/* Ejercicios de lectura en voz alta: el alumno graba cada frase en la página y el profesor
   la escucha en el mismo ejercicio, desde su dispositivo.
   El audio va a /<alumno>/voz (functions/[student]/voz.js). Por el almacén común (sync.js) solo
   pasa una ficha pequeña, "voz:<lección>:<ejercicio>:<frase>" = {id, dur}: el sonido no cabe
   en localStorage y no hace falta bajarlo cada vez. */
function initVoz({ student, store, isTeacher }){
  const API = "/" + student + "/voz", MAX = 60;             // segundos por frase
  const TYPES = ["audio/mp4;codecs=mp4a.40.2", "audio/webm;codecs=opus", "audio/mp4", "audio/webm"];  // mp4 se oye en todos los navegadores
  const ui = {};                                             // estado pasajero de cada frase: {mode, msg, blob, dur}
  const cache = {};                                          // id de grabación -> promesa de URL
  const player = new Audio();
  let rec = null, playing = null;                            // solo una grabación o reproducción a la vez

  const meta = k => { try{ const m = JSON.parse(store.get(k) || "null"); return m && m.id ? m : null; }catch(e){ return null; } };
  const mmss = s => Math.floor(s/60) + ":" + String(Math.floor(s%60)).padStart(2, "0");
  const btn = (act, cls, text, label) => `<button type="button" class="vz-b ${cls}" data-vz="${act}"${label ? ` aria-label="${label}"` : ""}>${text}</button>`;

  function inner(k){
    const s = ui[k] || {}, m = meta(k), msg = s.msg ? `<span class="vz-m" role="status">${s.msg}</span>` : "";
    if(s.mode === "wait") return `<span class="vz-m">Permite el uso del micrófono…</span>`;
    if(s.mode === "rec") return btn("stop", "rec", `<i class="sq"></i>Parar <span class="vz-t">0:00</span>`);
    if(s.mode === "save") return `<span class="vz-m">Guardando…</span>`;
    if(s.mode === "fail") return btn("retry", "main", "Guardar otra vez") + btn("rec", "", "Grabar de nuevo") + msg;
    if(!m) return btn("rec", "main", `<i class="dot"></i>Grabar`) + msg;
    const on = playing === k;
    return btn(on ? "pause" : "play", "main", on ? `<i class="sq"></i>Parar` : `<i class="tri"></i>Escuchar <span class="vz-t">${mmss(m.dur || 0)}</span>`)
      + btn("again", s.mode === "again" ? "warn" : "redo", s.mode === "again" ? "¿Grabar encima?" : `<i class="dot"></i>Grabar de nuevo`)
      + btn("del", s.mode === "del" ? "warn" : "vz-d", s.mode === "del" ? "¿Borrar?" : "Borrar") + msg;
  }
  const html = k => `<div class="vz" data-vk="${k}">${inner(k)}</div>`;
  function draw(k){
    document.querySelectorAll(".vz").forEach(el => { if(el.dataset.vk === k) el.innerHTML = inner(k); });
    if(rec && rec.k === k) tick();
  }
  const set = (k, s) => { if(s) ui[k] = s; else delete ui[k]; draw(k); };

  /* ---- escuchar ---- */
  function load(k, m){
    if(!cache[m.id]) cache[m.id] = fetch(API + "?k=" + encodeURIComponent(k), { credentials:"same-origin", redirect:"manual", cache:"no-store" })
      .then(r => { if(!r.ok) throw new Error("voz " + r.status); return r.json(); })
      .then(d => { const b = atob(d.data), u = new Uint8Array(b.length); for(let i=0; i<b.length; i++) u[i] = b.charCodeAt(i); return URL.createObjectURL(new Blob([u], { type: d.mime })); })
      .catch(e => { delete cache[m.id]; throw e; });
    return cache[m.id];
  }
  function quiet(){ const k = playing; playing = null; player.pause(); if(k) draw(k); }
  async function play(k){
    const m = meta(k); if(!m) return;
    quiet(); playing = k; set(k, null);
    try{
      const url = await load(k, m);
      if(playing !== k) return;
      player.src = url; await player.play();
    }catch(e){ if(playing === k){ playing = null; set(k, { msg: "No se ha podido abrir la grabación. Prueba otra vez." }); } }
  }
  player.addEventListener("ended", quiet);

  /* ---- grabar ---- */
  function tick(){
    if(!rec || !rec.t0) return;
    const s = (Date.now() - rec.t0) / 1000;
    document.querySelectorAll(".vz").forEach(el => { if(el.dataset.vk === rec.k){ const t = el.querySelector(".vz-t"); if(t) t.textContent = mmss(s); } });
    if(s >= MAX) stop();
  }
  async function record(k){
    if(rec){ if(rec.k !== k) stop(); return; }
    quiet();
    if(!navigator.mediaDevices || !window.MediaRecorder){ set(k, { msg: "Este navegador no puede grabar. Abre la página en Chrome o Safari." }); return; }
    const r = rec = { k }; set(k, { mode: "wait" });
    try{
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      r.stream = stream;
      const type = TYPES.find(t => MediaRecorder.isTypeSupported(t)), parts = [];
      r.mr = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 48000 });
      r.mr.ondataavailable = e => { if(e.data.size) parts.push(e.data); };
      r.mr.onstop = () => {
        const dur = (Date.now() - r.t0) / 1000;
        release(r);
        const blob = new Blob(parts, { type: (r.mr.mimeType || type || "audio/webm").split(";")[0] });
        if(dur < .5 || !blob.size) set(k, { msg: "La grabación es demasiado corta." }); else save(k, blob, dur);
      };
      r.mr.start(); r.t0 = Date.now(); r.iv = setInterval(tick, 250);
      set(k, { mode: "rec" });
    }catch(e){
      release(r);
      set(k, { msg: e && e.name === "NotFoundError" ? "No se encuentra ningún micrófono." : "No hay acceso al micrófono. Permítelo en los ajustes del navegador y prueba otra vez." });
    }
  }
  function release(r){ clearInterval(r.iv); if(r.stream) r.stream.getTracks().forEach(t => t.stop()); if(rec === r) rec = null; }
  function stop(){ if(rec && rec.mr && rec.mr.state !== "inactive") rec.mr.stop(); }

  const b64 = blob => new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(String(f.result).split(",")[1] || ""); f.onerror = no; f.readAsDataURL(blob); });
  const post = body => fetch(API, { method: "POST", credentials: "same-origin", redirect: "manual", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    .then(r => { if(!r.ok) throw new Error("voz " + r.status); });
  async function save(k, blob, dur){
    set(k, { mode: "save" });
    try{
      await post({ k, mime: blob.type, data: await b64(blob) });
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      cache[id] = Promise.resolve(URL.createObjectURL(blob));
      store.set(k, JSON.stringify({ id, dur: Math.round(dur) || 1 }));
      set(k, null);
    }catch(e){ set(k, { mode: "fail", msg: "No se ha podido guardar. Comprueba la conexión.", blob, dur }); }
  }
  /* primer clic: el botón pregunta; segundo clic, antes de 3 s: se hace */
  function sure(k, mode){
    if((ui[k] || {}).mode === mode) return true;
    set(k, { mode }); setTimeout(() => { if((ui[k] || {}).mode === mode) set(k, null); }, 3000);
    return false;
  }
  /* el alumno regraba al momento; al profesor se le pregunta, porque la voz grabada puede ser la del alumno */
  function again(k){ if(!isTeacher() || sure(k, "again")) record(k); }
  async function del(k){
    if(!sure(k, "del")) return;
    if(playing === k) quiet();
    set(k, { mode: "save" });
    try{ await post({ k, borrar: true }); store.set(k, ""); set(k, null); }
    catch(e){ set(k, { msg: "No se ha podido borrar. Prueba otra vez." }); }
  }

  document.addEventListener("click", e => {
    const b = e.target.closest("[data-vz]"); if(!b) return;
    const k = b.closest(".vz").dataset.vk, a = b.dataset.vz;
    if(a === "rec") record(k); else if(a === "again") again(k); else if(a === "stop") stop(); else if(a === "play") play(k); else if(a === "pause") quiet();
    else if(a === "del") del(k); else if(a === "retry"){ const s = ui[k]; if(s && s.blob) save(k, s.blob, s.dur); }
  });
  store.onRemote(keys => keys.forEach(k => { if(k.startsWith("voz:")){ if(playing === k) quiet(); draw(k); } }));
  window.addEventListener("beforeunload", e => { if(rec || Object.values(ui).some(s => s.mode === "save" || s.mode === "fail")){ e.preventDefault(); e.returnValue = ""; } });

  /* Baja de antemano lo ya grabado: en el iPhone el sonido solo arranca si está listo al tocar el botón */
  const warm = root => root.querySelectorAll(".vz").forEach(el => { const m = meta(el.dataset.vk); if(m) load(el.dataset.vk, m).catch(() => {}); });
  return { html, warm };
}
