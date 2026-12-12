#!/usr/bin/env python3
"""Коллектор открытых чатов Telegram.
Работает от твоего аккаунта (MTProto), поэтому видит автора каждого сообщения.
  python collector.py --login
  python collector.py --join chats.txt
  python collector.py --user @nick --limit 200
  python collector.py --serve --port 8080
  python collector.py --watch
"""
import argparse, asyncio, json, os, sqlite3, sys, time
from datetime import datetime, timezone

from telethon import TelegramClient, events, functions, types
from telethon.errors import FloodWaitError, UsernameNotOccupiedError, ChannelPrivateError
from telethon.tl.types import Channel, Chat, User

DB = os.environ.get("COL_DB", "collector.db")
KEY = os.environ.get("COL_KEY", "")
SLEEP = float(os.environ.get("COL_SLEEP", "1.2"))

def db():
    c = sqlite3.connect(DB)
    c.executescript("""
    CREATE TABLE IF NOT EXISTS chats(id INTEGER PRIMARY KEY, username TEXT, title TEXT, kind TEXT, joined INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT, first_name TEXT, last_name TEXT, phone TEXT);
    CREATE TABLE IF NOT EXISTS msgs(id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER, chat_username TEXT, msg_id INTEGER,
        date INTEGER, sender_id INTEGER, sender_name TEXT, text TEXT, link TEXT, UNIQUE(chat_id, msg_id));
    CREATE TABLE IF NOT EXISTS names(user_id INTEGER, name TEXT, username TEXT, seen INTEGER, UNIQUE(user_id, name, username));
    CREATE INDEX IF NOT EXISTS i_m_sender ON msgs(sender_id);
    CREATE INDEX IF NOT EXISTS i_m_chat ON msgs(chat_id, date);
    CREATE INDEX IF NOT EXISTS i_m_text ON msgs(text);
    """)
    return c

def save_chat(entity):
    with db() as c:
        c.execute("INSERT OR REPLACE INTO chats(id, username, title, kind) VALUES (?,?,?,?)",
                  (entity.id, getattr(entity, "username", None), getattr(entity, "title", None),
                   "channel" if isinstance(entity, Channel) else "chat"))

def load_chats():
    with db() as c:
        return [r for r in c.execute("SELECT id, username FROM chats")]

def link_for(username, chat_id, msg_id):
    if username:
        return f"https://t.me/{username}/{msg_id}"
    return f"https://t.me/c/{str(chat_id)[4:]}/{msg_id}"

def name_of(u):
    if not u:
        return "—"
    n = " ".join(x for x in [getattr(u, "first_name", None), getattr(u, "last_name", None)] if x)
    return n or getattr(u, "username", None) or str(getattr(u, "id", "—"))

def save_msg(m, entity):
    u = m.sender
    with db() as c:
        c.execute("""INSERT OR IGNORE INTO msgs(chat_id, chat_username, msg_id, date, sender_id, sender_name, text, link)
                     VALUES (?,?,?,?,?,?,?,?)""",
                  (entity.id, getattr(entity, "username", None), m.id,
                   int(m.date.replace(tzinfo=timezone.utc).timestamp()) if m.date else int(time.time()),
                   getattr(u, "id", None), name_of(u), (m.message or "")[:2000],
                   link_for(getattr(entity, "username", None), entity.id, m.id)))
        if isinstance(u, User):
            c.execute("INSERT OR REPLACE INTO users(id, username, first_name, last_name, phone) VALUES (?,?,?,?,?)",
                      (u.id, u.username, u.first_name, u.last_name, u.phone))
            c.execute("INSERT OR IGNORE INTO names(user_id, name, username, seen) VALUES (?,?,?,?)",
                      (u.id, name_of(u), u.username, int(time.time())))

def client_of(session="collector"):
    api_id = int(os.environ["TG_API_ID"]); api_hash = os.environ["TG_API_HASH"]
    return TelegramClient(session, api_id, api_hash)

async def join_file(cl):
    with open(sys.argv[sys.argv.index("--join") + 1], encoding="utf-8") as f:
        names = [l.strip().lstrip("@") for l in f if l.strip() and not l.startswith("#")]
    for n in names:
        try:
            e = await cl.get_entity(n)
        except UsernameNotOccupiedError:
            print(f"нет такого: {n}"); continue
        except Exception as ex:
            print(f"{n}: {ex}"); continue
        save_chat(e)
        if isinstance(e, Channel) and not getattr(e, "left", False):
            print(f"уже в {n}"); continue
        try:
            await cl(functions.channels.JoinChannelRequest(e))
            print(f"вошёл в {n}")
        except FloodWaitError as fw:
            print(f"лимит, пауза {fw.seconds} с"); await asyncio.sleep(fw.seconds)
        except Exception as ex:
            print(f"{n}: не вошёл ({ex})")
        await asyncio.sleep(SLEEP)

