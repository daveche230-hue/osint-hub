import { auth, isOwner } from "../../lib/guard.js";
import { analyze, analyzeFile, HELP } from "../../lib/check.js";
import { setGlobalAfk, setLocalAfk, handleAfkMessage, markActive } from "../../lib/afk.js";

const DAILY = 5;
const TTL = 600;
const ITEMS = {
  sledy: { type: "viz", title: "Следы: полная версия", desc: "Доска расследований: карточки, связи, 2D и 3D граф без ограничений.", price: 250, kv: "viz:sledy" },
  pack_20: { type: "pack", title: "20 запросов", desc: "Пакет из 20 запросов к инструментам.", requests: 20, price: 30 },
  pack_60: { type: "pack", title: "60 запросов", desc: "Пакет из 60 запросов к инструментам.", requests: 60, price: 80 },
  pack_200: { type: "pack", title: "200 запросов", desc: "Пакет из 200 запросов к инструментам.", requests: 200, price: 220 },
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

const page = (text, status) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0;background:#0a0c11;color:#8593a3;font:15px/1.5 system-ui;padding:60px 24px;text-align:center"><b style="color:#eef2f6;display:block;font-size:17px;margin-bottom:8px">Не открылось</b>${text}`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }
  );

const isHub = (s) => /<title>\s*OSINT Hub\s*<\/title>/i.test(String(s).slice(0, 4000));
const DEBUG_GUARD = false;

const GUARD = `<script>(function(){var box;function show(t){if(!box){box=document.createElement('div');box.style.cssText='position:fixed;z-index:2147483647;left:8px;right:8px;top:8px;max-height:70vh;overflow:auto;display:flex;flex-direction:column;gap:4px';(document.body||document.documentElement).appendChild(box)}var d=document.createElement('pre');d.style.cssText='margin:0;padding:8px;background:#300;color:#fbb;font:12px monospace;white-space:pre-wrap;word-break:break-all';d.textContent=t;box.appendChild(d)}
window.addEventListener('error',function(e){show('ERR: '+(e.message||'error')+' @'+(e.lineno||'')+':'+(e.colno||'')+' '+String(e.filename||'').slice(-40))});
window.addEventListener('unhandledrejection',function(e){show('PROMISE: '+((e.reason&&e.reason.message)||e.reason))});
window.addEventListener('DOMContentLoaded',function(){setTimeout(function(){var ss=document.querySelectorAll('script'),big='',i;for(i=0;i<ss.length;i++){var s=ss[i].textContent||'';if(s.length>big.length)big=s}
show('scripts: '+ss.length+', main len: '+big.length+' | head: '+big.slice(0,40).replace(/\\n/g,' ')+' | tail: '+big.slice(-80).replace(/\\n/g,' '));
try{new Function(big)}catch(x){show('SYNTAX: '+x.message)}},0)});
setTimeout(function(){var p=document.getElementById('splash');if(p){show('init не завершился за 5 с');p.remove()}},5000)})()<\/script>`;

async function tgApi(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description || "telegram error");
  return j;
}

const today = () => new Date().toISOString().slice(0, 10);

async function getUser(env, id) {
  let u = await env.DB1.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  if (!u) {
    await env.DB1.prepare("INSERT OR IGNORE INTO users (id, credits) VALUES (?, 0)").bind(id).run();
    u = { id, credits: 0, day: "", owned: "{}", unlimited: 0 };
  }
  u.owned = JSON.parse(u.owned || "{}");
  return u;
}

const owns = (env, u, item) => isOwner(env, u.id) || !!u.owned[item];

function publicItems() {
  const o = {};
  for (const [k, v] of Object.entries(ITEMS)) {
    o[k] = { type: v.type, title: v.title, price: v.price, requests: v.requests || 0 };
  }
  return o;
}

function view(env, u) {
  const t = today();
  const claimable = u.day !== t;
  const next = Math.max(0, Math.floor((Date.parse(t + "T00:00:00Z") + 86400000 - Date.now()) / 1000));
  const owned = Object.keys(ITEMS).filter((k) => ITEMS[k].type === "viz" && owns(env, u, k));
  return {
    id: u.id,
    requests: u.credits,
    unlimited: !!u.unlimited,
    admin: isOwner(env, u.id),
    canClaim: claimable,
    nextClaimSec: claimable ? 0 : next,
    owned,
    daily: DAILY,
    items: publicItems(),
  };
}

