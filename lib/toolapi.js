import { auth, rateLimit, isOwner } from "./guard.js";
import { nickScan, tgProfile } from "./osint.js";
import { addChat, dossier, ensure, searchText, stats } from "./tgindex.js";
import { crawlChat, runCrawl } from "./tgcrawl.js";
import { PROBE } from "./probe.js";

const LIMITS = { nick: 8, tg: 8, msg: 20, idx: 6, probe: 6 };

const json = (d, s = 200) =>
  new Response(JSON.stringify(d), { status: s, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

export async function handleTool(name, request, env) {
  if (!env.BOT_TOKEN || !env.DB || !env.DB1) return json({ error: "not configured" }, 503);
  const me = await auth(request, env);
  if (!me) return json({ error: "auth" }, 401);
  if (!(await rateLimit(env, me.id, LIMITS[name] || 8))) return json({ error: "Слишком часто. Подожди минуту." }, 429);

  let body = {};
  try { body = await request.json(); } catch (e) {}
  const raw = String(body.u || body.q || body.v || "").trim();
  let u = raw.replace(/^@/, "");

  if (name === "probe") {
    const t = String(body.t || "");
    const fn = PROBE[t];
    if (!fn) return json({ error: "Неизвестный тип" }, 400);
    if (!String(body.v || "").trim()) return json({ error: "Пусто" }, 400);
    try { return json(await fn(String(body.v).trim(), env)); }
    catch (e) { return json({ error: String((e && e.message) || e).slice(0, 160) }, 400); }
  }

  if (name === "nick") {
    let control = false;
    if (raw === "~control" && isOwner(env, me.id)) {
      u = "zq" + crypto.randomUUID().replace(/-/g, "").slice(0, 10);
      control = true;
    }
    if (!/^[A-Za-z0-9_.-]{2,40}$/.test(u)) return json({ error: "Нужен ник: латиница, цифры, _ . -" }, 400);
    const out = await nickScan(u);
    if (control) out.control = true;
    return json(out);
  }

  if (name === "tg") {
    if (!/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(u)) return json({ error: "Нужен юзернейм Telegram: 4–32 символа, латиница, цифры, _" }, 400);
    return json(await tgProfile(u));
  }

  if (name === "msg") {
    if (!raw) return json({ error: "Введи @ник или слова" }, 400);
    await ensure(env);
    if (raw === "~stat") return json({ mode: "stat", stat: await stats(env) });
    if (raw === "~run") {
      if (!isOwner(env, me.id)) return json({ error: "Обход только для владельца" }, 403);
      return json({ mode: "run", ...(await runCrawl(env, 8)) });
    }
    if (/^@?[A-Za-z][A-Za-z0-9_]{3,31}$/.test(raw)) {
      const st = await stats(env);
      if (st.msgs < 50) await runCrawl(env, 2);
      return json({ mode: "user", ...(await dossier(env, u)) });
    }
    const st = await stats(env);
    if (st.msgs < 50) await runCrawl(env, 2);
    return json({ mode: "text", ...(await searchText(env, raw)) });
  }

  if (name === "idx") {
    if (!/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(u)) return json({ error: "Нужен @username открытого чата" }, 400);
    const row = await addChat(env, u.toLowerCase(), me.id);
    const added = await crawlChat(env, u.toLowerCase());
    return json({ u: u.toLowerCase(), dead: !!(row && row.dead), msgs: (row && row.n_msg) || added });
  }

  return json({ error: "unknown tool" }, 404);
}
