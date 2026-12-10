const strip = (t) => String(t).replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const sha256hex = async (t) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((x) => x.toString(16).padStart(2, "0")).join("");

async function handleInline(env, q) {
  const answer = (results) => tgApi(env, "answerInlineQuery", { inline_query_id: q.id, results, cache_time: 0, is_personal: true });
  const art = (id, title, desc, text) => ({
    type: "article",
    id,
    title,
    description: desc,
    input_message_content: { message_text: text, parse_mode: "HTML", link_preview_options: { is_disabled: true } },
  });
  const text = (q.query || "").trim();
  if (!text) return answer([art("hint", "Что проверить?", "Ссылка, IP, домен, email, ник, номер, крипто-адрес, координаты, хеш", H_(HELP))]);

  const u = await getUser(env, q.from.id);
  const free = u.unlimited || isOwner(env, q.from.id);
  if (!free && u.credits < 1) return answer([art("nocred", "Запросы закончились", "Открой приложение: там бесплатные на сегодня и пакеты", "Запросы закончились. Открой приложение бота: там можно забрать бесплатные на сегодня или купить пакет.")]);

  const key = "ic:" + (await sha256hex(text)).slice(0, 32);
  let out = await env.DB.get(key);
  if (!out) {
    out = await Promise.race([analyze(text), new Promise((r) => setTimeout(() => r("__timeout"), 9000))]);
    if (out === "__timeout") return answer([art("slow", "Сервисы отвечают слишком долго", "Попробуй ещё раз через несколько секунд", "Не удалось получить результат вовремя. Попробуй ещё раз.")]);
    if (out) await env.DB.put(key, out, { expirationTtl: 600 });
  }
  if (!out) return answer([art("none", "Не нашёл, что тут проверять", "Нужна ссылка, IP, домен, email, ник, номер, адрес кошелька, координаты или хеш", "Не нашёл, что тут проверять.")]);
  const lines = out.split("\n").filter((x) => x.trim());
  const title = strip(lines[0] || "Результат").slice(0, 100);
  const desc = lines.slice(1, 3).map(strip).join(" · ").slice(0, 200);
  return answer([art("r" + (await sha256hex(text)).slice(0, 20), title, desc || "Нажми, чтобы отправить результат в чат", out)]);
}

async function handleChosen(env, c) {
  if (!c.result_id || c.result_id[0] !== "r") return;
  const uid = c.from.id;
  const u = await getUser(env, uid);
  if (u.unlimited || isOwner(env, uid)) return;
  await env.DB1.prepare("UPDATE users SET credits = credits - 1 WHERE id = ? AND credits >= 1").bind(uid).run();
}

