// Almacén común de notas, palabras y respuestas de cada alumno.
// Ruta: /<alumno>/api  (p. ej. /ilya/api). Cloudflare Access protege /<alumno>/*,
// y aquí se comprueba además la firma del token de Access.
// Necesita una base de datos D1 vinculada al proyecto con el nombre DB.

export const STUDENTS = ["ilya", "rodion"];
const TEAM = "https://clases-espanol-pages.cloudflareaccess.com";
const MAX_VALUE = 200000;
const MAX_PIZARRA = 1000000;   /* una pizarra llena de trazos ocupa más que unas notas */
const maxFor = k => k.startsWith("pizarra:") ? MAX_PIZARRA : MAX_VALUE;

let ready = null;
function setup(db) {
  if (!ready) ready = db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS kv (student TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (student, k))"),
    db.prepare("CREATE INDEX IF NOT EXISTS kv_ts ON kv (student, ts)"),
    db.prepare("CREATE TABLE IF NOT EXISTS historial (student TEXT NOT NULL, v TEXT NOT NULL, ts INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS copias (student TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, ts INTEGER NOT NULL)"),
    db.prepare("CREATE INDEX IF NOT EXISTS copias_k ON copias (student, k, ts)")
  ]).catch(e => { ready = null; throw e; });
  return ready;
}

let certs = null, certsAt = 0;
async function getKeys() {
  if (!certs || Date.now() - certsAt > 3600e3) {
    const r = await fetch(TEAM + "/cdn-cgi/access/certs");
    if (!r.ok) throw new Error("certs");
    certs = (await r.json()).keys || [];
    certsAt = Date.now();
  }
  return certs;
}
const b64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
export async function verifyAccess(req) {
  const jwt = req.headers.get("Cf-Access-Jwt-Assertion");
  if (!jwt) return false;
  const [h, p, s] = jwt.split(".");
  if (!s) return false;
  try {
    const head = JSON.parse(new TextDecoder().decode(b64u(h)));
    const body = JSON.parse(new TextDecoder().decode(b64u(p)));
    if (body.iss !== TEAM || !(body.exp * 1000 > Date.now())) return false;
    const jwk = (await getKeys()).find(k => k.kid === head.kid);
    if (!jwk) { certs = null; return false; }
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64u(s), new TextEncoder().encode(h + "." + p));
  } catch (e) { return false; }
}

/* Traducción automática (palabras de Notas sin traducción) con Workers AI.
   Necesita en el proyecto de Pages un binding de Workers AI llamado AI.
   Las traducciones hechas se guardan en kv con student = "_tr2" ({es, ru}: es lleva artículo si es sustantivo)
   y no se piden dos veces. */
const TR_MODELS = ["@cf/openai/gpt-oss-120b", "@cf/meta/llama-3.3-70b-instruct-fp8-fast"];
const TR_SYS = "Ты двуязычный словарь испанский → русский для студента, который учит испанский (уровень B2). " +
  "Тебе дают JSON-массив испанских слов и выражений. Для каждого верни объект {\"es\": ..., \"ru\": ...}. " +
  "es — то же испанское слово или выражение. Если это существительное или сочетание, которое начинается с существительного, и артикля нет, " +
  "добавь определенный артикль: el, la, los или las (sequía → la sequía, reserva de petróleo → la reserva de petróleo). " +
  "Для существительных женского рода, которые берут el (agua, hambre), пиши «el agua (f.)». " +
  "Если артикль уже есть или это не существительное (глагол, прилагательное, наречие, фраза), верни строку без изменений. Само слово не меняй. " +
  "ru — короткий словарный перевод на русский: 1–3 варианта через запятую, без пояснений и примеров. Глагол переводи инфинитивом, существительное — в именительном падеже, артикль не переводи. " +
  "Устойчивое сочетание переводи целиком; если нужно, уточни в скобках, например «вспыхнуть (о пожаре)». " +
  "Не используй букву «ё», всегда пиши «е». " +
  "Ответь только JSON-объектом, где ключ — исходная испанская строка точно как в запросе, а значение — объект {\"es\", \"ru\"}.";
