/* Открытые проверки без ключей. Только публичные API и страницы. */
import { parsePhone } from "./phonenum.js";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

async function req(url, { ms = 7000, json = false, head = false, raw = false } = {}) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { method: head ? "HEAD" : "GET", headers: { "User-Agent": UA, Accept: "application/json,text/html;q=0.9,*/*;q=0.8" }, redirect: "follow", signal: ac.signal });
    const text = raw || head ? "" : (await r.text()).slice(0, 400000);
    return { code: r.status, text, headers: r.headers, json: json ? (() => { try { return JSON.parse(text); } catch (e) { return null; } })() : null };
  } catch (e) {
    return { code: 0, text: "", headers: new Headers(), json: null, err: e && e.name === "AbortError" ? "таймаут" : "нет ответа" };
  } finally { clearTimeout(t); }
}

const md5 = async (s) => [...new Uint8Array(await crypto.subtle.digest("MD5", new TextEncoder().encode(s)))].map((x) => x.toString(16).padStart(2, "0")).join("");
const clean = (s) => String(s || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const dns = async (name, type) => {
  const r = await req(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`, { json: true });
  return ((r.json && r.json.Answer) || []).map((a) => String(a.data || "").replace(/"/g, ""));
};

/* ---------- номер ---------- */
async function phone(v, env) {
  const p = parsePhone(v);
  if (!p) throw new Error("Не разобрал номер");
  if (!p.e164) throw new Error(p.why || "Не разобрал номер");
  const rows = [
    ["номер", p.e164],
    ["страна", `${p.country} (${p.iso})`],
    ["код", p.cc],
    ["тип линии", p.type],
    ["длина", p.ok ? "верная" : "неверная — " + p.why],
  ];
  if (env.NUMVERIFY_KEY) {
    const r = await req(`https://apilayer.net/api/validate?access_key=${env.NUMVERIFY_KEY}&number=${encodeURIComponent(p.e164)}`, { json: true });
    const j = r.json;
    if (j && j.valid) rows.push(["оператор", j.carrier || "—"], ["регион", j.location || "—"], ["проверка", j.valid ? "номер существует" : "не существует"]);
    else rows.push(["проверка", "нет данных от оператора"]);
  }
  const e = p.e164.replace("+", "");
  return {
    title: "Номер " + p.e164,
    rows,
    lists: [
      { h: "Аккаунты и мессенджеры", items: [["WhatsApp", "https://wa.me/" + e], ["Viber", "https://viber.click/" + e], ["Telegram", "https://t.me/+" + e], ["Truecaller", "https://www.truecaller.com/search/ru/" + e], ["GetContact", "https://getcontact.com/en/search/" + e], ["sync.me", "https://sync.me/search/?number=" + e]] },
      { h: "Поиск", items: [["Google", "https://www.google.com/search?q=%22" + encodeURIComponent(p.e164) + "%22"], ["Яндекс", "https://yandex.ru/search/?text=%22" + encodeURIComponent(p.e164) + "%22"], ["Авито", "https://www.avito.ru/all?q=" + e]] },
    ],
    note: "Оператор по коду не гарантируется: номер мог быть перенесён (MNP). Наличие аккаунта в мессенджере проверяется только переходом по ссылке.",
  };
}

/* ---------- почта ---------- */
async function email(v, env) {
  const e = String(v).trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(e)) throw new Error("Не похоже на адрес");
  const [name, dom] = e.split("@");
  const h = await md5(e);
  const rows = [["адрес", e], ["домен", dom]];
  const mx = await dns(dom, "MX");
  rows.push(["почта домена", mx.length ? "принимает (MX есть)" : "MX не найден"]);
  const g = await req(`https://www.gravatar.com/avatar/${h}?d=404`, { head: true });
  rows.push(["Gravatar", g.code === 200 ? "профиль есть" : g.code === 404 ? "нет" : "не проверить"]);
  if (g.code === 200) {
    const p = await req(`https://www.gravatar.com/${h}.json`, { json: true });
    const j = (p.json && p.json.entry && p.json.entry[0]) || null;
    if (j) {
      if (j.displayName) rows.push(["имя в Gravatar", clean(j.displayName)]);
      if (j.aboutMe) rows.push(["о себе", clean(j.aboutMe).slice(0, 200)]);
      if (j.urls && j.urls.length) rows.push(["ссылки", j.urls.map((u) => u.value).join(", ").slice(0, 300)]);
    }
  }
  const lc = await req(`https://leakcheck.io/api/public?check=${encodeURIComponent(e)}`, { json: true });
  const lj = lc.json;
  rows.push(["утечки (leakcheck)", lj && lj.found ? `${lj.found} источников` : lc.code === 200 ? "не найдено" : "сервис не ответил"]);
  if (lj && Array.isArray(lj.sources) && lj.sources.length) rows.push(["где светился", lj.sources.slice(0, 10).map((s) => s.name).join(", ")]);
  const xo = await req(`https://api.xposedornot.com/v1/check-email/${encodeURIComponent(e)}`, { json: true });
  const xj = xo.json;
  if (xj && xj.breaches) rows.push(["утечки (XposedOrNot)", String((xj.breaches || []).length) + " шт."]);
  const gh = await req(`https://api.github.com/search/users?q=${encodeURIComponent(e)}+in:email&per_page=5`, { json: true });
  const gj = gh.json;
  if (gj && gj.total_count) rows.push(["GitHub", gj.items.map((u) => u.login).join(", ")]);
  return {
    title: "Почта " + e,
    rows,
    lists: [{ h: "Дальше", items: [["Have I Been Pwned", "https://haveibeenpwned.com/account/" + encodeURIComponent(e)], ["Epieos", "https://epieos.com/?q=" + encodeURIComponent(e)], ["Google", "https://www.google.com/search?q=%22" + encodeURIComponent(e) + "%22"], ["Яндекс", "https://yandex.ru/search/?text=%22" + encodeURIComponent(e) + "%22"], ["GitHub по почте", "https://github.com/search?q=" + encodeURIComponent(e) + "&type=users"]] }],
    note: "Публичные источники утечек отдают не всё: часть баз только в платных версиях. Совпадение адреса не значит, что аккаунт принадлежит одному человеку.",
  };
}

