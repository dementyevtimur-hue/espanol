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
    db.prepare("CREATE TABLE IF NOT EXISTS historial (student TEXT NOT NULL, v TEXT NOT NULL, ts INTEGER NOT NULL)")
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

/* Versiones anteriores de Notas, para poder recuperarlas (página #profe). Se guarda la que se va a sustituir
   si la última copia tiene más de 10 minutos o si el texto nuevo es bastante más corto. */
async function respaldar(db, student, v, ts) {
  if (typeof v !== "string" || !v.trim() || v.length > MAX_VALUE) return;
  await db.prepare("INSERT INTO historial (student, v, ts) SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM historial WHERE student = ? AND v = ?)")
    .bind(student, v, ts, student, v).run();
}
async function antesDeNotas(db, student, nuevo) {
  const old = await db.prepare("SELECT v, ts FROM kv WHERE student = ? AND k = 'notas'").bind(student).first();
  if (!old || !old.v.trim() || old.v === nuevo) return true;
  const last = await db.prepare("SELECT MAX(ts) AS ts FROM historial WHERE student = ?").bind(student).first();
  if (!last || !last.ts || Date.now() - last.ts > 600e3 || nuevo.length < old.v.length * 0.7) await respaldar(db, student, old.v, Date.now());
  return !!nuevo.trim();   /* un texto vacío nunca borra las notas de todos */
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
      return json({ versiones: results || [] });
    }
    const since = Number(new URL(request.url).searchParams.get("since")) || 0;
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
    if (keys.includes("notas") && !(await antesDeNotas(env.DB, student, set.notas))) keys.splice(keys.indexOf("notas"), 1);
    const ts = Date.now();
    if (keys.length) await env.DB.batch(keys.map(k =>
      env.DB.prepare("INSERT INTO kv (student, k, v, ts) VALUES (?, ?, ?, ?) ON CONFLICT (student, k) DO UPDATE SET v = excluded.v, ts = excluded.ts")
        .bind(student, k, set[k], ts)));
    return json({ ts, saved: keys });
  }

  return json({ error: "method" }, 405);
}