function aiText(r) {
  if (!r) return "";
  if (typeof r === "string") return r;
  if (typeof r.response === "string") return r.response;
  if (r.response && typeof r.response === "object") return JSON.stringify(r.response);
  const c = r.choices && r.choices[0] && r.choices[0].message && r.choices[0].message.content;
  if (c) return c;
  if (Array.isArray(r.output)) return r.output.flatMap(o => Array.isArray(o && o.content) ? o.content : []).map(x => (x && x.text) || "").join("");
  if (r.result) return aiText(r.result);
  return "";
}
/* El modelo puede añadir texto o razonamiento alrededor: se prueba el bloque {...} completo y luego el último. */
function parseObj(t) {
  const tries = [];
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) tries.push(t.slice(a, b + 1));
  const c = t.lastIndexOf("{", b);
  if (c > a && b > c) tries.push(t.slice(c, b + 1));
  for (const x of tries) { try { const o = JSON.parse(x); if (o && typeof o === "object" && !Array.isArray(o)) return o; } catch (e) {} }
  return null;
}
const ART = /^(el|la|los|las|lo|un|una|unos|unas)\s+/i;
const bare = x => x.toLowerCase().replace(/\s*\((?:f|m)\.?\)\s*$/, "").replace(ART, "").replace(/\s+/g, " ").trim();
/* El modelo solo puede añadir el artículo (y «(f.)»): si cambia la palabra, se queda la original. */
function fixEs(src, es) {
  if (typeof es !== "string" || !es.trim()) return src;
  es = es.trim();
  if (bare(es) !== bare(src)) return src;
  return src[0] === src[0].toLowerCase() ? es[0].toLowerCase() + es.slice(1) : es;
}
const clean = t => String(t || "").trim().replace(/ё/g, "е").replace(/Ё/g, "Е");
const trKey = w => w.toLowerCase().replace(/\s+/g, " ").trim();
async function translate(env, words) {
  words = [...new Set(words.filter(w => typeof w === "string").map(w => w.replace(/\s+/g, " ").trim()).filter(w => w && w.length <= 80))].slice(0, 30);
  const tr = {};
  if (!words.length) return { tr };
  const keys = words.map(trKey);
  const { results } = await env.DB.prepare(`SELECT k, v FROM kv WHERE student = '_tr2' AND k IN (${keys.map(() => "?").join(",")})`).bind(...keys).all();
  const cached = {};
  (results || []).forEach(r => { try { const o = JSON.parse(r.v); if (o && o.ru) cached[r.k] = o; } catch (e) {} });
  const need = words.filter(w => !cached[trKey(w)]);
  words.forEach(w => { const c = cached[trKey(w)]; if (c) tr[w] = { es: fixEs(w, c.es), ru: c.ru }; });
  if (!need.length) return { tr };
  if (!env.AI) return { tr, error: "no ai" };
  for (const model of TR_MODELS) {
    try {
      const r = await env.AI.run(model, { messages: [{ role: "system", content: TR_SYS }, { role: "user", content: JSON.stringify(need) }], max_tokens: 2000, temperature: 0.2 });
      const obj = parseObj(aiText(r)), got = {};
      if (!obj) continue;
      Object.keys(obj).forEach(k => {
        const v = obj[k], ru = clean(typeof v === "string" ? v : v && v.ru);
        if (ru) got[trKey(k)] = { es: typeof v === "object" && v ? clean(v.es) : "", ru };
      });
      const fresh = need.filter(w => got[trKey(w)]);
      if (!fresh.length) continue;
      const ts = Date.now();
      await env.DB.batch(fresh.map(w => env.DB.prepare("INSERT INTO kv (student, k, v, ts) VALUES ('_tr2', ?, ?, ?) ON CONFLICT (student, k) DO UPDATE SET v = excluded.v, ts = excluded.ts").bind(trKey(w), JSON.stringify(got[trKey(w)]), ts)));
      fresh.forEach(w => { const g = got[trKey(w)]; tr[w] = { es: fixEs(w, g.es), ru: g.ru }; });
      return { tr, model };
    } catch (e) { /* probar el siguiente modelo */ }
  }
  return { tr, error: "ai failed" };
}

