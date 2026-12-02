import type { IncomingMessage, ServerResponse } from "node:http";
import { bot } from "../src/bot.js";
import { getPromotionContent, listDueGroupPromotions, markGroupPromotionPosted } from "../src/db.js";

type RequestWithHeaders = IncomingMessage & { headers: IncomingMessage["headers"] };

export default async function handler(req: RequestWithHeaders, res: ServerResponse): Promise<void> {
  // Vercel Cron invokes this endpoint with GET and sends CRON_SECRET as a Bearer token.
  if (req.method !== "GET" && req.method !== "POST") {
    res.statusCode = 405;
    res.setHeader("Allow", "GET, POST");
    res.end(JSON.stringify({ ok: false, error: "Method not allowed" }));
    return;
  }
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
    res.statusCode = 401;
    res.end(JSON.stringify({ ok: false, error: "Unauthorized" }));
    return;
  }
  try {
    const [content, dueGroups] = await Promise.all([getPromotionContent(), listDueGroupPromotions()]);
    if (!content || (!content.photo_file_id && !content.caption)) {
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ ok: true, sent: 0, reason: "No promotion content configured" }));
      return;
    }
    const results: Array<{ chatId: number; sent: boolean }> = [];
    for (const group of dueGroups) {
      try {
        if (content.photo_file_id) {
          await bot.api.sendPhoto(group.chat_id, content.photo_file_id, {
            caption: content.caption.slice(0, 1000) || undefined,
          });
        } else {
          await bot.api.sendMessage(group.chat_id, content.caption.slice(0, 4000));
        }
        await markGroupPromotionPosted(group.chat_id);
        results.push({ chatId: group.chat_id, sent: true });
      } catch (error) {
        console.error(`Promotion post failed for group ${group.chat_id}:`, error);
        results.push({ chatId: group.chat_id, sent: false });
      }
    }
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({
      ok: true,
      processed: results.length,
      sent: results.filter((r) => r.sent).length,
      failed: results.filter((r) => !r.sent).length,
    }));
  } catch (error) {
    console.error("Scheduled promotion job failed:", error);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ ok: false, error: "Promotion job failed" }));
  }
}
