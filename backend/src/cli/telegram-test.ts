import { sendTelegram } from "../telegram.js";

const r = await sendTelegram("✅ <b>MovieAlert test</b>\nIf you can read this, Telegram alerts are working.");
console.log(r.ok ? "Sent! Check Telegram." : `Failed: ${r.error}`);
process.exit(r.ok ? 0 : 1);