/* Nada de lo escrito se pierde al sustituirlo:
   - Notas: versiones anteriores en "historial" (se recuperan en la página #profe);
   - lo demás (respuestas, palabras del glosario, pizarras…): versiones anteriores en "copias".
   Se guarda la versión que se va a sustituir si hace más de 10 minutos de la última copia o si se quita bastante texto. */
const lineas = t => t.split("\n").map(l => l.trim()).filter(Boolean);
async function respaldar(db, student, v, ts) {
  if (typeof v !== "string" || !v.trim() || v.length > MAX_VALUE) return;
  await db.prepare("INSERT INTO historial (student, v, ts) SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM historial WHERE student = ? AND v = ?)")
    .bind(student, v, ts, student, v).run();
}
const DIA = /^\d{1,2} de [a-záéíóú]+$/;
/* Líneas de Notas con su día: [{ d: "27 de diciembre", l: "la marea - прилив" }] */
function porDias(t) {
  let d = "";
  return lineas(t).flatMap(l => { if (DIA.test(l)) { d = l; return []; } return [{ d, l }]; });
}
/* Dos personas escriben a la vez: al texto nuevo se le añaden las líneas que otro dispositivo
   guardó mientras tanto (están en el servidor, pero no en lo último que este dispositivo había recibido). */
export function unirNotas(base, actual, nuevo) {
  const id = x => x.d + "|" + x.l, enBase = new Set(porDias(base).map(id)), enNuevo = new Set(porDias(nuevo).map(id));
  const faltan = porDias(actual).filter(x => !enBase.has(id(x)) && !enNuevo.has(id(x)));
  if (!faltan.length) return nuevo;
  const out = nuevo.split("\n");
  faltan.forEach(({ d, l }) => {
    if (!d) { out.push(l); return; }
    let i = out.findIndex(x => x.trim() === d);
    if (i < 0) { out.unshift(d, l, ""); return; }
    let fin = i + 1;
    while (fin < out.length && !DIA.test(out[fin].trim())) fin++;
    while (fin > i + 1 && !out[fin - 1].trim()) fin--;
    out.splice(fin, 0, l);
  });
  return out.join("\n");
}
/* Devuelve el texto de Notas que hay que guardar, o null si no hay que guardar nada */
async function prepararNotas(db, student, nuevo, base) {
  const old = await db.prepare("SELECT v FROM kv WHERE student = ? AND k = 'notas'").bind(student).first();
  if (!old || !old.v.trim()) return nuevo;
  if (!nuevo.trim()) return null;              /* un texto vacío nunca borra las notas de todos */
  if (old.v === nuevo) return nuevo;
  const v = typeof base === "string" ? unirNotas(base, old.v, nuevo) : nuevo, quedan = new Set(lineas(v));
  const last = await db.prepare("SELECT MAX(ts) AS ts FROM historial WHERE student = ?").bind(student).first();
  if (!last || !last.ts || Date.now() - last.ts > 600e3 || lineas(old.v).filter(l => !quedan.has(l)).length >= 2) await respaldar(db, student, old.v, Date.now());
  return v;
}
async function copiar(db, student, set, keys) {
  const ks = keys.filter(k => k !== "notas" && !k.startsWith("voz:"));
  if (!ks.length) return;
  for (let i = 0; i < ks.length; i += 40) {
    const part = ks.slice(i, i + 40), q = part.map(() => "?").join(",");
    const { results: olds } = await db.prepare(`SELECT k, v FROM kv WHERE student = ? AND k IN (${q})`).bind(student, ...part).all();
    const { results: lasts } = await db.prepare(`SELECT k, MAX(ts) AS ts FROM copias WHERE student = ? AND k IN (${q}) GROUP BY k`).bind(student, ...part).all();
    const at = Object.fromEntries((lasts || []).map(r => [r.k, r.ts])), now = Date.now();
    const go = (olds || []).filter(r => r.v && r.v !== "[]" && r.v !== set[r.k]
      && (set[r.k].length < r.v.length * 0.7 || (!r.k.startsWith("pizarra:") && now - (at[r.k] || 0) > 600e3)));
    if (go.length) await db.batch(go.map(r => db.prepare("INSERT INTO copias (student, k, v, ts) VALUES (?, ?, ?, ?)").bind(student, r.k, r.v, now)));
  }
}

