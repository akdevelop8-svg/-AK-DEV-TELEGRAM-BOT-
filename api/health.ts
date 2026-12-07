import type { IncomingMessage, ServerResponse } from "node:http";

interface HealthRequest extends IncomingMessage {
  method?: string;
}

type WebhookInfo = { url?: string; pending_update_count?: number; last_error_date?: number; last_error_message?: string };

type TelegramApiResult<T> = {
  ok: boolean;
  result?: T;
  description?: string;
};

async function telegramCall<T>(token: string, method: string, body?: Record<string, unknown>): Promise<T> {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: body ? "POST" : "GET",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  const payload = await response.json() as TelegramApiResult<T>;
  if (!response.ok || !payload.ok || payload.result === undefined) {
    throw new Error(payload.description || `Telegram ${method} failed with HTTP ${response.status}`);
  }
  return payload.result;
}

export default async function handler(req: HealthRequest, res: ServerResponse): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405;
    res.setHeader("Allow", "GET, HEAD");
    res.end("Method not allowed");
    return;
  }

  const token = process.env.BOT_TOKEN?.trim() ?? "";
  const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() ?? "";
  const appUrl = process.env.APP_URL?.trim().replace(/\/$/, "") ?? "";
  const databaseConfigured = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
  const botConfigured = Boolean(token && webhookSecret);
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const channelPublishingConfigured = Boolean(process.env.CRON_SECRET?.trim());
  const adminIds = (process.env.ADMIN_TELEGRAM_IDS ?? process.env.ADMIN_TELEGRAM_ID ?? "")
    .split(",")
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isSafeInteger(value) && value > 0);

  let webhook: WebhookInfo | null = null;
  let botUsername: string | null = null;
  let webhookError: string | null = null;

  if (!token || !webhookSecret || !appUrl) {
    webhookError = !token ? "BOT_TOKEN is missing." : !webhookSecret
      ? "TELEGRAM_WEBHOOK_SECRET is missing."
      : "APP_URL is missing; set it to the canonical production URL.";
  } else if (!/^[A-Za-z0-9_-]{32,256}$/.test(webhookSecret)) {
    webhookError = "TELEGRAM_WEBHOOK_SECRET must be 32–256 characters using letters, numbers, _ or -.";
  } else {
    try {
      const webhookUrl = `${appUrl}/api/telegram`;
      await telegramCall<boolean>(token, "setWebhook", {
        url: webhookUrl,
        secret_token: webhookSecret,
        allowed_updates: ["message", "callback_query"],
        drop_pending_updates: false,
      });
      const [info, me] = await Promise.all([
        telegramCall<WebhookInfo>(token, "getWebhookInfo"),
        telegramCall<{ username?: string }>(token, "getMe"),
      ]);
      webhook = info;
      botUsername = me.username ?? null;
      if (info?.url !== webhookUrl) webhookError = "Telegram did not confirm the expected webhook URL.";
    } catch (error) {
      webhookError = error instanceof Error ? error.message.slice(0, 300) : "Telegram webhook registration failed.";
    }
  }

  const ok = Boolean(botConfigured && databaseConfigured && !webhookError);
  res.statusCode = ok ? 200 : 503;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify({
    ok,
    service: "ak-dev-telegram-bot",
    botConfigured,
    botUsername,
    webhookConfigured: Boolean(webhook?.url && !webhookError),
    webhookUrl: webhook?.url ?? null,
    pendingUpdates: webhook?.pending_update_count ?? null,
    webhookLastError: webhook?.last_error_message ?? null,
    webhookError,
    databaseConfigured,
    geminiConfigured,
    channelPublishingConfigured,
    adminConfigured: adminIds.length > 0,
    adminCount: adminIds.length,
    timestamp: new Date().toISOString(),
  }));
}
