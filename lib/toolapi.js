import { auth, rateLimit, isOwner } from "./guard.js";
import { nickScan, tgProfile } from "./osint.js";

const json = (d, s = 200) =>
  new Response(JSON.stringify(d), { status: s, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

/* name = "nick": проверка ника на сайтах, name = "tg": разбор публичной страницы Telegram.
   Нужен вход через Telegram, лимит 8 запросов в минуту на человека. */
export async function handleTool(name, request, env) {
  if (!env.BOT_TOKEN || !env.DB) return json({ error: "not configured" }, 503);
  const me = await auth(request, env);
  if (!me) return json({ error: "auth" }, 401);
  if (!(await rateLimit(env, me.id, 8))) return json({ error: "too many" }, 429);

  let body = {};
  try { body = await request.json(); } catch (e) {}
  let u = String(body.u || "").trim().replace(/^@/, "");

  if (name === "nick") {
    /* для владельца: «~control» проверяет случайный несуществующий ник.
       Всё, что при этом отмечено «найден», это ошибка правила сайта. */
    let control = false;
    if (u === "~control" && isOwner(env, me.id)) {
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

  return json({ error: "unknown tool" }, 404);
}
