import type { IncomingMessage, ServerResponse } from "node:http";

interface TelegramRequest extends IncomingMessage { method?: string; }
export const config = { api: { bodyParser: false } };

export default async function handler(req: TelegramRequest, res: ServerResponse): Promise<void> {
  if (req.method !== "POST") {
    res.statusCode = 405;
    res.setHeader("Allow", "POST");
    res.end("Method not allowed");
    return;
  }

  const botToken = process.env.BOT_TOKEN?.trim();
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!botToken || !expectedSecret || !/^[A-Za-z0-9_-]{32,256}$/.test(expectedSecret)) {
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ ok: false, error: "Telegram webhook is not configured." }));
    return;
  }

  const suppliedSecret = req.headers["x-telegram-bot-api-secret-token"];
  if (typeof suppliedSecret !== "string" || suppliedSecret !== expectedSecret) {
    res.statusCode = 401;
    res.end("Unauthorized");
    return;
  }

  try {
    const { telegramWebhook } = await import("../src/bot.js");
    await telegramWebhook(req, res);
  } catch (error) {
    console.error("Telegram webhook handler failed:", error);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ ok: false, error: "Webhook handler failed." }));
    }
  }
}
