import { runCrawl } from "../../lib/tgcrawl.js";

const json = (d, s = 200) =>
  new Response(JSON.stringify(d), { status: s, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

export const onRequest = async ({ request, env }) => {
  if (!env.CRAWL_KEY) return json({ error: "нет CRAWL_KEY" }, 503);
  if (new URL(request.url).searchParams.get("k") !== env.CRAWL_KEY) return json({ error: "forbidden" }, 403);
  return json(await runCrawl(env, 10));
};
