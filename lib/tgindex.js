/* Индекс открытых чатов Telegram в D1. Только публичные страницы t.me/s — без ключей и аккаунтов. */

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS tg_chat (u TEXT PRIMARY KEY, title TEXT DEFAULT '', kind TEXT DEFAULT '', subs INTEGER DEFAULT 0, added_at INTEGER DEFAULT 0, added_by INTEGER DEFAULT 0, next_scan INTEGER DEFAULT 0, oldest INTEGER DEFAULT 0, dead INTEGER DEFAULT 0, n_msg INTEGER DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS tg_msg (chat_u TEXT NOT NULL, msg_id INTEGER NOT NULL, ts INTEGER NOT NULL, text TEXT DEFAULT '', text_l TEXT DEFAULT '', author_u TEXT DEFAULT '', author_n TEXT DEFAULT '', views INTEGER DEFAULT 0, fwd_u TEXT DEFAULT '', PRIMARY KEY (chat_u, msg_id))`,
  `CREATE INDEX IF NOT EXISTS i_msg_author ON tg_msg(author_u)`,
  `CREATE INDEX IF NOT EXISTS i_msg_ts ON tg_msg(ts)`,
  `CREATE INDEX IF NOT EXISTS i_msg_chat ON tg_msg(chat_u, ts)`,
  `CREATE TABLE IF NOT EXISTS tg_alias (u TEXT NOT NULL, name TEXT NOT NULL, first_seen INTEGER DEFAULT 0, last_seen INTEGER DEFAULT 0, n INTEGER DEFAULT 0, PRIMARY KEY (u, name))`,
  `CREATE TABLE IF NOT EXISTS tg_ment (src_u TEXT NOT NULL, to_u TEXT NOT NULL, ts INTEGER DEFAULT 0, PRIMARY KEY (src_u, to_u))`,
];

/* стартовый набор: крупные открытые каналы и чаты. Мёртвые помечаются сами. */
const SEED = [
  "tproger", "habr_com", "nplusone", "devops_ru", "javascript_ru", "python_ru", "rudevjobs",
  "forpythonjobs", "machinelearning_ru", "data_analysis_ml", "forklog", "crypto_ru",
  "breakingmash", "rian_ru", "bbbreaking", "readovkanews", "tgstat", "telemetr_me", "durov",
  "telegram", "pythonchat", "ru_python", "sql_ninja", "javascript_jobs", "devops_chat",
  "itsec_ru", "reverseengineering", "osint_ru", "bugbounty_ru", "mobile_dev_ru",
];

let ready = 0;
const chunk = async (env, st) => {
  for (let i = 0; i < st.length; i += 40) {
    try { await env.DB1.batch(st.slice(i, i + 40)); } catch (e) {}
  }
};

export async function ensure(env) {
  if (ready && Date.now() - ready < 600000) return;
  for (const q of SCHEMA) { try { await env.DB1.prepare(q).run(); } catch (e) {} }
  ready = Date.now();
  try {
    const n = await env.DB1.prepare("SELECT COUNT(*) n FROM tg_chat").first();
    if (!n || !n.n) {
      const now = Date.now();
      await chunk(env, SEED.map((u) => env.DB1.prepare("INSERT OR IGNORE INTO tg_chat (u, added_at, next_scan) VALUES (?, ?, 0)").bind(u, now)));
    }
  } catch (e) {}
}

export async function addChat(env, u, by) {
  await ensure(env);
  const now = Date.now();
  await env.DB1.prepare("INSERT INTO tg_chat (u, added_at, added_by, next_scan, dead) VALUES (?, ?, ?, 0, 0) ON CONFLICT(u) DO UPDATE SET dead = 0, next_scan = 0").bind(u, now, by || 0).run();
  return env.DB1.prepare("SELECT u, n_msg, dead FROM tg_chat WHERE u = ?").bind(u).first();
}

export async function chatsDue(env, n) {
  const r = await env.DB1.prepare("SELECT u, oldest FROM tg_chat WHERE dead = 0 AND next_scan <= ? ORDER BY next_scan ASC LIMIT ?").bind(Date.now(), n).all();
  return r.results || [];
}

export async function markChat(env, u, o) {
  const now = Date.now();
  const next = o.dead ? now + 86400000 : o.done ? now + 21600000 : now + 90000;
  await env.DB1.prepare("UPDATE tg_chat SET next_scan = ?, dead = ?, oldest = CASE WHEN oldest = 0 THEN ? ELSE MIN(oldest, ?) END WHERE u = ?")
    .bind(next, o.dead ? 1 : 0, o.oldest || 0, o.oldest || 0, u).run();
}

export async function savePage(env, chatU, p) {
  const st = [];
  if (p.title || p.kind || p.subs) {
    st.push(env.DB1.prepare("UPDATE tg_chat SET title = COALESCE(NULLIF(?,''), title), kind = COALESCE(NULLIF(?,''), kind), subs = CASE WHEN ?>0 THEN ? ELSE subs END WHERE u = ?")
      .bind(p.title || "", p.kind || "", p.subs || 0, p.subs || 0, chatU));
  }
  for (const m of p.msgs) {
    st.push(env.DB1.prepare("INSERT OR REPLACE INTO tg_msg (chat_u,msg_id,ts,text,text_l,author_u,author_n,views,fwd_u) VALUES (?,?,?,?,?,?,?,?,?)")
      .bind(chatU, m.id, m.ts, m.text, m.text.toLowerCase(), m.author_u, m.author_n, m.views, m.fwd_u));
    if (m.author_u) {
      st.push(env.DB1.prepare("INSERT INTO tg_alias (u,name,first_seen,last_seen,n) VALUES (?,?,?,?,1) ON CONFLICT(u,name) DO UPDATE SET last_seen = excluded.last_seen, n = n + 1")
        .bind(m.author_u, m.author_n || m.author_u, m.ts, m.ts));
    }
    for (const to of m.ment) {
      st.push(env.DB1.prepare("INSERT OR IGNORE INTO tg_ment (src_u,to_u,ts) VALUES (?,?,?)").bind(chatU, to, m.ts));
    }
  }
  st.push(env.DB1.prepare("UPDATE tg_chat SET n_msg = (SELECT COUNT(*) FROM tg_msg WHERE chat_u = ?) WHERE u = ?").bind(chatU, chatU));
  await chunk(env, st);
}

export async function stats(env) {
  const a = await env.DB1.prepare("SELECT COUNT(*) n FROM tg_chat WHERE dead = 0").first();
  const b = await env.DB1.prepare("SELECT COUNT(*) n FROM tg_msg").first();
  const c = await env.DB1.prepare("SELECT COUNT(DISTINCT author_u) n FROM tg_msg WHERE author_u != ''").first();
  const d = await env.DB1.prepare("SELECT MIN(ts) a, MAX(ts) b FROM tg_msg").first();
  const iso = (t) => (t ? new Date(t).toISOString().slice(0, 10) : "");
  return { chats: (a && a.n) || 0, msgs: (b && b.n) || 0, authors: (c && c.n) || 0, from: iso(d && d.a), to: iso(d && d.b) };
}

const when = (t) => new Date(t).toISOString().slice(0, 16).replace("T", " ");

export async function dossier(env, u) {
  const low = u.toLowerCase();
  const q = (sql, ...b) => env.DB1.prepare(sql).bind(...b).all().then((r) => r.results || []).catch(() => []);
  const cnt = await env.DB1.prepare("SELECT COUNT(*) n FROM tg_msg WHERE author_u = ?").bind(low).first().catch(() => null);
  const msgs = await q("SELECT chat_u, msg_id, ts, text FROM tg_msg WHERE author_u = ? ORDER BY ts DESC LIMIT 80", low);
  const chats = await q("SELECT chat_u u, COUNT(*) n FROM tg_msg WHERE author_u = ? GROUP BY chat_u ORDER BY n DESC LIMIT 25", low);
  const names = await q("SELECT name, n FROM tg_alias WHERE u = ? ORDER BY n DESC LIMIT 12", low);
  const ment = await q("SELECT to_u u, COUNT(*) n FROM tg_ment WHERE src_u IN (SELECT DISTINCT chat_u FROM tg_msg WHERE author_u = ?) GROUP BY to_u ORDER BY n DESC LIMIT 15", low);
  const hours = new Array(24).fill(0);
  for (const m of msgs) hours[new Date(m.ts).getUTCHours()]++;
  const line = hours.map((n, i) => (n ? i + ":" + n : "")).filter(Boolean).join(" ");
  return {
    u: low,
    total: (cnt && cnt.n) || 0,
    chats,
    names: names.map((x) => x.name),
    mentions: ment,
    hours: line,
    first: msgs.length ? when(msgs[msgs.length - 1].ts) : "",
    last: msgs.length ? when(msgs[0].ts) : "",
    posts: msgs.map((m) => ({ chat: m.chat_u, id: m.msg_id, when: when(m.ts), text: m.text.slice(0, 400) })),
  };
}

export async function searchText(env, text) {
  const pat = "%" + text.toLowerCase().replace(/[\\%_]/g, (c) => "\\" + c) + "%";
  const q = (sql, ...b) => env.DB1.prepare(sql).bind(...b).all().then((r) => r.results || []).catch(() => []);
  const rows = await q("SELECT chat_u, msg_id, ts, text, author_u FROM tg_msg WHERE text_l LIKE ? ESCAPE '\\' ORDER BY ts DESC LIMIT 40", pat);
  const chats = await q("SELECT chat_u u, COUNT(*) n FROM tg_msg WHERE text_l LIKE ? ESCAPE '\\' GROUP BY chat_u ORDER BY n DESC LIMIT 15", pat);
  const cnt = await env.DB1.prepare("SELECT COUNT(*) n FROM tg_msg WHERE text_l LIKE ? ESCAPE '\\'").bind(pat).first().catch(() => null);
  return {
    total: (cnt && cnt.n) || 0,
    chats,
    posts: rows.map((r) => ({ chat: r.chat_u, id: r.msg_id, when: when(r.ts), text: r.text.slice(0, 400), author: r.author_u })),
  };
}