async function webhook(request, env, waitUntil) {
  if (!env.WEBHOOK_SECRET || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET)
    return json({ error: "forbidden" }, 403);

  let up;
  try {
    up = await request.json();
  } catch (e) {
    return json({ error: "bad json" }, 400);
  }

  if (up.inline_query) { waitUntil(handleInline(env, up.inline_query)); return json({ ok: true }); }
  if (up.chosen_inline_result) { waitUntil(handleChosen(env, up.chosen_inline_result)); return json({ ok: true }); }

  if (up.pre_checkout_query) {
    const q = up.pre_checkout_query;
    const [item, uid] = String(q.invoice_payload || "").split("|");
    const it = ITEMS[item];
    let ok = !!it && q.currency === "XTR" && q.total_amount === it.price && String(q.from.id) === uid;
    if (ok && it.type === "viz") {
      const u = await getUser(env, q.from.id);
      if (owns(env, u, item)) ok = false;
    }
    await tgApi(env, "answerPreCheckoutQuery", ok
      ? { pre_checkout_query_id: q.id, ok: true }
      : { pre_checkout_query_id: q.id, ok: false, error_message: "Покупка недоступна. Обнови приложение и попробуй снова." });
    return json({ ok: true });
  }

  if (up.business_connection) {
    const bc = up.business_connection;
    const c = {
      uid: bc.user.id,
      chat: bc.user_chat_id,
      enabled: bc.is_enabled !== false,
      can_reply: bc.rights ? bc.rights.can_reply !== false : bc.can_reply !== false,
    };
    await env.DB.put("bc:" + bc.id, JSON.stringify(c), { expirationTtl: 7776000 });
    await getUser(env, bc.user.id);
    try {
      await tgApi(env, "sendMessage", {
        chat_id: bc.user_chat_id,
        text: c.enabled
          ? c.can_reply
            ? "Бот подключён к твоему аккаунту. В любом личном чате ответь командой /check на сообщение со ссылкой, IP, доменом, email, ником, номером, крипто-адресом, координатами, хешем или файлом, и результат придёт в чат."
            : "Бот подключён, но у него нет права отвечать. Включи «Управление сообщениями» в настройках автоматизации чатов."
          : "Бот отключён от аккаунта.",
      });
    } catch (e) {}
    return json({ ok: true });
  }

  if (up.business_message) {
    const bm = up.business_message;
    waitUntil((async () => {
      if (!(await handleDot(env, bm, bm.business_connection_id)))
        await handleCheck(env, bm, bm.business_connection_id);
    })());
    return json({ ok: true });
  }

  const m = up.message;
  if (!m) return json({ ok: true });

  if (m.successful_payment) {
    const sp = m.successful_payment;
    const uid = m.from.id;
    const seen = "ch:" + sp.telegram_payment_charge_id;
    if (await env.DB.get(seen)) return json({ ok: true });

    const [item, pid] = String(sp.invoice_payload || "").split("|");
    const it = ITEMS[item];
    if (it && sp.currency === "XTR" && sp.total_amount === it.price && String(uid) === pid) {
      const u = await getUser(env, uid);
      if (it.type === "viz") {
        u.owned[item] = Date.now();
        await env.DB1.prepare("UPDATE users SET owned = ? WHERE id = ?").bind(JSON.stringify(u.owned), uid).run();
      } else {
        await env.DB1.prepare("UPDATE users SET credits = credits + ? WHERE id = ?").bind(it.requests, uid).run();
      }
      await env.DB.put(seen, JSON.stringify({ uid, item, amount: sp.total_amount, ts: Date.now() }));
      try {
        await tgApi(env, "sendMessage", {
          chat_id: uid,
          text: it.type === "viz" ? `Готово: «${it.title}» открыт навсегда.` : `Готово: добавлено ${it.requests} запросов.`,
        });
      } catch (e) {}
    }
    return json({ ok: true });
  }

  const text = (m.text || "").trim();
  try {
    const af = m.chat && m.chat.type === "private" && m.from && text.match(/^\.afk(?:\s+([\s\S]+))?$/i);
    if (af) {
      await tgApi(env, "sendMessage", { chat_id: m.chat.id, text: await setGlobalAfk(env, m.from.id, (af[1] || "").trim()) });
    } else if (text.startsWith("/info")) {
      const g = await env.DB.get("afk_global:" + m.from.id);
      let msg = `📊 <b>Ваш статус:</b>\nГлобальный AFK: ${g ? "🟢 Включен" : "🔴 Выключен"}`;
      if (g) msg += `\nТекст: ${g}`;
      msg += `\n\n<i>В бизнес-чатах статус отображается отдельно для каждого диалога.</i>`;
      await tgApi(env, "sendMessage", { chat_id: m.chat.id, text: msg, parse_mode: "HTML" });
    } else if (CMD.test(text)) {
      waitUntil(handleCheck(env, m, null));
    } else if (text.startsWith("/paysupport")) {
      await tgApi(env, "sendMessage", { chat_id: m.chat.id, text: `По оплате и возвратам: ${env.SUPPORT || "владельцу бота"}.` });
    } else if (text.startsWith("/start")) {
      await tgApi(env, "sendMessage", env.APP_URL
        ? { chat_id: m.chat.id, text: "OSINT Hub", reply_markup: { inline_keyboard: [[{ text: "Открыть приложение", web_app: { url: env.APP_URL } }]] } }
        : { chat_id: m.chat.id, text: "Открой приложение через меню бота." });
    }
  } catch (e) {}
  return json({ ok: true });
}

