import type { IncomingMessage, ServerResponse } from "node:http";
import { assertBotCanPostToChannel, bot, generateChannelPost, sendGeneratedChannelPost } from "../src/bot.js";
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

    let posted = 0;
    let paused = 0;
    let failed = 0;
    const results: Array<{ channel: string; status: string }> = [];
    const publishable: typeof dueChannels = [];

    // Check access before spending time or image-generation quota.
    for (const channel of dueChannels) {
      try {
        await assertBotCanPostToChannel(channel.chat_id, channel.username);
        publishable.push(channel);
      } catch (error) {
        const detail = (() => {
          if (error instanceof Error && error.message && error.message !== "[object Object]") return error.message;
          try { return JSON.stringify(error, Object.getOwnPropertyNames(Object(error))); }
          catch { return "Unknown publishing error"; }
        })();
        if (detail.startsWith("CHANNEL_ACCESS_MISSING") || detail.startsWith("CHANNEL_POST_PERMISSION_MISSING")) {
          await setBotChannelEnabled(channel.chat_id, false);
          paused += 1;
          results.push({ channel: channel.chat_title, status: "paused_missing_post_permission" });
        } else {
          failed += 1;
          results.push({ channel: channel.chat_title, status: "preflight_failed" });
        }
        for (const adminId of config.adminIds) {
          try {
            await bot.api.sendMessage(adminId, `⚠️ AK DEVELOP could not publish to "${channel.chat_title}". ${detail.slice(0, 500)}`);
          } catch (notifyError) {
            console.error("Could not notify admin about channel preflight failure:", notifyError instanceof Error ? notifyError.message : "notification failed");
          }
        }
      }
    }

    if (publishable.length) {
      const referenceChannel = publishable[0];
      const post = await generateChannelPost(referenceChannel.posts_count, referenceChannel.last_topic);
      for (const channel of publishable) {
        try {
          await sendGeneratedChannelPost(channel.chat_id, post);
          posted += 1;
          try {
            await markBotChannelPublished(channel.chat_id, post.topic);
            results.push({ channel: channel.chat_title, status: "posted" });
          } catch (trackingError) {
            const trackingDetail = trackingError instanceof Error ? trackingError.message : (() => {
              try { return JSON.stringify(trackingError, Object.getOwnPropertyNames(Object(trackingError))); }
              catch { return "Unknown tracking error"; }
            })();
            console.error(`Channel post sent but tracking update failed for ${channel.chat_id}:`, trackingDetail.slice(0, 500));
            results.push({ channel: channel.chat_title, status: "posted_tracking_update_failed" });
            for (const adminId of config.adminIds) {
              try { await bot.api.sendMessage(adminId, `✅ Post sent to "${channel.chat_title}", but the publish counter could not be updated. Please check the channel manager.`); }
              catch { console.error("Could not notify admin about post tracking issue."); }
            }
          }
        } catch (error) {
          failed += 1;
          const detail = (() => {
          if (error instanceof Error && error.message && error.message !== "[object Object]") return error.message;
          try { return JSON.stringify(error, Object.getOwnPropertyNames(Object(error))); }
          catch { return "Unknown publishing error"; }
        })();
          results.push({ channel: channel.chat_title, status: "failed" });
          console.error(`Scheduled channel post failed for ${channel.chat_id}:`, detail.slice(0, 500));
          for (const adminId of config.adminIds) {
            try {
              await bot.api.sendMessage(adminId, `⚠️ Scheduled post failed for "${channel.chat_title}". ${detail.slice(0, 500)}`);
            } catch {
              console.error("Could not notify admin about scheduled channel post failure.");
            }
          }
        }
      }
    }

    res.statusCode = failed ? 500 : 200;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ ok: failed === 0, processed: dueChannels.length, posted, paused, failed, results }));

  } catch (error) {
    const detail = (() => {
          if (error instanceof Error && error.message && error.message !== "[object Object]") return error.message;
          try { return JSON.stringify(error, Object.getOwnPropertyNames(Object(error))); }
          catch { return "Unknown publishing error"; }
        })();
    console.error("Scheduled channel publishing failed:", detail.slice(0, 500));
    for (const adminId of config.adminIds) {
      try {
        await bot.api.sendMessage(adminId, "⚠️ Scheduled channel publishing stopped: " + detail.slice(0, 500));
      } catch {
        console.error("Could not notify admin about scheduled publishing failure.");
      }
    }
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ ok: false, error: "Channel publishing failed" }));
  }
}
