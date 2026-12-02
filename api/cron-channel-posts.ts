import type { IncomingMessage, ServerResponse } from "node:http";
import { bot, generateChannelPost, sendGeneratedChannelPost } from "../src/bot.js";
import { config } from "../src/config.js";
import { listDueBotChannels, markBotChannelPublished, setBotChannelEnabled } from "../src/db.js";

type RequestWithHeaders = IncomingMessage & { headers: IncomingMessage["headers"] };

export default async function handler(req: RequestWithHeaders, res: ServerResponse): Promise<void> {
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
    const dueChannels = await listDueBotChannels();
    if (!dueChannels.length) {
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ ok: true, processed: 0, posted: 0, paused: 0, failed: 0, reason: "No channel posts due" }));
      return;
    }

    const referenceChannel = dueChannels[0];
    const post = await generateChannelPost(referenceChannel.posts_count, referenceChannel.last_topic);
    const me = await bot.api.getMe();
    let posted = 0;
    let paused = 0;
    let failed = 0;
    const results: Array<{ channel: string; status: string }> = [];

    for (const channel of dueChannels) {
      try {
        const membership = await bot.api.getChatMember(channel.chat_id, me.id);
        if (membership.status !== "administrator" || !("can_post_messages" in membership) || !membership.can_post_messages) {
          await setBotChannelEnabled(channel.chat_id, false);
          paused += 1;
          results.push({ channel: channel.chat_title, status: "paused_missing_post_permission" });
          for (const adminId of config.adminIds) {
            try {
              await bot.api.sendMessage(adminId, `⚠️ AK DEVELOP bot paused channel publishing for "${channel.chat_title}" because its Post Messages permission is missing. Restore the permission and re-enable the channel in /admin → Channel publishing.`);
            } catch (notifyError) {
              console.error("Could not notify admin about channel permission:", notifyError);
            }
          }
          continue;
        }

        await sendGeneratedChannelPost(channel.chat_id, post);
        await markBotChannelPublished(channel.chat_id, post.topic);
        posted += 1;
        results.push({ channel: channel.chat_title, status: "posted" });
      } catch (error) {
        failed += 1;
        results.push({ channel: channel.chat_title, status: "failed" });
        console.error(`Scheduled channel post failed for ${channel.chat_id}:`, error);
      }
    }

    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ ok: true, processed: dueChannels.length, posted, paused, failed, topic: post.topic, results }));
  } catch (error) {
    console.error("Scheduled channel publishing failed:", error);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ ok: false, error: "Channel publishing failed" }));
  }
}
