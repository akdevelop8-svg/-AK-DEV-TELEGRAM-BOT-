import { config } from "../src/config.js";

if (!config.appUrl) throw new Error("Set APP_URL to your deployed Vercel URL before registering the webhook.");
const url = `${config.appUrl}/api/telegram`;
const response = await fetch(`https://api.telegram.org/bot${config.botToken}/setWebhook`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    url,
    secret_token: config.webhookSecret,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: false,
  }),
});
const result = await response.json() as { ok?: boolean; description?: string };
if (!response.ok || !result.ok) throw new Error(`Telegram setWebhook failed: ${result.description ?? response.statusText}`);

const commandsResponse = await fetch(`https://api.telegram.org/bot${config.botToken}/setMyCommands`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    commands: [
      { command: "start", description: "Open AK Develop menu" },
      { command: "help", description: "How to use this bot" },
      { command: "language", description: "Change language / ቋንቋ" },
      { command: "myid", description: "Show your Telegram ID" },
      { command: "admin", description: "Admin panel (admins only)" }
    ]
  }),
});
const commandsResult = await commandsResponse.json() as { ok?: boolean; description?: string };
if (!commandsResponse.ok || !commandsResult.ok) throw new Error(`setMyCommands failed: ${commandsResult.description ?? commandsResponse.statusText}`);
console.log(`Webhook and command menu registered: ${url}`);
