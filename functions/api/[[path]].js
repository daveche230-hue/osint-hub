import { auth, isOwner } from "../../lib/guard.js";
import { analyze, analyzeFile, HELP } from "../../lib/check.js";
const DAILY = 5,
  TTL = 600,
  ITEMS = {
    sledy: {
      type: "viz",
      title: "Следы: полная версия",
      desc: "Доска расследований: карточки, связи, 2D и 3D граф без ограничений.",
      price: 250,
      kv: "viz:sledy",
    },
    pack_20: {
      type: "pack",
      title: "20 запросов",
      desc: "Пакет из 20 запросов к инструментам.",
      requests: 20,
      price: 30,
    },
    pack_60: {
      type: "pack",
      title: "60 запросов",
      desc: "Пакет из 60 запросов к инструментам.",
      requests: 60,
      price: 80,
    },
    pack_200: {
      type: "pack",
      title: "200 запросов",
      desc: "Пакет из 200 запросов к инструментам.",
      requests: 200,
      price: 220,
    },
  };
const json = (d, s = 200) =>
  new Response(JSON.stringify(d), {
    status: s,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
const page = (t, s) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0;background:#0a0c11;color:#8593a3;font:15px/1.5 system-ui;padding:60px 24px;text-align:center"><b style="color:#eef2f6;display:block;font-size:17px;margin-bottom:8px">Не открылось</b>${t}`,
    {
      status: s,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    },
  );
const isHub = (s) =>
  /<title>\s*OSINT Hub\s*<\/title>/i.test(String(s).slice(0, 4000));
const DEBUG_GUARD = false;
const GUARD = `<script>(function(){var box;function show(t){if(!box){box=document.createElement('div');box.style.cssText='position:fixed;z-index:2147483647;left:8px;right:8px;top:8px;max-height:70vh;overflow:auto;display:flex;flex-direction:column;gap:4px';(document.body||document.documentElement).appendChild(box)}var d=document.createElement('pre');d.style.cssText='margin:0;padding:8px;background:#300;color:#fbb;font:12px monospace;white-space:pre-wrap;word-break:break-all';d.textContent=t;box.appendChild(d)}window.addEventListener('error',function(e){show('ERR: '+(e.message||'error')+' @'+(e.lineno||'')+':'+(e.colno||'')+' '+String(e.filename||'').slice(-40))});window.addEventListener('unhandledrejection',function(e){show('PROMISE: '+((e.reason&&e.reason.message)||e.reason))});window.addEventListener('DOMContentLoaded',function(){setTimeout(function(){var ss=document.querySelectorAll('script'),big='',i;for(i=0;i<ss.length;i++){var s=ss[i].textContent||'';if(s.length>big.length)big=s}show('scripts: '+ss.length+', main len: '+big.length+' | head: '+big.slice(0,40).replace(/\\n/g,' ')+' | tail: '+big.slice(-80).replace(/\\n/g,' '));try{new Function(big)}catch(x){show('SYNTAX: '+x.message)}},0)});setTimeout(function(){var p=document.getElementById('splash');if(p){show('init не завершился за 5 с');p.remove()}},5000)})()<\/script>`;
async function tgApi(e, m, b) {
  const r = await fetch(`https://api.telegram.org/bot${e.BOT_TOKEN}/${m}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(b),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description || "telegram error");
  return j;
}
const today = () => new Date().toISOString().slice(0, 10);
async function getUser(e, id) {
  let u = await e.DB1.prepare("SELECT * FROM users WHERE id = ?")
    .bind(id)
    .first();
  if (!u) {
    await e.DB1.prepare(
      "INSERT OR IGNORE INTO users (id, credits) VALUES (?, 0)",
    )
      .bind(id)
      .run();
    u = { id, credits: 0, day: "", owned: "{}", unlimited: 0 };
  }
  u.owned = JSON.parse(u.owned || "{}");
  return u;
}
const owns = (e, u, i) => isOwner(e, u.id) || !!u.owned[i];
function publicItems() {
  const o = {};
  for (const [k, v] of Object.entries(ITEMS))
    o[k] = {
      type: v.type,
      title: v.title,
      price: v.price,
      requests: v.requests || 0,
    };
  return o;
}
function view(e, u) {
  const t = today(),
    c = u.day !== t,
    n = Math.max(
      0,
      Math.floor((Date.parse(t + "T00:00:00Z") + 86400000 - Date.now()) / 1000),
    ),
    owned = Object.keys(ITEMS).filter(
      (k) => ITEMS[k].type === "viz" && owns(e, u, k),
    );
  return {
    id: u.id,
    requests: u.credits,
    unlimited: !!u.unlimited,
    admin: isOwner(e, u.id),
    canClaim: c,
    nextClaimSec: c ? 0 : n,
    owned,
    daily: DAILY,
    items: publicItems(),
  };
}
async function vizOpen(url, e) {
  const t = url.searchParams.get("t");
  if (!t || !/^[a-f0-9]{32}$/.test(t))
    return page("Нет токена. Открой доску заново из приложения.", 400);
  const raw = await e.DB.get("vt:" + t);
  if (!raw)
    return page(
      "Ссылка недействительна или устарела. Открой доску заново из приложения.",
      404,
    );
  const { id, uid, board } = JSON.parse(raw);
  let html = null,
    where = "";
  if (id === "lite") {
    where = "демо: положи файл в public/viz/sledy-lite.html";
    try {
      const a = await e.ASSETS.fetch(
        new Request(new URL("/viz/sledy-lite.html", url), {
          redirect: "follow",
        }),
      );
      if (a.ok) {
        const txt = await a.text();
        if (!isHub(txt) && txt.length > 500) html = txt;
      }
    } catch (err) {}
  } else if (ITEMS[id] && ITEMS[id].kv) {
    where = "полная версия: загрузи файл в KV по ключу " + ITEMS[id].kv;
    const txt = await e.DB.get(ITEMS[id].kv);
    if (txt && !isHub(txt)) html = txt;
  }
  if (!html) return page("Файл визуализатора не найден (" + where + ").", 404);
  if (!/<\/html>\s*$/i.test(html))
    return page(
      "Файл визуализатора обрезан (" +
        html.length +
        " символов, нет &lt;/html&gt; в конце). Загрузи его заново целиком.",
      500,
    );
  if (DEBUG_GUARD) {
    const m = /<body[^>]*>/i.exec(html);
    if (m) {
      const at = m.index + m[0].length;
      html = html.slice(0, at) + GUARD + html.slice(at);
    } else {
      html = GUARD + html;
    }
  }
  let extra = `<div style="position:fixed;right:8px;bottom:6px;font:10px monospace;opacity:.3;pointer-events:none;z-index:2147483647">ID ${Number(uid)}</div>`;
  if (board) {
    extra += `<script>setTimeout(()=>window.__importBoard&&window.__importBoard(${JSON.stringify(board).replace(/</g, "\\u003c")}),600)<\/script>`;
  }
  const i = html.lastIndexOf("</body>");
  html = i < 0 ? html + extra : html.slice(0, i) + extra + html.slice(i);
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
      "Referrer-Policy": "no-referrer",
    },
  });
}
async function vizToken(e, me, b) {
  const id = String(b.id || "lite");
  if (id !== "lite") {
    const it = ITEMS[id];
    if (!it || it.type !== "viz") return json({ error: "unknown" }, 400);
    const u = await getUser(e, me.id);
    if (!owns(e, u, id)) return json({ error: "locked" }, 403);
  }
  const t = crypto.randomUUID().replace(/-/g, "");
  await e.DB.put(
    `vt:${t}`,
    JSON.stringify({ id, uid: me.id, board: b.board || null }),
    { expirationTtl: TTL },
  );
  await e.DB.put(`vtu:${me.id}:${t}`, "1", { expirationTtl: TTL });
  return json({ token: t });
}
async function vizRevoke(e, uid) {
  const keys = [],
    a = await e.DB.list({ prefix: `vtu:${uid}:` });
  for (const k of a.keys || []) {
    const t = k.name.slice(`vtu:${uid}:`.length);
    keys.push(k.name, "vt:" + t);
  }
  const b = await e.DB.list({ prefix: `vtm:${uid}:` });
  for (const k of b.keys || []) keys.push(k.name);
  for (const k of keys) await e.DB.delete(k);
  return keys.length;
}
const CMD = /^\/(check|chek|c|чек)(?:@\w+)?(?:\s+([\s\S]+))?$/i;
async function bizConn(e, id) {
  const raw = await e.DB.get("bc:" + id);
  if (raw) return JSON.parse(raw);
  try {
    const r = (
      await tgApi(e, "getBusinessConnection", { business_connection_id: id })
    ).result;
    const c = {
      uid: r.user.id,
      chat: r.user_chat_id,
      enabled: r.is_enabled !== false,
      can_reply: r.rights
        ? r.rights.can_reply !== false
        : r.can_reply !== false,
    };
    await e.DB.put("bc:" + id, JSON.stringify(c), { expirationTtl: 7776000 });
    return c;
  } catch (err) {
    return null;
  }
}
const H_ = (t) =>
  String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
async function handleCheck(e, m, bcid) {
  const cm = (m.text || m.caption || "").trim().match(CMD);
  if (!cm || !m.from) return;
  let owner = m.from.id;
  if (bcid) {
    const conn = await bizConn(e, bcid);
    if (
      !conn ||
      !conn.enabled ||
      conn.can_reply === false ||
      String(conn.uid) !== String(m.from.id)
    )
      return;
    owner = conn.uid;
  }
  const biz = bcid ? { business_connection_id: bcid } : {},
    send = (t, x) =>
      tgApi(e, "sendMessage", {
        chat_id: m.chat.id,
        text: t,
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        ...biz,
        ...(x || {}),
      }),
    privately = async (t) => {
      try {
        await tgApi(e, "sendMessage", {
          chat_id: owner,
          text: t,
          parse_mode: "HTML",
        });
      } catch (err) {
        if (!bcid)
          try {
            await send(t);
          } catch (err2) {}
      }
    };
  const u = await getUser(e, owner),
    free = u.unlimited || isOwner(e, owner);
  if (!free && u.credits < 1)
    return privately(
      "Запросы закончились. Открой приложение: там можно забрать бесплатные на сегодня или купить пакет.",
    );
  const rp = m.reply_to_message,
    arg = (cm[2] || "").trim();
  let text = arg;
  const src = rp || null;
  if (!text && src) {
    text = src.text || src.caption || "";
    for (const ent of [
      ...(src.entities || []),
      ...(src.caption_entities || []),
    ])
      if (ent.type === "text_link" && ent.url) text += "\n" + ent.url;
  }
  const doc = !arg && ((src && src.document) || m.document),
    photo = !arg && !doc && ((src && src.photo) || m.photo);
  try {
    await tgApi(e, "sendChatAction", {
      chat_id: m.chat.id,
      action: "typing",
      ...biz,
    });
  } catch (err) {}
  let out = null;
  try {
    if (doc) {
      if (doc.file_size && doc.file_size > 20 * 1024 * 1024)
        return privately("Файл больше 20 МБ, Telegram не отдаёт такие боту.");
      const f = (await tgApi(e, "getFile", { file_id: doc.file_id })).result,
        r = await fetch(
          `https://api.telegram.org/file/bot${e.BOT_TOKEN}/${f.file_path}`,
        );
      if (!r.ok) return privately("Не удалось скачать файл.");
      out = await analyzeFile(await r.arrayBuffer(), doc.file_name || "");
    } else {
      out = await analyze(text);
      if (!out && photo)
        return privately(
          "Фото в Telegram сжато, метаданные в нём стёрты. Отправь снимок «как файл», и я прочитаю EXIF.",
        );
    }
  } catch (err) {
    return privately(
      "Ошибка проверки: " + String((err && err.message) || err).slice(0, 200),
    );
  }
  if (!out) return privately(text ? "Не нашёл, что тут проверять." : HELP);
  const to = rp ? rp.message_id : m.message_id;
  try {
    await send(out, { reply_parameters: { message_id: to } });
  } catch (err) {
    try {
      await send(out);
    } catch (err2) {
      if (bcid) {
        try {
          await tgApi(e, "sendMessage", {
            chat_id: m.chat.id,
            text: out,
            parse_mode: "HTML",
            link_preview_options: { is_disabled: true },
          });
        } catch (err3) {
          return privately(
            "Не удалось отправить в чат, результат здесь:\n\n" + out,
          );
        }
      } else {
        const why = String((err2 && err2.message) || err2);
        return privately(
          "Не получилось отправить в чат (" +
            H_(why.slice(0, 120)) +
            "). Результат здесь:\n\n" +
            out,
        );
      }
    }
  }
  if (!free)
    await e.DB1.prepare(
      "UPDATE users SET credits = credits - 1 WHERE id = ? AND credits >= 1",
    )
      .bind(owner)
      .run();
}
const DOT = /^\.(spam|repeat|type|del|id|afk)(?:\s+([\s\S]+))?$/i,
  MAX_REPEAT = 15,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  afkCache = new Map();
