import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import input from "input";

const apiId = Number(process.env.TELEGRAM_API_ID);
const apiHash = process.env.TELEGRAM_API_HASH;
if (!Number.isInteger(apiId) || !apiHash) throw new Error("Set TELEGRAM_API_ID and TELEGRAM_API_HASH in your local .env.local first.");

const client = new TelegramClient(new StringSession(""), apiId, apiHash, { connectionRetries: 5 });
await client.start({
  phoneNumber: async () => await input.text("Your Telegram phone number (international format): "),
  password: async () => await input.text("Telegram 2-step verification password (if enabled): "),
  phoneCode: async () => await input.text("Login code sent by Telegram: "),
  onError: (error) => console.error("Telegram login error:", error.message),
});
console.log("\nLogin successful. Copy this session string directly into Railway's TELEGRAM_SESSION variable. Do not share it in chat or commit it to GitHub:\n");
console.log(client.session.save());
await client.disconnect();