/* 27-12-2026: las Notas de Ilya se borraron por un error. Las palabras que el glosario había traducido siguen en
   "_tr" y "_tr2" con su fecha; se reúnen una sola vez en "glosario:rescate" y el glosario las vuelve a mostrar. */
async function rescatar(db, student) {
  if (student !== "ilya") return;
  if (await db.prepare("SELECT 1 AS x FROM kv WHERE student = ? AND k = 'glosario:rescate'").bind(student).first()) return;
  const { results: trs } = await db.prepare("SELECT k, v, ts FROM kv WHERE student IN ('_tr', '_tr2') ORDER BY ts").all();
  const { results: mias } = await db.prepare("SELECT student, k, v FROM kv WHERE k IN ('glosario:tr2', 'notas')").all();
  const deIlya = {}, deOtros = new Set();
  (mias || []).forEach(r => {
    if (r.k === "notas") { if (r.student !== student) lineas(r.v).forEach(l => deOtros.add(trKey(l.split(/\s+-\s+|\s*[–—=]\s*/)[0]))); return; }
    let o = {}; try { o = JSON.parse(r.v) || {}; } catch (e) {}
    Object.keys(o).forEach(w => { if (r.student === student) deIlya[trKey(w)] = { w, ...(o[w] || {}) }; else deOtros.add(trKey(w)); });
  });
  const out = {};
  (trs || []).forEach(r => {
    if (deOtros.has(r.k) && !deIlya[r.k]) return;
    let t = null; try { t = JSON.parse(r.v); } catch (e) {}
    const x = t && typeof t === "object" ? t : { ru: r.v };
    const o = out[r.k] = out[r.k] || { w: (deIlya[r.k] || {}).w || r.k, ts: r.ts };
    if (x.es) o.es = x.es; if (x.ru) o.ru = x.ru;
  });
  Object.keys(deIlya).forEach(k => { if (!out[k]) out[k] = { ...deIlya[k], ts: 0 }; });
  /* Se quitan las palabras a medio escribir ("la mar" → "la marea" en los dos minutos siguientes) */
  const ks = Object.keys(out).sort(), medias = new Set();
  ks.forEach((k, i) => {
    for (let j = i + 1; j < ks.length && j < i + 20 && ks[j].startsWith(k); j++)
      if (/\p{L}/u.test(ks[j][k.length]) && out[ks[j]].ts >= out[k].ts && out[ks[j]].ts - out[k].ts < 120e3) { medias.add(k); break; }
  });
  const list = Object.keys(out).filter(k => !medias.has(k)).map(k => out[k]);
  if (!list.length) return;
  await db.prepare("INSERT INTO kv (student, k, v, ts) VALUES (?, 'glosario:rescate', ?, ?) ON CONFLICT (student, k) DO NOTHING").bind(student, JSON.stringify(list), Date.now()).run();
}

/* Las mismas palabras vuelven también al propio texto de Notas, cada una en su día ("la marea - прилив"). Una sola vez:
   después, lo que se borre a mano se queda borrado. */
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const palabraDe = l => trKey(l.split(/\s+-\s+|\s*[–—=]\s*/)[0]).replace(ART, "").replace(/\s*\((?:f|m)\.?\)$/, "");
async function volverANotas(db, student) {
  if (student !== "ilya") return;
  if (await db.prepare("SELECT 1 AS x FROM kv WHERE student = '_hecho' AND k = ?").bind("notas:" + student).first()) return;
  const row = await db.prepare("SELECT v FROM kv WHERE student = ? AND k = 'glosario:rescate'").bind(student).first();
  if (!row) return;
  const old = await db.prepare("SELECT v FROM kv WHERE student = ? AND k = 'notas'").bind(student).first(), actual = old ? old.v : "";
  const hay = new Set(lineas(actual).map(palabraDe)), dias = {};
  const f = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid" });
  JSON.parse(row.v).forEach(x => {
    const es = x.es && x.es.replace(ART, "").toLowerCase().startsWith(x.w.replace(ART, "").toLowerCase()) ? x.es : x.w, k = palabraDe(es);
    if (!k || hay.has(k)) return;
    hay.add(k);
    const d = f.format(new Date(x.ts || Date.UTC(2026, 11, 16)));
    (dias[d] = dias[d] || []).push(x.ru ? es + " - " + x.ru : es);
  });
  const cab = d => Number(d.slice(8)) + " de " + MESES[Number(d.slice(5, 7)) - 1];
  const vuelven = Object.keys(dias).sort().reverse().map(d => [cab(d), ...dias[d]].join("\n")).join("\n\n");
  const ts = Date.now(), pasos = [db.prepare("INSERT INTO kv (student, k, v, ts) VALUES ('_hecho', ?, '1', ?) ON CONFLICT (student, k) DO NOTHING").bind("notas:" + student, ts)];
  if (vuelven) {
    await respaldar(db, student, actual, ts);
    pasos.push(db.prepare("INSERT INTO kv (student, k, v, ts) VALUES (?, 'notas', ?, ?) ON CONFLICT (student, k) DO UPDATE SET v = excluded.v, ts = excluded.ts")
      .bind(student, actual.trim() ? unirNotas("", vuelven, actual) : vuelven, ts));
  }
  await db.batch(pasos);
}

