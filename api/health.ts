import type { IncomingMessage, ServerResponse } from "node:http";

export default function handler(_req: IncomingMessage, res: ServerResponse): void {
  const databaseConfigured = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
  const botConfigured = Boolean(process.env.BOT_TOKEN && process.env.TELEGRAM_WEBHOOK_SECRET);
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const channelPublishingConfigured = Boolean(process.env.CRON_SECRET?.trim());
  const adminIds = (process.env.ADMIN_TELEGRAM_IDS ?? process.env.ADMIN_TELEGRAM_ID ?? "")
    .split(",")
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isSafeInteger(value) && value > 0);
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify({
    ok: true,
    service: "ak-dev-telegram-bot",
    botConfigured,
    databaseConfigured,
    geminiConfigured,
    channelPublishingConfigured,
    adminConfigured: adminIds.length > 0,
    adminCount: adminIds.length,
    timestamp: new Date().toISOString(),
  }));
}
