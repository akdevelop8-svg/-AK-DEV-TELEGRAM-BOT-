const token = process.env.BOT_TOKEN?.trim();
const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
const appUrl = process.env.APP_URL?.trim().replace(/\/$/, "");
if (!token || !secret || !appUrl) {
  throw new Error("Set BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and APP_URL in .env.local first.");
}
if (!/^[A-Za-z0-9_-]{32,256}$/.test(secret)) {
  throw new Error("TELEGRAM_WEBHOOK_SECRET must be 32–256 characters using letters, numbers, _ or -.");
}
const call = async (method, body) => {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok || !result.ok) {
    throw new Error(`${method} failed: ${result.description ?? response.statusText}`);
  }
  return result;
};
const url = `${appUrl}/api/telegram`;
await call("setWebhook", {
  url, secret_token: secret,
  allowed_updates: ["message", "callback_query"],
  drop_pending_updates: false
});
await call("setMyCommands", { commands: [
  { command: "start", description: "Open AK Develop menu" },
  { command: "help", description: "How to use this bot" },
  { command: "language", description: "Change language / ቋንቋ" },
  { command: "myid", description: "Show your Telegram ID" },
  { command: "admin", description: "Admin panel (admins only)" }
] });
console.log(`Webhook and commands registered: ${url}`);
