/**
 * Helper: prints the chat ids that recently messaged your bot.
 * 1. Set TELEGRAM_BOT_TOKEN in .env  2. Send any message to your bot in Telegram  3. npm run telegram:chat-id
 */
import { config } from "../config.js";

if (!config.telegramBotToken) {
  console.error("Set TELEGRAM_BOT_TOKEN in backend/.env first.");
  process.exit(1);
}
const res = await fetch(`https://api.telegram.org/bot${config.telegramBotToken}/getUpdates`);
const json = (await res.json()) as { ok: boolean; description?: string; result?: { message?: { chat: { id: number; type: string; title?: string; first_name?: string; username?: string } } }[] };
if (!json.ok) {
  console.error("Telegram error:", json.description);
  process.exit(1);
}
const chats = new Map<number, string>();
for (const u of json.result ?? []) {
  const c = u.message?.chat;
  if (c) chats.set(c.id, `${c.type} ${c.title ?? c.first_name ?? ""} ${c.username ? "@" + c.username : ""}`.trim());
}
if (chats.size === 0) console.log("No messages found. Open your bot in Telegram, press Start / send 'hi', then run this again.");
for (const [id, desc] of chats) console.log(`TELEGRAM_CHAT_ID=${id}   (${desc})`);
