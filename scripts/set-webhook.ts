import { config } from "../src/config.js";

if (!config.appUrl) throw new Error("Set APP_URL to your deployed Vercel URL.");
const url = `${config.appUrl}/api/telegram`;
const call = async (method: string, body: unknown) => {
  const response = await fetch(`https://api.telegram.org/bot${config.botToken}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const result = await response.json() as { ok?: boolean; description?: string };
  if (!response.ok || !result.ok) throw new Error(`${method} failed: ${result.description ?? response.statusText}`);
};
await call("setWebhook", {
  url, secret_token: config.webhookSecret,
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