async function vizOpen(url, env) {
  const t = url.searchParams.get("t");
  if (!t || !/^[a-f0-9]{32}$/.test(t)) return page("Нет токена. Открой доску заново из приложения.", 400);
  const raw = await env.DB.get("vt:" + t);
  if (!raw) return page("Ссылка недействительна или устарела. Открой доску заново из приложения.", 404);
  const { id, uid, board } = JSON.parse(raw);
  let html = null;
  let where = "";
  if (id === "lite") {
    where = "демо: положи файл в public/viz/sledy-lite.html";
    try {
      const a = await env.ASSETS.fetch(new Request(new URL("/viz/sledy-lite.html", url), { redirect: "follow" }));
      if (a.ok) {
        const txt = await a.text();
        if (!isHub(txt) && txt.length > 500) html = txt;
      }
    } catch (e) {}
  } else if (ITEMS[id] && ITEMS[id].kv) {
    where = "полная версия: загрузи файл в KV по ключу " + ITEMS[id].kv;
    const txt = await env.DB.get(ITEMS[id].kv);
    if (txt && !isHub(txt)) html = txt;
  }
  if (!html) return page("Файл визуализатора не найден (" + where + ").", 404);
  if (!/<\/html>\s*$/i.test(html)) return page("Файл визуализатора обрезан (" + html.length + " символов, нет &lt;/html&gt; в конце). Загрузи его заново целиком.", 500);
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

async function vizToken(env, me, body) {
  const id = String(body.id || "lite");
  if (id !== "lite") {
    const it = ITEMS[id];
    if (!it || it.type !== "viz") return json({ error: "unknown" }, 400);
    const u = await getUser(env, me.id);
    if (!owns(env, u, id)) return json({ error: "locked" }, 403);
  }
  const t = crypto.randomUUID().replace(/-/g, "");
  await env.DB.put(`vt:${t}`, JSON.stringify({ id, uid: me.id, board: body.board || null }), { expirationTtl: TTL });
  await env.DB.put(`vtu:${me.id}:${t}`, "1", { expirationTtl: TTL });
  return json({ token: t });
}

async function vizRevoke(env, uid) {
  const keys = [];
  const a = await env.DB.list({ prefix: `vtu:${uid}:` });
  for (const k of a.keys || []) {
    const t = k.name.slice(`vtu:${uid}:`.length);
    keys.push(k.name, "vt:" + t);
  }
  const b = await env.DB.list({ prefix: `vtm:${uid}:` });
  for (const k of b.keys || []) keys.push(k.name);
  for (const k of keys) await env.DB.delete(k);
  return keys.length;
}

const CMD = /^\/(check|chek|c|чек)(?:@\w+)?(?:\s+([\s\S]+))?$/i;

async function bizConn(env, id) {
  const raw = await env.DB.get("bc:" + id);
  if (raw) return JSON.parse(raw);
  try {
    const r = (await tgApi(env, "getBusinessConnection", { business_connection_id: id })).result;
    const c = {
      uid: r.user.id,
      chat: r.user_chat_id,
      enabled: r.is_enabled !== false,
      can_reply: r.rights ? r.rights.can_reply !== false : r.can_reply !== false,
    };
    await env.DB.put("bc:" + id, JSON.stringify(c), { expirationTtl: 7776000 });
    return c;
  } catch (e) {
    return null;
  }
}

const H_ = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
async function handleCheck(env, m, bcid) {
  const cm = (m.text || m.caption || "").trim().match(CMD);
  if (!cm || !m.from) return;
  let owner = m.from.id;
  if (bcid) {
    const conn = await bizConn(env, bcid);
    if (!conn || !conn.enabled || conn.can_reply === false || String(conn.uid) !== String(m.from.id)) return;
    owner = conn.uid;
  }
  const biz = bcid ? { business_connection_id: bcid } : {};
  const send = (text, extra) =>
    tgApi(env, "sendMessage", {
      chat_id: m.chat.id,
      text,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      ...biz,
      ...(extra || {}),
    });
  const privately = async (text) => {
    try {
      await tgApi(env, "sendMessage", { chat_id: owner, text, parse_mode: "HTML" });
    } catch (e) {
      if (!bcid) try { await send(text); } catch (e2) {}
    }
  };

  const u = await getUser(env, owner);
  const free = u.unlimited || isOwner(env, owner);
  if (!free && u.credits < 1) return privately("Запросы закончились. Открой приложение: там можно забрать бесплатные на сегодня или купить пакет.");

  const rp = m.reply_to_message;
  const arg = (cm[2] || "").trim();
  let text = arg;
  const src = rp || null;
  if (!text && src) {
    text = src.text || src.caption || "";
    for (const e of [...(src.entities || []), ...(src.caption_entities || [])]) {
      if (e.type === "text_link" && e.url) text += "\n" + e.url;
    }
  }
  const doc = !arg && ((src && src.document) || m.document);
  const photo = !arg && !doc && ((src && src.photo) || m.photo);

  try { await tgApi(env, "sendChatAction", { chat_id: m.chat.id, action: "typing", ...biz }); } catch (e) {}

  let out = null;
  try {
    if (doc) {
      if (doc.file_size && doc.file_size > 20 * 1024 * 1024) return privately("Файл больше 20 МБ, Telegram не отдаёт такие боту.");
      const f = (await tgApi(env, "getFile", { file_id: doc.file_id })).result;
      const r = await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${f.file_path}`);
      if (!r.ok) return privately("Не удалось скачать файл.");
      out = await analyzeFile(await r.arrayBuffer(), doc.file_name || "");
    } else {
      out = await analyze(text);
      if (!out && photo) return privately("Фото в Telegram сжато, метаданные в нём стёрты. Отправь снимок «как файл», и я прочитаю EXIF.");
    }
  } catch (e) {
    return privately("Ошибка проверки: " + String((e && e.message) || e).slice(0, 200));
  }

  if (!out) return privately(text ? "Не нашёл, что тут проверять." : HELP);

  const to = rp ? rp.message_id : m.message_id;
  try {
    await send(out, { reply_parameters: { message_id: to } });
  } catch (e) {
    try {
      await send(out);
    } catch (e2) {
      if (bcid) {
        try {
          await tgApi(env, "sendMessage", {
            chat_id: m.chat.id,
            text: out,
            parse_mode: "HTML",
            link_preview_options: { is_disabled: true },
          });
        } catch (e3) {
          return privately("Не удалось отправить в чат, результат здесь:\n\n" + out);
        }
      } else {
        const why = String((e2 && e2.message) || e2);
        return privately("Не получилось отправить в чат (" + H_(why.slice(0, 120)) + "). Результат здесь:\n\n" + out);
      }
    }
  }

  if (!free) await env.DB1.prepare("UPDATE users SET credits = credits - 1 WHERE id = ? AND credits >= 1").bind(owner).run();
}

const DOT = /^\.(spam|repeat|type|del|id|afk)(?:\s+([\s\S]+))?$/i;
const MAX_REPEAT = 15;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function handleDot(env, m, bcid) {
  if (!m.from) return false;
  const conn = await bizConn(env, bcid);
  if (!conn || !conn.enabled) return false;

  if (String(conn.uid) !== String(m.from.id)) {
    if (m.from.is_bot || conn.can_reply === false) return true;
    await handleAfkMessage(env, m, bcid, conn, tgApi);
    return true;
  }

  // Запоминаем, что ты активен в этом чате
  await markActive(env, conn.uid, m.chat.id);

  const cm = (m.text || "").trim().match(DOT);
  if (!cm || conn.can_reply === false) return false;
  const cmd = cm[1].toLowerCase();
  const arg = (cm[2] || "").trim();
  const chat = m.chat.id;
  const biz = { business_connection_id: bcid };
  const say = (text) => tgApi(env, "sendMessage", { chat_id: chat, text, ...biz });
  const priv = async (text) => {
    try { await tgApi(env, "sendMessage", { chat_id: conn.uid, text }); } catch (e) {}
  };
  const del = (ids) => tgApi(env, "deleteBusinessMessages", { business_connection_id: bcid, message_ids: ids });
  const delCmd = async () => {
    try { await del([m.message_id]); } catch (e) {}
  };

  if (cmd === "spam" || cmd === "repeat") {
    const mm = arg.match(/^(\d+)\s+([\s\S]+)$/);
    if (!mm) { await priv("Формат: .spam 5 привет"); return true; }
    const n = Math.min(Math.max(Number(mm[1]), 1), MAX_REPEAT);
    await delCmd();
    for (let i = 0; i < n; i++) {
      try { await say(mm[2]); } catch (e) { break; }
      if (i < n - 1) await sleep(1100);
    }
    if (Number(mm[1]) > MAX_REPEAT) await priv(`Отправил ${n}: потолок за раз ${MAX_REPEAT}.`);
    return true;
  }

  if (cmd === "type") {
    if (!arg) return true;
    const text = arg.slice(0, 200);
    const steps = Math.min(text.length, 12);
    await delCmd();
    let msg = null;
    for (let i = 1; i <= steps; i++) {
      const part = text.slice(0, Math.ceil((text.length * i) / steps));
      const shown = i < steps ? part + "▌" : part;
      try {
        if (!msg) msg = (await say(shown)).result;
        else await tgApi(env, "editMessageText", { chat_id: chat, message_id: msg.message_id, text: shown, ...biz });
      } catch (e) { break; }
      if (i < steps) await sleep(700);
    }
    return true;
  }

  if (cmd === "del") {
    const ids = [m.message_id];
    if (m.reply_to_message) ids.push(m.reply_to_message.message_id);
    try { await del(ids); }
    catch (e) { await priv("Не удалил: включи боту право удалять сообщения в настройках автоматизации чатов."); }
    return true;
  }

  if (cmd === "id") {
    const rp = m.reply_to_message;
    await priv(`chat: ${chat}` + (rp && rp.from ? `\nuser: ${rp.from.id}` : ""));
    await delCmd();
    return true;
  }

  if (cmd === "afk") {
    await priv(await setLocalAfk(env, conn.uid, chat, arg));
    await delCmd();
    return true;
  }
  return false;
}
const afkCache = new Map();

export async function setGlobalAfk(env, uid, arg) {
  if (arg.toLowerCase() === "off") {
    await env.DB.delete("afk_global:" + uid);
    return "🔴 Глобальный автоответчик выключен.";
  }
  const reply = arg || "Сейчас не на связи, отвечу позже.";
  await env.DB.put("afk_global:" + uid, reply);
  return "🟢 Глобальный автоответчик включён.\nТекст: " + reply + "\n\nВыключить: .afk off";
}

export async function setLocalAfk(env, uid, chatId, arg) {
  if (arg.toLowerCase() === "off") {
    await env.DB.delete(`afk_local:${uid}:${chatId}`);
    return "🔴 Автоответчик в этом чате выключен.";
  }
  const reply = arg || "Сейчас не на связи, отвечу позже.";
  await env.DB.put(`afk_local:${uid}:${chatId}`, reply);
  return "🟢 Автоответчик в этом чате включён.\nТекст: " + reply + "\n\nВыключить: .afk off";
}

async function recentlyActive(env, uid, chatId) {
  const key = `last_msg:${uid}:${chatId}`;
  const last = await env.DB.get(key);
  if (!last) return false;
  const diff = Date.now() - parseInt(last, 10);
  return diff < 5 * 60 * 1000;
}

export async function markActive(env, uid, chatId) {
  await env.DB.put(`last_msg:${uid}:${chatId}`, Date.now().toString(), { expirationTtl: 600 });
}

export async function handleAfkMessage(env, m, bcid, conn, tgApi) {
  if (await recentlyActive(env, conn.uid, m.chat.id)) return false;

  let afk = await env.DB.get(`afk_local:${conn.uid}:${m.chat.id}`);
  if (!afk) {
    afk = await env.DB.get("afk_global:" + conn.uid);
  }
  if (!afk) return false;

  const chatKey = `${conn.uid}:${m.chat.id}`;
  const now = Date.now();
  
  if (!afkCache.has(chatKey) || now - afkCache.get(chatKey) > 10000) {
    afkCache.set(chatKey, now);
    try { 
      await tgApi(env, "sendMessage", { 
        chat_id: m.chat.id, 
        text: afk, 
        business_connection_id: bcid 
      }); 
    } catch (e) {}
  }
  return true;
}