/* ---------- IP ---------- */
async function ip(v) {
  const a = String(v).trim();
  if (!/^[0-9a-f:.]{3,45}$/i.test(a)) throw new Error("Не похоже на IP");
  const rows = [["адрес", a]];
  const g = await req(`https://ipapi.co/${encodeURIComponent(a)}/json/`, { json: true });
  const j = g.json;
  if (j && !j.error) {
    rows.push(["страна", [j.country_name, j.country_code].filter(Boolean).join(" / ") || "—"], ["регион", j.region || "—"], ["город", j.city || "—"], ["провайдер", j.org || j.asn || "—"], ["часовой пояс", j.timezone || "—"]);
  } else {
    const f = await req(`http://ip-api.com/json/${encodeURIComponent(a)}?fields=status,country,regionName,city,isp,org,as,timezone`, { json: true });
    const fj = f.json;
    if (fj && fj.status === "success") rows.push(["страна", fj.country || "—"], ["регион", fj.regionName || "—"], ["город", fj.city || "—"], ["провайдер", fj.isp || fj.org || "—"], ["AS", fj.as || "—"]);
    else rows.push(["гео", "сервис не ответил"]);
  }
  const ptr = await dns(a, "PTR");
  if (ptr.length) rows.push(["PTR", ptr.join(", ")]);
  const bg = await req(`https://api.bgpview.io/ip/${encodeURIComponent(a)}`, { json: true });
  const bj = bg.json && bg.json.data;
  if (bj && bj.prefixes && bj.prefixes.length) rows.push(["префикс", bj.prefixes.slice(0, 3).map((p) => p.prefix + " (" + (p.description || "") + ")").join(", ").slice(0, 300)]);
  const sh = await req(`https://internetdb.shodan.io/${encodeURIComponent(a)}`, { json: true });
  const sj = sh.json;
  if (sj && !sj.detail) {
    rows.push(["открытые порты", (sj.ports || []).join(", ") || "нет данных"]);
    if (sj.hostnames && sj.hostnames.length) rows.push(["имена", sj.hostnames.slice(0, 5).join(", ")]);
    if (sj.tags && sj.tags.length) rows.push(["теги", sj.tags.join(", ")]);
    if (sj.vulns && sj.vulns.length) rows.push(["CVE", sj.vulns.slice(0, 12).join(", ")]);
  }
  return {
    title: "IP " + a,
    rows,
    lists: [{ h: "Дальше", items: [["Shodan", "https://www.shodan.io/host/" + encodeURIComponent(a)], ["urlscan", "https://urlscan.io/ip/" + encodeURIComponent(a)], ["Whois по IP (RDAP)", "https://rdap.org/ip/" + encodeURIComponent(a)], ["BGP", "https://bgp.he.net/ip/" + encodeURIComponent(a)]] }],
    note: "Данные геолокации приблизительны. Порт на Shodan InternetDB — то, что уже просканировано, а не полный скан.",
  };
}

