import type { IncomingMessage, ServerResponse } from "node:http";
import { config as appConfig } from "../src/config.js";
import { telegramWebhook } from "../src/bot.js";

interface TelegramRequest extends IncomingMessage {
  method?: string;
}

// Let grammY consume the raw Telegram update stream.
export const config = { api: { bodyParser: false } };

export default async function handler(req: TelegramRequest, res: ServerResponse): Promise<void> {
  const suppliedSecret = req.headers["x-telegram-bot-api-secret-token"];
  if (typeof suppliedSecret !== "string" || suppliedSecret !== appConfig.webhookSecret) {
    res.statusCode = 401;
    res.end("Unauthorized");
    return;
  }
  if (req.method !== "POST") {
    res.statusCode = 405;
    res.setHeader("Allow", "POST");
    res.end("Method not allowed");
    return;
  }
  await (telegramWebhook as unknown as (request: IncomingMessage, response: ServerResponse) => Promise<void>)(req, res);
}
