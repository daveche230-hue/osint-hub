/* Обход публичных страниц t.me/s. Только открытые чаты, только HTML, без ключей. */
import { ensure, chatsDue, markChat, savePage, stats } from "./tgindex.js";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const dec = (s) =>
  String(s)
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(+n); } catch (e) { return ""; } })
    .replace(/&amp;/g, "&");
const txt = (s) => dec(String(s || "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")).trim();
const num = (s) => {
  const m = String(s || "").replace(/\s/g, "").replace(",", ".").match(/^([\d.]+)\s*([KkМM]?)/);
  if (!m) return 0;
  const n = parseFloat(m[1]) || 0;
  const k = m[2].toLowerCase();
  return Math.round(k === "k" || k === "к" ? n * 1000 : k === "m" || k === "м" ? n * 1e6 : n);
};

export async function fetchFeed(u, before) {
  const url = "https://t.me/s/" + encodeURIComponent(u) + (before ? "?before=" + before : "");
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 9000);
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "ru,en;q=0.8" }, signal: ac.signal });
    return { code: r.status, html: r.status === 200 ? (await r.text()).slice(0, 900000) : "" };
  } catch (e) {
    return { code: 0, html: "" };
  } finally {
    clearTimeout(t);
  }
}

export function parseFeed(html, chatU) {
  const out = { msgs: [], kind: "", subs: 0, title: "" };
  if (!/tgme_widget_message/.test(html)) return out;

  const t = html.match(/class="tgme_channel_info_header_title"[^>]*>([\s\S]*?)<\/div>/);
  if (t) out.title = txt(t[1]).slice(0, 120);
  const cr = /<span class="counter_value">([^<]+)<\/span>\s*<span class="counter_type">([^<]*)<\/span>/g;
  let c;
  while ((c = cr.exec(html))) {
    if (/subscriber/i.test(c[2])) { out.kind = "channel"; out.subs = num(c[1]); }
    else if (/member/i.test(c[2])) out.kind = "group";
  }

  for (const w of html.split('class="tgme_widget_message_wrap').slice(1)) {
    const post = w.match(/data-post="([^"\/]+)\/(\d+)"/);
    if (!post) continue;
    const d = w.match(/<time[^>]*datetime="([^"]+)"/);
    let au = w.match(/class="tgme_widget_message_author[^"]*"\s+href="https?:\/\/t\.me\/([A-Za-z0-9_]+)"[^>]*>([\s\S]*?)<\/a>/);
    let author_u = "", author_n = "";
    if (au) { author_u = au[1].toLowerCase(); author_n = txt(au[2]).slice(0, 80); }
    else {
      au = w.match(/class="tgme_widget_message_author[^"]*"[^>]*>([\s\S]*?)<\/a>/);
      if (au) author_n = txt(au[1]).slice(0, 80);
    }
    const tx = w.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    const vw = w.match(/<span class="tgme_widget_message_views">([^<]+)<\/span>/);
    const fw = w.match(/class="tgme_widget_message_forwarded_from_name"[^>]*href="https?:\/\/t\.me\/([A-Za-z0-9_]+)"/);
    const body = tx ? txt(tx[1]) : "";
    const ment = [...new Set([...body.matchAll(/(?:^|[^\w])@([A-Za-z][A-Za-z0-9_]{3,31})/g)].map((x) => x[1].toLowerCase()))].filter((x) => x !== chatU.toLowerCase()).slice(0, 12);
    out.msgs.push({
      id: Number(post[2]),
      ts: d ? Date.parse(d[1]) || Date.now() : Date.now(),
      text: body.slice(0, 900),
      author_u,
      author_n,
      views: vw ? num(vw[1]) : 0,
      fwd_u: fw ? fw[1].toLowerCase() : "",
      ment,
    });
  }
  out.msgs.sort((a, b) => a.id - b.id);
  return out;
}

async function crawlOne(env, chat) {
  let before = chat.oldest || 0;
  let got = 0, dead = false, done = false;
  for (let p = 0; p < 3 && !done; p++) {
    const r = await fetchFeed(chat.u, before);
    if (r.code === 404) { dead = true; break; }
    if (r.code !== 200) break;
    const parsed = parseFeed(r.html, chat.u);
    if (!parsed.msgs.length) { done = true; break; }
    await savePage(env, chat.u, parsed);
    got += parsed.msgs.length;
    const min = parsed.msgs[0].id;
    before = min;
    if (min <= 1) { done = true; break; }
    await sleep(400);
  }
  await markChat(env, chat.u, { dead, done: done || dead, oldest: before });
  return got;
}

export async function runCrawl(env, n = 5) {
  await ensure(env);
  const due = await chatsDue(env, n);
  let added = 0, chats = 0;
  for (const c of due) {
    chats++;
    added += await crawlOne(env, c);
    await sleep(250);
  }
  return { chats, added, stat: await stats(env) };
}

export async function crawlChat(env, u) {
  await ensure(env);
  const added = await crawlOne(env, { u, oldest: 0 });
  return added;
}
