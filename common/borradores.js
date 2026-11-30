/* Lecciones y deberes en borrador.
   Cada borrador va cifrado (AES-GCM) en la página: el alumno no puede leerlo.
   El profesor escribe su clave una vez en la página #profe (se guarda solo en su
   navegador, no se sincroniza) y ve los borradores. Con «Открыть» se guarda en el
   servidor la llave de ESE borrador ("abierto:<id>"), y el alumno lo ve al momento.
   La llave de un borrador no sirve para abrir los demás. */
function setupDrafts({ student, store, data, onChange }){
  const PK = "profe:" + student;                 // localStorage sin prefijo del alumno: no se sincroniza
  const te = new TextEncoder(), td = new TextDecoder();
  const b64 = u8 => { let s = ""; for(let i=0; i<u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const lsGet = k => { try{ return localStorage.getItem(k); }catch(e){ return null; } };
  const lsSet = (k,v) => { try{ v===null ? localStorage.removeItem(k) : localStorage.setItem(k, v); }catch(e){} };
  const items = (data && data.items) || [];
  const cache = {};

  async function derive(pw, id){
    const base = await crypto.subtle.importKey("raw", te.encode(pw), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name:"PBKDF2", hash:"SHA-256", iterations:150000, salt: te.encode(student + ":" + id) }, base, 256);
    return new Uint8Array(bits);
  }
  async function open(raw, box){
    const k = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
    const pt = await crypto.subtle.decrypt({ name:"AES-GCM", iv: unb64(box.iv) }, k, unb64(box.ct));
    return td.decode(pt);
  }
  const pw = () => lsGet(PK);
  async function keyFor(id){
    const p = pw(); if(!p) return null;
    if(!cache[id]) cache[id] = await derive(p, id);
    return cache[id];
  }

  async function refresh(){
    const out = [];
    const teacher = !!pw();
    for(const it of items){
      const pub = store.get("abierto:" + it.id);
      let obj = null, opened = false;
      if(pub){ try{ obj = JSON.parse(await open(unb64(pub), it)); opened = true; }catch(e){} }
      if(!obj && teacher){ try{ obj = JSON.parse(await open(await keyFor(it.id), it)); }catch(e){} }
      if(obj) out.push({ id: it.id, kind: it.kind, obj, opened });
    }
    onChange(out, teacher);
  }

  return {
    refresh,
    isTeacher: () => !!pw(),
    async login(p){
      if(!data || !data.check) return false;
      try{ if(await open(await derive(p, "__check"), data.check) !== "ok") return false; }catch(e){ return false; }
      lsSet(PK, p); Object.keys(cache).forEach(k=>delete cache[k]); await refresh(); return true;
    },
    async logout(){ lsSet(PK, null); Object.keys(cache).forEach(k=>delete cache[k]); await refresh(); },
    async publish(id){ const k = await keyFor(id); if(!k) return; store.set("abierto:" + id, b64(k)); await refresh(); },
    async hide(id){ store.set("abierto:" + id, ""); await refresh(); }
  };
}