export const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

export async function onRequest({ request, env, params }) {
  const student = params.student;
  if (!STUDENTS.includes(student)) return json({ error: "not found" }, 404);
  if (!(await verifyAccess(request))) return json({ error: "no access" }, 401);
  if (!env.DB) return json({ error: "no db" }, 503);
  await setup(env.DB);

  if (request.method === "GET") {
    if (new URL(request.url).searchParams.has("historial")) {
      const { results } = await env.DB.prepare("SELECT v, ts FROM historial WHERE student = ? ORDER BY ts DESC LIMIT 60").bind(student).all();
      let error = "";
      try { await rescatar(env.DB, student); await volverANotas(env.DB, student); } catch (e) { error = String(e && e.message || e); }
      const cuenta = await env.DB.prepare("SELECT (SELECT COUNT(*) FROM kv WHERE student = '_tr') AS tr, (SELECT COUNT(*) FROM kv WHERE student = '_tr2') AS tr2").first();
      const res = await env.DB.prepare("SELECT v FROM kv WHERE student = ? AND k = 'glosario:rescate'").bind(student).first();
      return json({ versiones: results || [], estado: { ...cuenta, rescate: res ? JSON.parse(res.v).length : 0, error } });
    }
    const since = Number(new URL(request.url).searchParams.get("since")) || 0;
    if (!since) try { await rescatar(env.DB, student); await volverANotas(env.DB, student); } catch (e) { console.error(e); }
    const { results } = await env.DB.prepare("SELECT k, v, ts FROM kv WHERE student = ? AND ts > ?")
      .bind(student, since).all();
    return json({ now: Date.now(), items: results });
  }

  if (request.method === "POST") {
    let data;
    try { data = await request.json(); } catch (e) { return json({ error: "bad json" }, 400); }
    if (data && Array.isArray(data.traducir)) return json(await translate(env, data.traducir));
    if (data && typeof data.respaldo === "string") { await respaldar(env.DB, student, data.respaldo, Date.now()); return json({ ok: true }); }
    const set = data && typeof data.set === "object" ? data.set : {};
    const keys = Object.keys(set).filter(k => k.length <= 200 && typeof set[k] === "string" && set[k].length <= maxFor(k)).slice(0, 500);
    const merged = {};
    if (keys.includes("notas")) {
      const v = await prepararNotas(env.DB, student, set.notas, data.base && data.base.notas);
      if (v === null) keys.splice(keys.indexOf("notas"), 1);
      else if (v !== set.notas) merged.notas = set.notas = v;
    }
    await copiar(env.DB, student, set, keys);
    const ts = Date.now();
    if (keys.length) await env.DB.batch(keys.map(k =>
      env.DB.prepare("INSERT INTO kv (student, k, v, ts) VALUES (?, ?, ?, ?) ON CONFLICT (student, k) DO UPDATE SET v = excluded.v, ts = excluded.ts")
        .bind(student, k, set[k], ts)));
    return json({ ts, saved: keys, merged });
  }

  return json({ error: "method" }, 405);
}
