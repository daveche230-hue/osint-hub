/* Серверные проверки, которые браузер сам сделать не может (CORS).
   Только публичные страницы и открытые API. Ничего не обходит и не взламывает. */

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const dec = (s) =>
  String(s)
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(+n); } catch (e) { return ""; } })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => { try { return String.fromCodePoint(parseInt(n, 16)); } catch (e) { return ""; } })
    .replace(/&amp;/g, "&");
const txt = (s) => dec(String(s || "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")).trim();
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/* запрос с таймаутом; никогда не бросает исключение */
export async function http(url, { ms = 6500, manual = false, body = true } = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "text/html,application/json;q=0.9,*/*;q=0.8", "Accept-Language": "en-US,en;q=0.9" },
      redirect: manual ? "manual" : "follow",
      signal: ac.signal,
    });
    let text = "";
    if (body) text = (await r.text()).slice(0, 600000);
    else if (r.body && r.body.cancel) r.body.cancel();
    return { code: r.status, text, loc: r.headers.get("location") || "" };
  } catch (e) {
    return { code: 0, text: "", loc: "", err: e && e.name === "AbortError" ? "таймаут" : "нет ответа" };
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* Проверка ника на сайтах                                            */
/* Правило возвращает "found" (аккаунт есть), "free" (ника нет)       */
/* или null (ответ неоднозначный: сайт закрылся, капча, лимит).       */
/* Неуверенный ответ никогда не выдаём за результат.                  */
/* ------------------------------------------------------------------ */
const st = (r) => (r.code === 200 ? "found" : r.code === 404 ? "free" : null);
const js = (r) => { try { return JSON.parse(r.text); } catch (e) { return undefined; } };

const SITES = [
  { n: "GitHub", f: "https://github.com/{u}", l: "https://github.com/{u}", j: st },
  {
    n: "GitLab", f: "https://gitlab.com/api/v4/users?username={u}", l: "https://gitlab.com/{u}", b: true,
    j: (r) => { if (r.code !== 200) return null; const j = js(r); return Array.isArray(j) ? (j.length ? "found" : "free") : null; },
  },
  {
    n: "Keybase", f: "https://keybase.io/_/api/1.0/user/lookup.json?usernames={u}&fields=basics", l: "https://keybase.io/{u}", b: true,
    j: (r) => { if (r.code !== 200) return null; const j = js(r); if (!j || !j.status || j.status.code !== 0 || !Array.isArray(j.them)) return null; return j.them[0] ? "found" : "free"; },
  },
  {
    n: "Hacker News", f: "https://hacker-news.firebaseio.com/v0/user/{u}.json", l: "https://news.ycombinator.com/user?id={u}", b: true,
    j: (r) => { if (r.code !== 200) return null; const t = r.text.trim(); return t === "null" ? "free" : t.startsWith("{") ? "found" : null; },
  },
  { n: "Docker Hub", f: "https://hub.docker.com/v2/users/{u}/", l: "https://hub.docker.com/u/{u}", j: st },
  { n: "Dev.to", f: "https://dev.to/api/users/by_username?url={u}", l: "https://dev.to/{u}", j: st },
  { n: "Habr", f: "https://habr.com/ru/users/{u}/", l: "https://habr.com/ru/users/{u}/", j: st },
  {
    n: "Steam", f: "https://steamcommunity.com/id/{u}/?xml=1", l: "https://steamcommunity.com/id/{u}", b: true,
    j: (r) => { if (r.code !== 200) return null; if (/<error>/i.test(r.text)) return "free"; return /<steamID64>/i.test(r.text) ? "found" : null; },
  },
  { n: "SoundCloud", f: "https://soundcloud.com/{u}", l: "https://soundcloud.com/{u}", j: st },
  { n: "Behance", f: "https://www.behance.net/{u}", l: "https://www.behance.net/{u}", j: st },
  { n: "Dribbble", f: "https://dribbble.com/{u}", l: "https://dribbble.com/{u}", j: st },
  { n: "Patreon", f: "https://www.patreon.com/{u}", l: "https://www.patreon.com/{u}", j: st },
  { n: "Medium", f: "https://medium.com/@{u}", l: "https://medium.com/@{u}", j: st },
  { n: "Last.fm", f: "https://www.last.fm/user/{u}", l: "https://www.last.fm/user/{u}", j: st },
  { n: "Pastebin", f: "https://pastebin.com/u/{u}", l: "https://pastebin.com/u/{u}", j: st },
  { n: "Reddit", f: "https://www.reddit.com/user/{u}/about.json", l: "https://www.reddit.com/user/{u}", j: st },
  { n: "YouTube", f: "https://www.youtube.com/@{u}", l: "https://www.youtube.com/@{u}", m: true, j: st },
  { n: "Chess.com", f: "https://api.chess.com/pub/player/{u}", l: "https://www.chess.com/member/{u}", j: st },
  { n: "Lichess", f: "https://lichess.org/api/user/{u}", l: "https://lichess.org/@/{u}", j: st },
  {
    n: "Codeforces", f: "https://codeforces.com/api/user.info?handles={u}", l: "https://codeforces.com/profile/{u}", b: true,
    j: (r) => { const j = js(r); if (!j) return null; if (j.status === "OK") return "found"; return j.status === "FAILED" && /not found/i.test(j.comment || "") ? "free" : null; },
  },
  { n: "Gravatar", f: "https://en.gravatar.com/{u}.json", l: "https://gravatar.com/{u}", j: st },
  {
    n: "Minecraft", f: "https://api.mojang.com/users/profiles/minecraft/{u}", l: "https://namemc.com/profile/{u}",
    j: (r) => (r.code === 200 ? "found" : r.code === 404 || r.code === 204 ? "free" : null),
  },
  {
    n: "Wikipedia", f: "https://en.wikipedia.org/w/api.php?action=query&list=users&ususers={u}&format=json", l: "https://en.wikipedia.org/wiki/User:{u}", b: true,
    j: (r) => { if (r.code !== 200) return null; const j = js(r); const x = j && j.query && j.query.users && j.query.users[0]; if (!x) return null; return x.missing !== undefined || x.invalid !== undefined ? "free" : x.userid ? "found" : null; },
  },
  { n: "Mastodon (mstdn.social)", f: "https://mstdn.social/api/v1/accounts/lookup?acct={u}", l: "https://mstdn.social/@{u}", j: st },
  { n: "Bitbucket", f: "https://api.bitbucket.org/2.0/workspaces/{u}", l: "https://bitbucket.org/{u}/", j: st },
];

/* сайты, которые не отдают проверку ботам: даём ссылки для ручной проверки */
export const MANUAL = [
  ["Instagram", "https://instagram.com/{u}"], ["TikTok", "https://tiktok.com/@{u}"], ["X", "https://x.com/{u}"],
  ["Facebook", "https://facebook.com/{u}"], ["LinkedIn", "https://linkedin.com/in/{u}"], ["VK", "https://vk.com/{u}"],
  ["OK", "https://ok.ru/{u}"], ["Twitch", "https://twitch.tv/{u}"], ["Pinterest", "https://pinterest.com/{u}"],
  ["Threads", "https://www.threads.net/@{u}"], ["Snapchat", "https://www.snapchat.com/add/{u}"],
];

export async function nickScan(u) {
  const enc = encodeURIComponent(u);
  const jobs = SITES.map(async (s) => {
    const r = await http(s.f.replace("{u}", enc), { manual: !!s.m, body: !!s.b });
    let v = null;
    try { v = s.j(r); } catch (e) { v = null; }
    return { n: s.n, url: s.l.replace("{u}", enc), s: v || "unknown", code: r.code, err: r.err || "" };
  });
  jobs.push((async () => {
    const p = await tgPage(u);
    return { n: "Telegram", url: "https://t.me/" + enc, s: p.code !== 200 ? "unknown" : p.exists ? "found" : "free", code: p.code, err: p.err || "" };
  })());
  const res = await Promise.all(jobs);
  const order = { found: 0, unknown: 1, free: 2 };
  res.sort((a, b) => order[a.s] - order[b.s] || a.n.localeCompare(b.n));
  return { u, res, manual: MANUAL.map(([n, url]) => [n, url.replace("{u}", enc)]) };
}

/* ------------------------------------------------------------------ */
/* Telegram: публичная страница t.me/<ник> и превью t.me/s/<ник>      */
/* ------------------------------------------------------------------ */
const grab = (h, re) => { const m = h.match(re); return m ? txt(m[1]) : ""; };

export function parseTgPage(html, u) {
  const ogTitle = (html.match(/<meta property="og:title" content="([^"]*)"/) || [])[1] || "";
  const og = dec(ogTitle);
  const title = grab(html, /<div class="tgme_page_title"[^>]*>([\s\S]*?)<\/div>/);
  const desc = grab(html, /<div class="tgme_page_description[^"]*"[^>]*>([\s\S]*?)<\/div>/);
  const extra = grab(html, /<div class="tgme_page_extra"[^>]*>([\s\S]*?)<\/div>/);
  const action = grab(html, /<a class="tgme_action_button_new[^"]*"[^>]*>([\s\S]*?)<\/a>/);
  const photoRaw = (html.match(/<img class="tgme_page_photo_image"[^>]*src="([^"]+)"/) || [])[1] || "";
  const photo = /^https:\/\//i.test(dec(photoRaw)) ? dec(photoRaw) : "";
  /* у несуществующего ника og:title выглядит как «Telegram: Contact @ник» */
  const noPage = /^Telegram:\s*Contact\s*@/i.test(og) && !photo;
  const exists = !noPage && !!(photo || (title && title.toLowerCase() !== "@" + u.toLowerCase()));
  let kind = "";
  if (exists) {
    if (/subscriber/i.test(extra)) kind = "канал";
    else if (/member/i.test(extra)) kind = "группа";
    else if (/bot$/i.test(u) || /bot/i.test(action)) kind = "бот";
    else kind = "пользователь";
  }
  return { exists, kind, title: exists ? title : "", desc: exists ? desc : "", extra: exists ? extra : "", action, photo: exists ? photo : "" };
}

async function tgPage(u) {
  const r = await http("https://t.me/" + encodeURIComponent(u));
  if (r.code !== 200) return { code: r.code, err: r.err || "", exists: false };
  return { code: 200, ...parseTgPage(r.text, u) };
}

export function parseTgPreview(html, u) {
  if (!/tgme_channel_info|tgme_widget_message/.test(html)) return null;
  const title = grab(html, /<div class="tgme_channel_info_header_title"[^>]*>([\s\S]*?)<\/div>/);
  const desc = grab(html, /<div class="tgme_channel_info_description"[^>]*>([\s\S]*?)<\/div>/);
  const counters = [];
  const cre = /<div class="tgme_channel_info_counter"><span class="counter_value">([^<]*)<\/span>\s*<span class="counter_type">([^<]*)<\/span>/g;
  let m;
  while ((m = cre.exec(html))) counters.push([txt(m[1]), txt(m[2])]);

  const me = u.toLowerCase();
  const posts = html.split('class="tgme_widget_message_wrap').slice(1).map((w) => {
    const d = w.match(/<a class="tgme_widget_message_date" href="([^"]+)"[^>]*><time[^>]*datetime="([^"]+)"/);
    const t = w.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    const v = w.match(/<span class="tgme_widget_message_views">([^<]+)<\/span>/);
    const fw = w.match(/<a class="tgme_widget_message_forwarded_from_name" href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    return {
      url: d ? dec(d[1]) : "", date: d ? d[2] : "", views: v ? txt(v[1]) : "",
      raw: t ? t[1] : "", text: t ? txt(t[1]) : "",
      fwd: fw ? { url: dec(fw[1]), name: txt(fw[2]) } : null,
    };
  });

  /* упоминания и пересылки: самый полезный след к связанным каналам */
  const ment = new Map();
  const bump = (name) => { const k = name.toLowerCase(); if (k !== me) ment.set(k, (ment.get(k) || 0) + 1); };
  const fwds = new Map();
  for (const p of posts) {
    const seen = new Set();
    for (const x of p.raw.matchAll(/href="https?:\/\/t\.me\/([A-Za-z][\w]{3,31})(?:\/\d+)?"/g)) seen.add(x[1].toLowerCase());
    for (const x of p.text.matchAll(/(?:^|[^\w])@([A-Za-z][\w]{3,31})/g)) seen.add(x[1].toLowerCase());
    seen.forEach(bump);
    if (p.fwd) {
      const f = (p.fwd.url.match(/t\.me\/([A-Za-z][\w]{3,31})/) || [])[1];
      const key = f || p.fwd.name;
      if (key) fwds.set(key, { name: p.fwd.name || key, user: f || "", n: ((fwds.get(key) || {}).n || 0) + 1 });
    }
  }
  const top = (map) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15);
  return {
    title, desc, counters, total: posts.length,
    posts: posts.slice(-6).reverse().map((p) => ({ url: p.url, date: p.date, views: p.views, text: cut(p.text, 300) })),
    mentions: top(ment),
    forwards: [...fwds.values()].sort((a, b) => b.n - a.n).slice(0, 10),
  };
}

export async function tgProfile(u) {
  const enc = encodeURIComponent(u);
  const [p, s] = await Promise.all([http("https://t.me/" + enc), http("https://t.me/s/" + enc, { manual: true })]);
  if (p.code !== 200) return { u, ok: false, code: p.code, err: p.err || "" };
  const info = parseTgPage(p.text, u);
  const channel = s.code === 200 ? parseTgPreview(s.text, u) : null;
  return { u, ok: true, ...info, channel };
}