async def find_user(cl, who, limit):
    try:
        user = await cl.get_entity(who if who.isdigit() else who.lstrip("@"))
    except Exception as ex:
        return {"error": f"пользователь не найден: {ex}"}
    if not isinstance(user, User):
        return {"error": "это не пользователь"}
    out = {"id": user.id, "username": user.username, "name": name_of(user), "chats": [], "posts": []}
    for chat_id, uname in load_chats():
        try:
            e = await cl.get_entity(chat_id)
        except Exception:
            continue
        got = 0
        try:
            async for m in cl.iter_messages(e, from_user=user.id, limit=limit):
                save_msg(m, e); got += 1
                out["posts"].append({"chat": uname or e.title, "link": link_for(uname, e.id, m.id),
                                     "date": m.date.strftime("%Y-%m-%d %H:%M"), "text": (m.message or "")[:600]})
        except FloodWaitError as fw:
            await asyncio.sleep(fw.seconds)
        except (ChannelPrivateError, Exception):
            pass
        if got:
            out["chats"].append({"chat": uname or e.title, "n": got})
        await asyncio.sleep(SLEEP)
    with db() as c:
        out["names"] = [{"name": r[0], "username": r[1], "seen": datetime.fromtimestamp(r[2]).strftime("%Y-%m-%d")}
                        for r in c.execute("SELECT name, username, seen FROM names WHERE user_id=? ORDER BY seen", (user.id,))]
        out["total"] = c.execute("SELECT COUNT(*) FROM msgs WHERE sender_id=?", (user.id,)).fetchone()[0]
    out["posts"].sort(key=lambda p: p["date"], reverse=True)
    return out

async def watch(cl):
    ids = [i for i, _ in load_chats()]
    if not ids:
        print("сначала --join"); return
    @cl.on(events.NewMessage(chats=ids))
    async def h(ev):
        try:
            e = await ev.get_chat()
            save_msg(ev.message, e)
        except Exception:
            pass
    print(f"слушаю {len(ids)} чатов"); await cl.run_until_disconnected()

def make_app(cl):
    from aiohttp import web
    app = web.Application()
    def guard(fn):
        async def w(req):
            if KEY and req.headers.get("X-Key") != KEY:
                return web.json_response({"error": "forbidden"}, status=403)
            return await fn(req)
        return w
    async def user(req):
        q = req.query.get("q", "").strip()
        if not q:
            return web.json_response({"error": "нет q"}, status=400)
        lim = min(int(req.query.get("limit", 60)), 200)
        return web.json_response(await find_user(cl, q, lim))
    async def search(req):
        q = req.query.get("q", "").strip()
        if len(q) < 3:
            return web.json_response({"error": "минимум 3 символа"}, status=400)
        with db() as c:
            rows = c.execute("SELECT chat_username, link, date, sender_name, text FROM msgs WHERE text LIKE ? ORDER BY date DESC LIMIT 60",
                             (f"%{q}%",)).fetchall()
        return web.json_response({"total": len(rows), "posts": [
            {"chat": r[0], "link": r[1], "date": datetime.fromtimestamp(r[2]).strftime("%Y-%m-%d %H:%M"),
             "author": r[3], "text": r[4][:400]} for r in rows]})
    async def stat(_):
        with db() as c:
            return web.json_response({
                "chats": c.execute("SELECT COUNT(*) FROM chats").fetchone()[0],
                "msgs": c.execute("SELECT COUNT(*) FROM msgs").fetchone()[0],
                "users": c.execute("SELECT COUNT(DISTINCT sender_id) FROM msgs").fetchone()[0]})
    app.router.add_get("/user", guard(user))
    app.router.add_get("/msg", guard(search))
    app.router.add_get("/stat", guard(stat))
    return app

async def main():
    p = argparse.ArgumentParser()
    p.add_argument("--login", action="store_true")
    p.add_argument("--join"); p.add_argument("--user"); p.add_argument("--limit", type=int, default=60)
    p.add_argument("--serve", action="store_true"); p.add_argument("--port", type=int, default=8080)
    p.add_argument("--watch", action="store_true"); p.add_argument("--export")
    a = p.parse_args()
    db()
    cl = client_of()
    await cl.start()
    try:
        if a.login:
            me = await cl.get_me()
            print("вошёл как", me.id, me.username, "— сессия в collector.session")
        if a.join:
            await join_file(cl)
        if a.user:
            r = await find_user(cl, a.user, a.limit)
            if a.export:
                json.dump(r, open(a.export, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
                print("сохранено в", a.export)
            print(json.dumps({k: r[k] for k in ("id", "username", "name", "total") if k in r}, ensure_ascii=False))
            for p_ in r.get("posts", [])[:20]:
                print(p_["date"], p_["chat"], "—", p_["text"][:90].replace("\n", " "))
        if a.watch:
            await watch(cl)
        if a.serve:
            from aiohttp import web
            runner = web.AppRunner(make_app(cl))
            await runner.setup()
            await web.TCPSite(runner, "0.0.0.0", a.port).start()
            print(f"API на :{a.port}")
            await asyncio.Event().wait()
    finally:
        await cl.disconnect()

if __name__ == "__main__":
    asyncio.run(main())
