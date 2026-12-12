import { auth, rateLimit } from "../../../lib/guard.js";

const json = (d, s = 200) =>
  new Response(JSON.stringify(d), { status: s, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

export const onRequestPost = async ({ request, env }) => {
  if (!env.COLLECTOR_URL || !env.COLLECTOR_KEY) return json({ error: "Коллектор не подключён" }, 503);
  const me = await auth(request, env);
  if (!me) return json({ error: "auth" }, 401);
  if (!(await rateLimit(env, me.id, 6))) return json({ error: "Слишком часто. Подожди минуту." }, 429);

  let body = {};
  try { body = await request.json(); } catch (e) {}
  const q = String(body.q || "").trim();
  if (!q) return json({ error: "Введи ник или ID" }, 400);

  const base = env.COLLECTOR_URL.replace(/\/$/, "");
  const path = q === "~stat" ? "/stat" : "/user?q=" + encodeURIComponent(q);
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 45000);
  try {
    const r = await fetch(base + path, { headers: { "X-Key": env.COLLECTOR_KEY }, signal: ac.signal });
    const j = await r.json();
    return json(j, r.status);
  } catch (e) {
    return json({ error: e.name === "AbortError" ? "Коллектор не ответил за 45 с" : "Коллектор недоступен" }, 504);
  } finally {
    clearTimeout(t);
  }
};
