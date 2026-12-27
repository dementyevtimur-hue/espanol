// Grabaciones de voz de los ejercicios de lectura. Ruta: /<alumno>/voz
//   GET  ?k=<clave>                 -> { mime, data }   (data = audio en base64)
//   POST { k, mime, data }          -> guarda (una grabación por frase, la nueva sustituye a la anterior)
//   POST { k, borrar: true }        -> borra
// Mismo acceso que api.js. Tabla aparte: así el audio no entra en la sincronización de kv.
import { STUDENTS, verifyAccess, json } from "./api.js";

const KEY = /^voz:[\w:.-]{1,150}$/;
const MIME = /^audio\/(mp4|webm|ogg|aac|mpeg)$/;
const MAX_AUDIO = 1500000;   /* una fila de D1 admite 2 MB; un minuto ocupa bastante menos */

let ready = null;
function setup(db) {
  if (!ready) ready = db.prepare("CREATE TABLE IF NOT EXISTS voz (student TEXT NOT NULL, k TEXT NOT NULL, mime TEXT NOT NULL, data TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (student, k))")
    .run().catch(e => { ready = null; throw e; });
  return ready;
}

export async function onRequest({ request, env, params }) {
  const student = params.student;
  if (!STUDENTS.includes(student)) return json({ error: "not found" }, 404);
  if (!(await verifyAccess(request))) return json({ error: "no access" }, 401);
  if (!env.DB) return json({ error: "no db" }, 503);
  await setup(env.DB);

  if (request.method === "GET") {
    const k = new URL(request.url).searchParams.get("k") || "";
    const row = await env.DB.prepare("SELECT mime, data FROM voz WHERE student = ? AND k = ?").bind(student, k).first();
    return row ? json(row) : json({ error: "not found" }, 404);
  }

  if (request.method === "POST") {
    let d;
    try { d = await request.json(); } catch (e) { return json({ error: "bad json" }, 400); }
    if (!d || typeof d.k !== "string" || !KEY.test(d.k)) return json({ error: "bad key" }, 400);
    if (d.borrar === true) {
      await env.DB.prepare("DELETE FROM voz WHERE student = ? AND k = ?").bind(student, d.k).run();
      return json({ ok: true });
    }
    if (typeof d.mime !== "string" || !MIME.test(d.mime) || typeof d.data !== "string" || !d.data) return json({ error: "bad audio" }, 400);
    if (d.data.length > MAX_AUDIO) return json({ error: "too big" }, 413);
    await env.DB.prepare("INSERT INTO voz (student, k, mime, data, ts) VALUES (?, ?, ?, ?, ?) ON CONFLICT (student, k) DO UPDATE SET mime = excluded.mime, data = excluded.data, ts = excluded.ts")
      .bind(student, d.k, d.mime, d.data, Date.now()).run();
    return json({ ok: true });
  }

  return json({ error: "method" }, 405);
}