async function handleDot(e, m, bcid) {
  if (!m.from) return false;
  const conn = await bizConn(e, bcid);
  if (!conn || !conn.enabled) return false;
  if (String(conn.uid) !== String(m.from.id)) {
    if (m.from.is_bot || conn.can_reply === false) return true;
    const afk = await e.DB.get("afk:" + conn.uid);
    if (afk) {
      const chatKey = `${conn.uid}:${m.chat.id}`,
        now = Date.now();
      if (!afkCache.has(chatKey) || now - afkCache.get(chatKey) > 10000) {
        afkCache.set(chatKey, now);
        try {
          await tgApi(e, "sendMessage", {
            chat_id: m.chat.id,
            text: afk,
            business_connection_id: bcid,
          });
        } catch (err) {}
      }
    }
    return true;
  }
  const cm = (m.text || "").trim().match(DOT);
  if (!cm || conn.can_reply === false) return false;
  const cmd = cm[1].toLowerCase(),
    arg = (cm[2] || "").trim(),
    chat = m.chat.id,
    biz = { business_connection_id: bcid },
    say = (t) => tgApi(e, "sendMessage", { chat_id: chat, text: t, ...biz }),
    priv = async (t) => {
      try {
        await tgApi(e, "sendMessage", { chat_id: conn.uid, text: t });
      } catch (err) {}
    },
    del = (ids) =>
      tgApi(e, "deleteBusinessMessages", {
        business_connection_id: bcid,
        message_ids: ids,
      }),
    delCmd = async () => {
      try {
        await del([m.message_id]);
      } catch (err) {}
    };
  if (cmd === "spam" || cmd === "repeat") {
    const mm = arg.match(/^(\d+)\s+([\s\S]+)$/);
    if (!mm) {
      await priv("Формат: .spam 5 привет");
      return true;
    }
    const n = Math.min(Math.max(Number(mm[1]), 1), MAX_REPEAT);
    await delCmd();
    for (let i = 0; i < n; i++) {
      try {
        await say(mm[2]);
      } catch (err) {
        break;
      }
      if (i < n - 1) await sleep(1100);
    }
    if (Number(mm[1]) > MAX_REPEAT)
      await priv(`Отправил ${n}: потолок за раз ${MAX_REPEAT}.`);
    return true;
  }
  if (cmd === "type") {
    if (!arg) return true;
    const text = arg.slice(0, 200),
      steps = Math.min(text.length, 12);
    await delCmd();
    let msg = null;
    for (let i = 1; i <= steps; i++) {
      const part = text.slice(0, Math.ceil((text.length * i) / steps)),
        shown = i < steps ? part + "▌" : part;
      try {
        if (!msg) msg = (await say(shown)).result;
        else
          await tgApi(e, "editMessageText", {
            chat_id: chat,
            message_id: msg.message_id,
            text: shown,
            ...biz,
          });
      } catch (err) {
        break;
      }
      if (i < steps) await sleep(700);
    }
    return true;
  }
  if (cmd === "del") {
    const ids = [m.message_id];
    if (m.reply_to_message) ids.push(m.reply_to_message.message_id);
    try {
      await del(ids);
    } catch (err) {
      await priv(
        "Не удалил: включи боту право удалять сообщения в настройках автоматизации чатов.",
      );
    }
    return true;
  }
  if (cmd === "id") {
    const rp = m.reply_to_message;
    await priv(
      `chat: ${chat}` + (rp && rp.from ? `\nuser: ${rp.from.id}` : ""),
    );
    await delCmd();
    return true;
  }
  if (cmd === "afk") {
    await priv(await setAfk(e, conn.uid, arg));
    await delCmd();
    return true;
  }
  return false;
}
async function setAfk(e, uid, arg) {
  if (arg.toLowerCase() === "off") {
    await e.DB.delete("afk:" + uid);
    return "Автоответчик выключен.";
  }
  const reply = arg || "Сейчас не на связи, отвечу позже.";
  await e.DB.put("afk:" + uid, reply);
  return (
    "Автоответчик включён во всех личных чатах. Каждому, кто напишет, уйдёт:\n\n" +
    reply +
    "\n\nВыключить: .afk off"
  );
}
const strip = (t) =>
    String(t)
      .replace(/<[^>]+>/g, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&"),
  sha256hex = async (t) =>
    [
      ...new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)),
      ),
    ]
      .map((x) => x.toString(16).padStart(2, "0"))
      .join("");