/* ---------- домен ---------- */
async function dom(v) {
  const d = String(v).trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) throw new Error("Не похоже на домен");
  const rows = [["домен", d]];
  const rd = await req(`https://rdap.org/domain/${encodeURIComponent(d)}`, { json: true });
  const rj = rd.json;
  if (rj && rj.ldhName) {
    const ev = (t) => ((rj.events || []).find((x) => x.eventAction === t) || {}).eventDate || "";
    rows.push(["регистратор", ((rj.entities || []).find((x) => (x.roles || []).includes("registrar")) || {}).handle || "—"]);
    if (ev("registration")) rows.push(["создан", ev("registration").slice(0, 10)]);
    if (ev("expiration")) rows.push(["истекает", ev("expiration").slice(0, 10)]);
    if (ev("last changed")) rows.push(["изменён", ev("last changed").slice(0, 10)]);
    if (rj.status) rows.push(["статус", [].concat(rj.status).join(", ")]);
  } else rows.push(["WHOIS", rd.code === 404 ? "домена нет в RDAP" : "реестр не ответил"]);
  for (const t of ["A", "MX", "NS", "TXT"]) {
    const r = await dns(d, t);
    if (r.length) rows.push([t, r.slice(0, 4).join(", ").slice(0, 250)]);
  }
  const crt = await req(`https://crt.sh/?q=${encodeURIComponent("%." + d)}&output=json`, { json: true, ms: 12000 });
  let subs = [];
  if (Array.isArray(crt.json)) {
    subs = [...new Set(crt.json.flatMap((c) => String(c.name_value || "").split("\n")))].filter((x) => x.endsWith("." + d) || x === d).slice(0, 60);
  }
  const ht = await req(`https://api.hackertarget.com/hostsearch/?q=${encodeURIComponent(d)}`, { raw: false });
  if (ht.code === 200 && !/error|API count/i.test(ht.text)) {
    const more = ht.text.split("\n").map((l) => l.split(",")[0]).filter((x) => x && x.includes(d));
    subs = [...new Set(subs.concat(more))].slice(0, 80);
  }
  const wb = await req(`http://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(d)}&output=json&fl=original&collapse=urlkey&limit=40`, { json: true, ms: 12000 });
  const urls = Array.isArray(wb.json) ? wb.json.slice(1).map((x) => x[0]).slice(0, 30) : [];
  return {
    title: "Домен " + d,
    rows,
    lists: [
      ...(subs.length ? [{ h: "Поддомены (" + subs.length + ")", items: subs.slice(0, 40).map((s) => [s, "https://" + s]) }] : []),
      ...(urls.length ? [{ h: "Из архива", items: urls.map((u) => [u.slice(0, 70), "https://web.archive.org/web/2024/" + u]) }] : []),
      { h: "Дальше", items: [["urlscan", "https://urlscan.io/domain/" + d], ["crt.sh", "https://crt.sh/?q=" + encodeURIComponent("%." + d)], ["Wayback", "https://web.archive.org/web/*/" + d], ["VirusTotal", "https://www.virustotal.com/gui/domain/" + d], ["Открытые порты", "https://www.shodan.io/search?query=hostname%3A" + d]] },
    ],
    note: "WHOIS через RDAP отдаёт только то, что публикует реестр: у .ru и части зон владельца там нет.",
  };
}

/* ---------- хеш ---------- */
async function hash(v) {
  const h = String(v).trim().toLowerCase();
  if (!/^[a-f0-9]{32}$|^[a-f0-9]{40}$|^[a-f0-9]{64}$/.test(h)) throw new Error("Нужен MD5, SHA1 или SHA256 в hex");
  const kind = h.length === 32 ? "MD5" : h.length === 40 ? "SHA1" : "SHA256";
  const rows = [["тип", kind], ["длина", String(h.length)]];
  if (kind !== "SHA256") {
    const svc = kind === "MD5" ? "md5" : "sha1";
    const r = await req(`https://www.nitrxgen.net/${svc}db/${h}/`, { raw: false });
    const out = r.text.trim();
    rows.push(["расшифровка", r.code === 200 && out && !/<html/i.test(out) ? out.slice(0, 200) : "в базе нет"]);
    const g = await req(`https://${svc}.gromweb.com/?${svc}=${h}`, { raw: false });
    const m = g.text.match(/<em>([^<]{1,120})<\/em>/);
    if (m && !rows.some((x) => x[0] === "расшифровка")) rows.push(["расшифровка", clean(m[1])]);
  }
  return {
    title: kind + " " + h.slice(0, 16) + "…",
    rows,
    lists: [{ h: "Дальше", items: [["VirusTotal", "https://www.virustotal.com/gui/file/" + h], ["MalwareBazaar", "https://bazaar.abuse.ch/browse.php?search=hash%3A" + h], ["Google", "https://www.google.com/search?q=%22" + h + "%22"]] }],
    note: "Расшифровка ищется в публичных радужных таблицах, поэтому находит только простые строки и старые пароли.",
  };
}

