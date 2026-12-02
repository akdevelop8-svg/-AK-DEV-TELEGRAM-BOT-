import type { IncomingMessage, ServerResponse } from "node:http";

interface SetupRequest extends IncomingMessage {
  url?: string;
  method?: string;
}

export default async function handler(req: SetupRequest, res: ServerResponse): Promise<void> {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  const expected = process.env.WEBHOOK_SETUP_KEY ?? "";
  const provided = new URL(req.url ?? "/", "https://local.invalid").searchParams.get("key") ?? "";
  if (req.method !== "GET") {
    res.statusCode = 405;
    res.setHeader("Allow", "GET");
    res.end(JSON.stringify({ ok: false, error: "Method not allowed" }));
    return;
  }
  if (!expected || provided !== expected) {
    res.statusCode = 401;
    res.end(JSON.stringify({ ok: false, error: "Unauthorized" }));
    return;
  }

  const token = process.env.BOT_TOKEN?.trim() ?? "";
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() ?? "";
  const appUrl = process.env.APP_URL?.trim().replace(/\/$/, "") ?? "";
  if (!token || !secret || !appUrl) {
    res.statusCode = 500;
    res.end(JSON.stringify({ ok: false, error: "Bot configuration is incomplete" }));
    return;
  }

  const callTelegram = async (method: string, body?: unknown) => {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json() as { ok?: boolean; description?: string; result?: any };
    if (!response.ok || !data.ok) throw new Error(data.description ?? `${method} failed`);
    return data.result;
  };

  try {
    const webhookUrl = `${appUrl}/api/telegram`;
    await callTelegram("setWebhook", {
      url: webhookUrl,
      secret_token: secret,
      allowed_updates: ["message", "callback_query"],
      drop_pending_updates: false,
    });
    await callTelegram("setMyCommands", { commands: [
      { command: "start", description: "Open AK Develop menu" },
      { command: "help", description: "How to use this bot" },
      { command: "language", description: "Change language / ቋንቋ" },
      { command: "myid", description: "Show your Telegram ID" },
      { command: "admin", description: "Admin panel (admins only)" }
    ] });
    const info = await callTelegram("getWebhookInfo");
    res.statusCode = 200;
    res.end(JSON.stringify({
      ok: true,
      webhookRegistered: info.url === webhookUrl,
      webhookUrl: info.url,
      pendingUpdates: info.pending_update_count ?? 0,
      commandsRegistered: true,
    }));
  } catch (error) {
    res.statusCode = 502;
    res.end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : "Telegram setup failed" }));
  }
}
