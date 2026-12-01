import type { IncomingMessage, ServerResponse } from "node:http";
import { config as appConfig } from "../src/config.js";
import { telegramWebhook } from "../src/bot.js";

interface TelegramRequest extends IncomingMessage { method?: string; }

export const config = { api: { bodyParser: false } };

export default async function handler(req: TelegramRequest, res: ServerResponse): Promise<void> {
  if (req.method !== "POST") {
    res.statusCode = 405;
    res.setHeader("Allow", "POST");
    res.end("Method not allowed");
    return;
  }
  const supplied = req.headers["x-telegram-bot-api-secret-token"];
  if (typeof supplied !== "string" || supplied !== appConfig.webhookSecret) {
    res.statusCode = 401;
    res.end("Unauthorized");
    return;
  }
  await telegramWebhook(req, res);
}