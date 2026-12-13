import type { IncomingMessage, ServerResponse } from "node:http";
import { createPublicKey, verify as verifySignature } from "node:crypto";
import { assertBotCanPostToChannel, bot, generateChannelPost, sendGeneratedChannelPost } from "../src/bot.js";
import { config } from "../src/config.js";
import { listDueBotChannels, markBotChannelPublished, setBotChannelEnabled } from "../src/db.js";

type RequestWithHeaders = IncomingMessage & { headers: IncomingMessage["headers"] };

const GITHUB_OIDC_ISSUER = "https://token.actions.githubusercontent.com";
const GITHUB_OIDC_AUDIENCE = "ak-dev-channel-publisher";
const GITHUB_REPOSITORY = "akdevelop8-svg/-AK-DEV-TELEGRAM-BOT-";
const GITHUB_WORKFLOW_REF = "akdevelop8-svg/-AK-DEV-TELEGRAM-BOT-/.github/workflows/channel-posts.yml@refs/heads/main";

let githubJwksCache: { keys: Array<Record<string, any>>; expiresAt: number } | null = null;

async function getGitHubSigningKeys(): Promise<Array<Record<string, any>>> {
  if (githubJwksCache && githubJwksCache.expiresAt > Date.now()) return githubJwksCache.keys;
  const response = await fetch("https://token.actions.githubusercontent.com/.well-known/jwks");
  if (!response.ok) throw new Error("Could not load GitHub Actions signing keys.");
  const body = await response.json() as { keys?: Array<Record<string, any>> };
  if (!Array.isArray(body.keys) || body.keys.length === 0) throw new Error("GitHub Actions signing keys are unavailable.");
  githubJwksCache = { keys: body.keys, expiresAt: Date.now() + 5 * 60 * 1000 };
  return body.keys;
}

async function verifyGitHubActionsToken(token: string): Promise<boolean> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return false;
    const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")) as { alg?: string; kid?: string };
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as {
      iss?: string;
      aud?: string | string[];
      exp?: number;
      nbf?: number;
      repository?: string;
      ref?: string;
      workflow_ref?: string;
      event_name?: string;
    };

    const now = Math.floor(Date.now() / 1000);
    const audienceMatches = Array.isArray(claims.aud)
      ? claims.aud.includes(GITHUB_OIDC_AUDIENCE)
      : claims.aud === GITHUB_OIDC_AUDIENCE;
    if (
      header.alg !== "RS256" ||
      !header.kid ||
      claims.iss !== GITHUB_OIDC_ISSUER ||
      !audienceMatches ||
      typeof claims.exp !== "number" ||
      claims.exp <= now ||
      (typeof claims.nbf === "number" && claims.nbf > now + 30) ||
      claims.repository !== GITHUB_REPOSITORY ||
      claims.ref !== "refs/heads/main" ||
      claims.workflow_ref !== GITHUB_WORKFLOW_REF ||
      (claims.event_name !== "schedule" && claims.event_name !== "workflow_dispatch")
    ) return false;

    let keys = await getGitHubSigningKeys();
    let jwk = keys.find((key) => key.kid === header.kid);
    if (!jwk) {
      githubJwksCache = null;
      keys = await getGitHubSigningKeys();
      jwk = keys.find((key) => key.kid === header.kid);
    }
    if (!jwk) return false;

    const publicKey = createPublicKey({ key: jwk as any, format: "jwk" });
    return verifySignature(
      "RSA-SHA256",
      Buffer.from(parts[0] + "." + parts[1]),
      publicKey,
      Buffer.from(parts[2], "base64url"),
    );
  } catch {
    return false;
  }
}

async function isAuthorizedCronRequest(req: RequestWithHeaders): Promise<boolean> {
  const authorization = req.headers.authorization;
  const token = typeof authorization === "string" && authorization.startsWith("Bearer ")
    ? authorization.slice(7).trim()
    : "";
  if (!token) return false;

  const configuredSecret = process.env.CRON_SECRET?.trim();
  if (configuredSecret && token === configuredSecret) return true;
  return verifyGitHubActionsToken(token);
}


export default async function handler(req: RequestWithHeaders, res: ServerResponse): Promise<void> {
  if (req.method !== "GET" && req.method !== "POST") {
    res.statusCode = 405;
    res.setHeader("Allow", "GET, POST");
    res.end(JSON.stringify({ ok: false, error: "Method not allowed" }));
    return;
  }

  if (!(await isAuthorizedCronRequest(req))) {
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