/* ---------- кошелёк ---------- */
async function coin(v) {
  const a = String(v).trim();
  const isBtc = /^(bc1|[13])[a-zA-HJ-NP-Z0-9]{25,62}$/.test(a);
  const isEth = /^0x[a-f0-9]{40}$/i.test(a);
  const isTrx = /^T[a-zA-HJ-NP-Z0-9]{33}$/.test(a);
  if (!isBtc && !isEth && !isTrx) throw new Error("Не похоже на адрес BTC, ETH или TRON");
  const rows = [["адрес", a], ["сеть", isBtc ? "Bitcoin" : isEth ? "Ethereum" : "TRON"]];
  if (isBtc) {
    const r = await req(`https://blockstream.info/api/address/${a}`, { json: true });
    const j = r.json;
    if (j && j.chain_stats) {
      const c = j.chain_stats;
      rows.push(["баланс", (c.funded_txo_sum - c.spent_txo_sum) / 1e8 + " BTC"], ["входящих", String(c.tx_count)], ["всего операций", String(c.tx_count)]);
    } else rows.push(["данные", "эксплорер не ответил"]);
  } else if (isEth) {
    const r = await req(`https://eth.blockscout.com/api/v2/addresses/${a}`, { json: true });
    const j = r.json;
    if (j && j.hash) {
      rows.push(["баланс", (Number(j.coin_balance || 0) / 1e18).toFixed(6) + " ETH"], ["транзакций", String(j.transactions_count || 0)], ["тип", j.is_contract ? "контракт" : "обычный адрес"]);
    } else rows.push(["данные", "эксплорер не ответил"]);
  } else {
    const r = await req(`https://apilist.tronscanapi.com/api/account?address=${a}`, { json: true });
    const j = r.json;
    if (j && j.address) rows.push(["баланс", Number(j.balance || 0) / 1e6 + " TRX"], ["транзакций", String(j.transactions || 0)]);
    else rows.push(["данные", "эксплорер не ответил"]);
  }
  return {
    title: "Кошелёк " + a.slice(0, 14) + "…",
    rows,
    lists: [{ h: "Дальше", items: [["Эксплорер", isBtc ? "https://blockstream.info/address/" + a : isEth ? "https://eth.blockscout.com/address/" + a : "https://tronscan.org/#/address/" + a], ["Google", "https://www.google.com/search?q=%22" + a + "%22"]] }],
    note: "Адрес не привязан к человеку. Имя владельца видно только если он сам его публиковал или адрес есть на бирже.",
  };
}

/* ---------- ссылка ---------- */
async function url(v) {
  let u;
  try { u = new URL(/^https?:\/\//i.test(v) ? v : "https://" + v); } catch (e) { throw new Error("Не разобрал ссылку"); }
  if (!/^https?:$/.test(u.protocol)) throw new Error("Только http и https");
  if (/^(localhost|127\.|10\.|192\.168\.)/.test(u.hostname)) throw new Error("Локальный адрес не проверить с сервера");
  const rows = [["адрес", u.href], ["домен", u.hostname]];
  const r = await req(u.href, { raw: false, ms: 9000 });
  rows.push(["код", String(r.code || r.err)]);
  rows.push(["редирект", r.headers.get("location") || "нет"]);
  rows.push(["сервер", r.headers.get("server") || "—"]);
  rows.push(["тип", r.headers.get("content-type") || "—"]);
  const t = r.text.match(/<title[^>]*>([\s\S]{0,200}?)<\/title>/i);
  if (t) rows.push(["заголовок", clean(t[1])]);
  const ipr = await dns(u.hostname, "A");
  if (ipr.length) rows.push(["IP", ipr.slice(0, 3).join(", ")]);
  const wb = await req(`http://archive.org/wayback/available?url=${encodeURIComponent(u.href)}`, { json: true });
  const c = wb.json && wb.json.archived_snapshots && wb.json.archived_snapshots.closest;
  return {
    title: "Ссылка " + u.hostname,
    rows,
    lists: [{ h: "Дальше", items: [["urlscan", "https://urlscan.io/liveshot/?url=" + encodeURIComponent(u.href)], ["Wayback", c ? c.url : "https://web.archive.org/web/*/" + u.href], ["VirusTotal", "https://www.virustotal.com/gui/url/" + btoa(u.href).replace(/=+$/, "")], ["Google", "https://www.google.com/search?q=%22" + encodeURIComponent(u.href) + "%22"]] }],
    note: "Сервер видит только первый ответ. Скрипты и то, что показывается после входа, так не проверить.",
  };
}

export const PROBE = { phone, email, ip, dom, hash, coin, url };
