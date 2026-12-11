// lib/afk.js
const afkCache = new Map();

// Управление глобальным автоответчиком (для всех чатов)
export async function setGlobalAfk(env, uid, arg) {
  if (arg.toLowerCase() === "off") {
    await env.DB.delete("afk_global:" + uid);
    return "🔴 Глобальный автоответчик выключен.";
  }
  const reply = arg || "Сейчас не на связи, отвечу позже.";
  await env.DB.put("afk_global:" + uid, reply);
  return "🟢 Глобальный автоответчик включён.\nТекст: " + reply + "\n\nВыключить: .afk off";
}

// Управление локальным автоответчиком (для конкретного чата)
export async function setLocalAfk(env, uid, chatId, arg) {
  if (arg.toLowerCase() === "off") {
    await env.DB.delete(`afk_local:${uid}:${chatId}`);
    return "🔴 Автоответчик в этом чате выключен.";
  }
  const reply = arg || "Сейчас не на связи, отвечу позже.";
  await env.DB.put(`afk_local:${uid}:${chatId}`, reply);
  return "🟢 Автоответчик в этом чате включён.\nТекст: " + reply + "\n\nВыключить: .afk off";
}

// Проверка: отвечал ли ты в этот чат за последние 5 минут
async function recentlyActive(env, uid, chatId) {
  const key = `last_msg:${uid}:${chatId}`;
  const last = await env.DB.get(key);
  if (!last) return false;
  const diff = Date.now() - parseInt(last, 10);
  return diff < 5 * 60 * 1000; // 5 минут
}

// Обновление времени последнего сообщения от владельца
export async function markActive(env, uid, chatId) {
  await env.DB.put(`last_msg:${uid}:${chatId}`, Date.now().toString(), { expirationTtl: 600 });
}

// Проверка и отправка автоответа (вызывается при каждом входящем сообщении)
export async function handleAfkMessage(env, m, bcid, conn, tgApi) {
  // Если ты сам только что писал в этот чат — молчим
  if (await recentlyActive(env, conn.uid, m.chat.id)) return false;

  // 1. Проверяем локальный автоответ (для этого чата)
  let afk = await env.DB.get(`afk_local:${conn.uid}:${m.chat.id}`);
  
  // 2. Если локального нет, проверяем глобальный (для всех чатов)
  if (!afk) {
    afk = await env.DB.get("afk_global:" + conn.uid);
  }

  if (!afk) return false; // Автоответчик выключен везде

  const chatKey = `${conn.uid}:${m.chat.id}`;
  const now = Date.now();
  
  // Отвечаем не чаще раза в 10 секунд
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