async function handleInline(e, q) {
  const answer = (r) =>
      tgApi(e, "answerInlineQuery", {
        inline_query_id: q.id,
        results: r,
        cache_time: 0,
        is_personal: true,
      }),
    art = (id, t, d, x) => ({
      type: "article",
      id,
      title: t,
      description: d,
      input_message_content: {
        message_text: x,
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
      },
    }),
    text = (q.query || "").trim();
  if (!text)
    return answer([
      art(
        "hint",
        "Что проверить?",
        "Ссылка, IP, домен, email, ник, номер, крипто-адрес, координаты, хеш",
        H_(HELP),
      ),
    ]);
  const u = await getUser(e, q.from.id),
    free = u.unlimited || isOwner(e, q.from.id);
  if (!free && u.credits < 1)
    return answer([
      art(
        "nocred",
        "Запросы закончились",
        "Открой приложение: там бесплатные на сегодня и пакеты",
        "Запросы закончились. Открой приложение бота: там можно забрать бесплатные на сегодня или купить пакет.",
      ),
    ]);
  const key = "ic:" + (await sha256hex(text)).slice(0, 32);
  let out = await e.DB.get(key);
  if (!out) {
    out = await Promise.race([
      analyze(text),
      new Promise((r) => setTimeout(() => r("__timeout"), 9000)),
    ]);
    if (out === "__timeout")
      return answer([
        art(
          "slow",
          "Сервисы отвечают слишком долго",
          "Попробуй ещё раз через несколько секунд",
          "Не удалось получить результат вовремя. Попробуй ещё раз.",
        ),
      ]);
    if (out) await e.DB.put(key, out, { expirationTtl: 600 });
  }
  if (!out)
    return answer([
      art(
        "none",
        "Не нашёл, что тут проверять",
        "Нужна ссылка, IP, домен, email, ник, номер, адрес кошелька, координаты или хеш",
        "Не нашёл, что тут проверять.",
      ),
    ]);
  const lines = out.split("\n").filter((x) => x.trim()),
    title = strip(lines[0] || "Результат").slice(0, 100),
    desc = lines.slice(1, 3).map(strip).join(" · ").slice(0, 200);
  return answer([
    art(
      "r" + (await sha256hex(text)).slice(0, 20),
      title,
      desc || "Нажми, чтобы отправить результат в чат",
      out,
    ),
  ]);
}
async function handleChosen(e, c) {
  if (!c.result_id || c.result_id[0] !== "r") return;
  const uid = c.from.id,
    u = await getUser(e, uid);
  if (u.unlimited || isOwner(e, uid)) return;
  await e.DB1.prepare(
    "UPDATE users SET credits = credits - 1 WHERE id = ? AND credits >= 1",
  )
    .bind(uid)
    .run();
}
async function webhook(req, e, waitUntil) {
  if (
    !e.WEBHOOK_SECRET ||
    req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== e.WEBHOOK_SECRET
  )
    return json({ error: "forbidden" }, 403);
  let up;
  try {
    up = await req.json();
  } catch (err) {
    return json({ error: "bad json" }, 400);
  }
  if (up.inline_query) {
    waitUntil(handleInline(e, up.inline_query));
    return json({ ok: true });
  }
  if (up.chosen_inline_result) {
    waitUntil(handleChosen(e, up.chosen_inline_result));
    return json({ ok: true });
  }
  if (up.pre_checkout_query) {
    const q = up.pre_checkout_query,
      [item, uid] = String(q.invoice_payload || "").split("|"),
      it = ITEMS[item];
    let ok =
      !!it &&
      q.currency === "XTR" &&
      q.total_amount === it.price &&
      String(q.from.id) === uid;
    if (ok && it.type === "viz") {
      const u = await getUser(e, q.from.id);
      if (owns(e, u, item)) ok = false;
    }
    await tgApi(
      e,
      "answerPreCheckoutQuery",
      ok
        ? { pre_checkout_query_id: q.id, ok: true }
        : {
            pre_checkout_query_id: q.id,
            ok: false,
            error_message:
              "Покупка недоступна. Обнови приложение и попробуй снова.",
          },
    );
    return json({ ok: true });
  }
  if (up.business_connection) {
    const bc = up.business_connection,
      c = {
        uid: bc.user.id,
        chat: bc.user_chat_id,
        enabled: bc.is_enabled !== false,
        can_reply: bc.rights
          ? bc.rights.can_reply !== false
          : bc.can_reply !== false,
      };
    await e.DB.put("bc:" + bc.id, JSON.stringify(c), {
      expirationTtl: 7776000,
    });
    await getUser(e, bc.user.id);
    try {
      await tgApi(e, "sendMessage", {
        chat_id: bc.user_chat_id,
        text: c.enabled
          ? c.can_reply
            ? "Бот подключён к твоему аккаунту. В любом личном чате ответь командой /check на сообщение со ссылкой, IP, доменом, email, ником, номером, крипто-адресом, координатами, хешем или файлом, и результат придёт в чат."
            : "Бот подключён, но у него нет права отвечать. Включи «Управление сообщениями» в настройках автоматизации чатов."
          : "Бот отключён от аккаунта.",
      });
    } catch (err) {}
    return json({ ok: true });
  }
  if (up.business_message) {
    const bm = up.business_message;
    waitUntil(
      (async () => {
        if (!(await handleDot(e, bm, bm.business_connection_id)))
          await handleCheck(e, bm, bm.business_connection_id);
      })(),
    );
    return json({ ok: true });
  }
  const m = up.message;
  if (!m) return json({ ok: true });
  if (m.successful_payment) {
    const sp = m.successful_payment,
      uid = m.from.id,
      seen = "ch:" + sp.telegram_payment_charge_id;
    if (await e.DB.get(seen)) return json({ ok: true });
    const [item, pid] = String(sp.invoice_payload || "").split("|"),
      it = ITEMS[item];
    if (
      it &&
      sp.currency === "XTR" &&
      sp.total_amount === it.price &&
      String(uid) === pid
    ) {
      const u = await getUser(e, uid);
      if (it.type === "viz") {
        u.owned[item] = Date.now();
        await e.DB1.prepare("UPDATE users SET owned = ? WHERE id = ?")
          .bind(JSON.stringify(u.owned), uid)
          .run();
      } else {
        await e.DB1.prepare(
          "UPDATE users SET credits = credits + ? WHERE id = ?",
        )
          .bind(it.requests, uid)
          .run();
      }
      await e.DB.put(
        seen,
        JSON.stringify({ uid, item, amount: sp.total_amount, ts: Date.now() }),
      );
      try {
        await tgApi(e, "sendMessage", {
          chat_id: uid,
          text:
            it.type === "viz"
              ? `Готово: «${it.title}» открыт навсегда.`
              : `Готово: добавлено ${it.requests} запросов.`,
        });
      } catch (err) {}
    }
    return json({ ok: true });
  }
  const text = (m.text || "").trim();
  try {
    const af =
      m.chat &&
      m.chat.type === "private" &&
      m.from &&
      text.match(/^\.afk(?:\s+([\s\S]+))?$/i);
    if (af) {
      await tgApi(e, "sendMessage", {
        chat_id: m.chat.id,
        text: await setAfk(e, m.from.id, (af[1] || "").trim()),
      });
    } else if (CMD.test(text)) {
      waitUntil(handleCheck(e, m, null));
    } else if (text.startsWith("/paysupport")) {
      await tgApi(e, "sendMessage", {
        chat_id: m.chat.id,
        text: `По оплате и возвратам: ${e.SUPPORT || "владельцу бота"}.`,
      });
    } else if (text.startsWith("/start")) {
      await tgApi(
        e,
        "sendMessage",
        e.APP_URL
          ? {
              chat_id: m.chat.id,
              text: "OSINT Hub",
              reply_markup: {
                inline_keyboard: [
                  [{ text: "Открыть приложение", web_app: { url: e.APP_URL } }],
                ],
              },
            }
          : { chat_id: m.chat.id, text: "Открой приложение через меню бота." },
      );
    }
  } catch (err) {}
  return json({ ok: true });
}
export async function onRequest(context) {
  const { request: req, env: e } = context,
    url = new URL(req.url),
    path = url.pathname.replace(/^\/api\/?/, "").replace(/\/$/, "");
  if (!e.BOT_TOKEN || !e.DB || !e.DB1)
    return json({ error: "not configured" }, 503);
  if (path === "viz-open" && req.method === "GET") return vizOpen(url, e);
  if (path === "stats" && req.method === "GET") {
    const r = await e.DB1.prepare("SELECT COUNT(*) AS n FROM users").first();
    return json({ users: (r && r.n) || 0 });
  }
  if (req.method !== "POST") return json({ error: "method" }, 405);
  if (path === "webhook")
    return webhook(req, e, (p) =>
      context.waitUntil(Promise.resolve(p).catch(() => {})),
    );
  const me = await auth(req, e);
  if (!me) return json({ error: "auth" }, 401);
  let body = {};
  try {
    body = await req.json();
  } catch (err) {}
  const u = await getUser(e, me.id);
  if (path === "me") return json(view(e, u));
  if (path === "claim") {
    const r = await e.DB1.prepare(
      "UPDATE users SET credits = credits + ?, day = ? WHERE id = ? AND day != ?",
    )
      .bind(DAILY, today(), me.id, today())
      .run();
    if (!r.meta.changes) return json({ error: "already" }, 409);
    return json(view(e, await getUser(e, me.id)));
  }
  if (path === "spend") {
    if (u.unlimited || isOwner(e, me.id)) return json(view(e, u));
    const r = await e.DB1.prepare(
      "UPDATE users SET credits = credits - 1 WHERE id = ? AND credits >= 1",
    )
      .bind(me.id)
      .run();
    if (!r.meta.changes) return json({ error: "no requests" }, 402);
    return json(view(e, await getUser(e, me.id)));
  }
  if (path === "invoice") {
    const it = ITEMS[body.item];
    if (!it) return json({ error: "unknown item" }, 400);
    if (it.type === "viz" && owns(e, u, body.item))
      return json({ error: "already owned" }, 409);
    try {
      const r = await tgApi(e, "createInvoiceLink", {
        title: it.title,
        description: it.desc,
        payload: body.item + "|" + me.id,
        currency: "XTR",
        prices: [{ label: it.title, amount: it.price }],
      });
      return json({ link: r.result });
    } catch (err) {
      return json({ error: "invoice failed" }, 502);
    }
  }
  if (path === "viz") {
    const it = ITEMS[body.id];
    if (!it || it.type !== "viz") return json({ error: "unknown" }, 400);
    if (!owns(e, u, body.id)) return json({ error: "locked" }, 403);
    const html = await e.DB.get(it.kv);
    if (!html) return json({ error: "not uploaded" }, 404);
    return new Response(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }
  if (path === "viz-token") return vizToken(e, me, body);
  if (path.startsWith("admin")) {
    if (!isOwner(e, me.id)) return json({ error: "forbidden" }, 403);
    if (path === "admin/find") {
      const un = String(body.username || "")
        .replace(/^@/, "")
        .trim();
      if (!un) return json({ error: "нет юзернейма" }, 400);
      let r;
      try {
        r = await tgApi(e, "getChat", { chat_id: "@" + un });
      } catch (err) {
        return json({ error: err.message || "не найден" }, 404);
      }
      const id = r.result && r.result.id;
      if (!id) return json({ error: "не найден" }, 404);
      await e.DB1.prepare(
        "INSERT OR IGNORE INTO users (id, credits) VALUES (?, 0)",
      )
        .bind(id)
        .run();
      if (body.unlimited != null)
        await e.DB1.prepare("UPDATE users SET unlimited = ? WHERE id = ?")
          .bind(body.unlimited ? 1 : 0, id)
          .run();
      if (body.add)
        await e.DB1.prepare(
          "UPDATE users SET credits = credits + ? WHERE id = ?",
        )
          .bind(Number(body.add) | 0, id)
          .run();
      return json({
        ok: true,
        id,
        name: (
          (r.result.first_name || "") +
          " " +
          (r.result.last_name || "")
        ).trim(),
        username: r.result.username || un,
      });
    }
    if (path === "admin/users") {
      const rows = await e.DB1.prepare(
          "SELECT id, credits, unlimited, day, created_at FROM users ORDER BY created_at DESC LIMIT 200",
        ).all(),
        stat = await e.DB1.prepare(
          "SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM users WHERE unlimited = 1) AS unl, (SELECT COUNT(*) FROM jobs) AS jobs, (SELECT COUNT(*) FROM ledger) AS ops",
        ).first(),
        kl = await e.DB.list({ prefix: "viz:" });
      return json({
        users: rows.results || [],
        stat,
        viz: (kl.keys || []).map((k) => k.name),
      });
    }
    if (path === "admin/viz-upload") {
      const id = String(body.id || "sledy"),
        it = ITEMS[id];
      if (!it || it.type !== "viz") return json({ error: "unknown" }, 400);
      const html = String(body.html || "");
      if (html.length < 500)
        return json({ error: "Файл пустой или слишком маленький" }, 400);
      if (isHub(html))
        return json(
          { error: "Это главная страница хаба, а не визуализатор" },
          400,
        );
      if (!/<\/html>\s*$/i.test(html))
        return json(
          {
            error:
              "Файл обрезан: в конце нет </html> (получено " +
              html.length +
              " символов)",
          },
          400,
        );
      if (html.length > 20000000)
        return json({ error: "Файл больше 20 МБ" }, 413);
      await e.DB.put(it.kv, html);
      return json({ ok: true, size: html.length });
    }
    if (path === "admin/set") {
      const id = Number(body.id);
      if (!id) return json({ error: "bad id" }, 400);
      await e.DB1.prepare(
        "INSERT OR IGNORE INTO users (id, credits) VALUES (?, 0)",
      )
        .bind(id)
        .run();
      if (body.credits != null)
        await e.DB1.prepare("UPDATE users SET credits = ? WHERE id = ?")
          .bind(Math.max(0, Number(body.credits) | 0), id)
          .run();
      if (body.add)
        await e.DB1.prepare(
          "UPDATE users SET credits = credits + ? WHERE id = ?",
        )
          .bind(Number(body.add) | 0, id)
          .run();
      if (body.unlimited != null)
        await e.DB1.prepare("UPDATE users SET unlimited = ? WHERE id = ?")
          .bind(body.unlimited ? 1 : 0, id)
          .run();
      if (body.owned)
        await e.DB1.prepare("UPDATE users SET owned = ? WHERE id = ?")
          .bind(JSON.stringify({ sledy: Date.now() }), id)
          .run();
      const row = await e.DB1.prepare(
        "SELECT id, credits, unlimited FROM users WHERE id = ?",
      )
        .bind(id)
        .first();
      return json({ ok: true, user: row });
    }
    if (path === "admin/self") {
      await e.DB1.prepare("UPDATE users SET unlimited = 1 WHERE id = ?")
        .bind(me.id)
        .run();
      return json(view(e, await getUser(e, me.id)));
    }
    if (path === "admin/revoke") {
      const id = Number(body.id) || me.id,
        n = await vizRevoke(e, id);
      return json({ ok: true, killed: n });
    }
    return json({ error: "unknown admin route" }, 404);
  }
  return json({ error: "not found" }, 404);
}