export async function onRequest(context) {
  const { request: req, env } = context;
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\/?/, "").replace(/\/$/, "");
  if (!env.BOT_TOKEN || !env.DB || !env.DB1) return json({ error: "not configured" }, 503);

  if (path === "viz-open" && req.method === "GET") return vizOpen(url, env);

  if (path === "stats" && req.method === "GET") {
    const r = await env.DB1.prepare("SELECT COUNT(*) AS n FROM users").first();
    return json({ users: (r && r.n) || 0 });
  }

  if (req.method !== "POST") return json({ error: "method" }, 405);
  if (path === "webhook") return webhook(req, env, (p) => context.waitUntil(Promise.resolve(p).catch(() => {})));

  const me = await auth(req, env);
  if (!me) return json({ error: "auth" }, 401);

  let body = {};
  try { body = await req.json(); } catch (e) {}
  const u = await getUser(env, me.id);

  if (path === "me") return json(view(env, u));

  if (path === "claim") {
    const r = await env.DB1.prepare("UPDATE users SET credits = credits + ?, day = ? WHERE id = ? AND day != ?")
      .bind(DAILY, today(), me.id, today()).run();
    if (!r.meta.changes) return json({ error: "already" }, 409);
    return json(view(env, await getUser(env, me.id)));
  }

  if (path === "spend") {
    if (u.unlimited || isOwner(env, me.id)) return json(view(env, u));
    const r = await env.DB1.prepare("UPDATE users SET credits = credits - 1 WHERE id = ? AND credits >= 1").bind(me.id).run();
    if (!r.meta.changes) return json({ error: "no requests" }, 402);
    return json(view(env, await getUser(env, me.id)));
  }

  if (path === "invoice") {
    const it = ITEMS[body.item];
    if (!it) return json({ error: "unknown item" }, 400);
    if (it.type === "viz" && owns(env, u, body.item)) return json({ error: "already owned" }, 409);
    try {
      const r = await tgApi(env, "createInvoiceLink", {
        title: it.title,
        description: it.desc,
        payload: body.item + "|" + me.id,
        currency: "XTR",
        prices: [{ label: it.title, amount: it.price }],
      });
      return json({ link: r.result });
    } catch (e) {
      return json({ error: "invoice failed" }, 502);
    }
  }

  if (path === "viz") {
    const it = ITEMS[body.id];
    if (!it || it.type !== "viz") return json({ error: "unknown" }, 400);
    if (!owns(env, u, body.id)) return json({ error: "locked" }, 403);
    const html = await env.DB.get(it.kv);
    if (!html) return json({ error: "not uploaded" }, 404);
    return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  }

  if (path === "viz-token") return vizToken(env, me, body);

  if (path.startsWith("admin")) {
    if (!isOwner(env, me.id)) return json({ error: "forbidden" }, 403);

    if (path === "admin/find") {
      const un = String(body.username || "").replace(/^@/, "").trim();
      if (!un) return json({ error: "нет юзернейма" }, 400);
      let r;
      try {
        r = await tgApi(env, "getChat", { chat_id: "@" + un });
      } catch (e) {
        return json({ error: e.message || "не найден" }, 404);
      }
      const id = r.result && r.result.id;
      if (!id) return json({ error: "не найден" }, 404);
      await env.DB1.prepare("INSERT OR IGNORE INTO users (id, credits) VALUES (?, 0)").bind(id).run();
      if (body.unlimited != null)
        await env.DB1.prepare("UPDATE users SET unlimited = ? WHERE id = ?").bind(body.unlimited ? 1 : 0, id).run();
      if (body.add)
        await env.DB1.prepare("UPDATE users SET credits = credits + ? WHERE id = ?").bind(Number(body.add) | 0, id).run();
      return json({ ok: true, id, name: ((r.result.first_name || "") + " " + (r.result.last_name || "")).trim(), username: r.result.username || un });
    }

    if (path === "admin/users") {
      const rows = await env.DB1.prepare("SELECT id, credits, unlimited, day, created_at FROM users ORDER BY created_at DESC LIMIT 200").all();
      const stat = await env.DB1.prepare("SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM users WHERE unlimited = 1) AS unl, (SELECT COUNT(*) FROM jobs) AS jobs, (SELECT COUNT(*) FROM ledger) AS ops").first();
      const kl = await env.DB.list({ prefix: "viz:" });
      return json({ users: rows.results || [], stat, viz: (kl.keys || []).map((k) => k.name) });
    }

    if (path === "admin/viz-upload") {
      const id = String(body.id || "sledy");
      const it = ITEMS[id];
      if (!it || it.type !== "viz") return json({ error: "unknown" }, 400);
      const html = String(body.html || "");
      if (html.length < 500) return json({ error: "Файл пустой или слишком маленький" }, 400);
      if (isHub(html)) return json({ error: "Это главная страница хаба, а не визуализатор" }, 400);
      if (!/<\/html>\s*$/i.test(html)) return json({ error: "Файл обрезан: в конце нет </html> (получено " + html.length + " символов)" }, 400);
      if (html.length > 20000000) return json({ error: "Файл больше 20 МБ" }, 413);
      await env.DB.put(it.kv, html);
      return json({ ok: true, size: html.length });
    }

    if (path === "admin/set") {
      const id = Number(body.id);
      if (!id) return json({ error: "bad id" }, 400);
      await env.DB1.prepare("INSERT OR IGNORE INTO users (id, credits) VALUES (?, 0)").bind(id).run();
      if (body.credits != null)
        await env.DB1.prepare("UPDATE users SET credits = ? WHERE id = ?").bind(Math.max(0, Number(body.credits) | 0), id).run();
      if (body.add)
        await env.DB1.prepare("UPDATE users SET credits = credits + ? WHERE id = ?").bind(Number(body.add) | 0, id).run();
      if (body.unlimited != null)
        await env.DB1.prepare("UPDATE users SET unlimited = ? WHERE id = ?").bind(body.unlimited ? 1 : 0, id).run();
      if (body.owned)
        await env.DB1.prepare("UPDATE users SET owned = ? WHERE id = ?").bind(JSON.stringify({ sledy: Date.now() }), id).run();
      const row = await env.DB1.prepare("SELECT id, credits, unlimited FROM users WHERE id = ?").bind(id).first();
      return json({ ok: true, user: row });
    }

    if (path === "admin/self") {
      await env.DB1.prepare("UPDATE users SET unlimited = 1 WHERE id = ?").bind(me.id).run();
      return json(view(env, await getUser(env, me.id)));
    }

    if (path === "admin/revoke") {
      const id = Number(body.id) || me.id;
      const n = await vizRevoke(env, id);
      return json({ ok: true, killed: n });
    }

    return json({ error: "unknown admin route" }, 404);
  }

  return json({ error: "not found" }, 404);
}
