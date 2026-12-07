import Fastify from "fastify";
import { TelegramClient, Api } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import { NewMessage } from "telegram/events/index.js";
import { GoogleGenAI } from "@google/genai";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { createInitialState, normalizeState, shouldProcessIncoming, pruneProcessed, GEMINI_DAILY_SAFETY_LIMIT, normalizeGeminiUsage, reserveGeminiRequest, setGeminiCooldown } from "./core.js";

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || "/data";
const STATE_FILE = path.join(DATA_DIR, "state.json");
const SESSION_FILE = path.join(DATA_DIR, "telegram-session.enc");
const LOGIN_CHALLENGE_FILE = path.join(DATA_DIR, "telegram-login-challenge.enc");
const GEMINI_USAGE_FILE = path.join(DATA_DIR, "gemini-usage.json");
const API_ID = Number(process.env.TELEGRAM_API_ID || 0);
const API_HASH = process.env.TELEGRAM_API_HASH || "";
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || "";
const ENCRYPTION_KEY = process.env.SESSION_ENCRYPTION_KEY || "";
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const GEMINI_MODEL = "gemini-3.8-flash";
const genAI = GEMINI_API_KEY ? new GoogleGenAI({ apiKey: GEMINI_API_KEY }) : null;
const diagnostics = {
  lastIncomingAt: null,
  lastGeminiSuccessAt: null,
  lastDraftAt: null,
  lastSentAt: null,
  lastProcessingError: null,
  lastProcessingErrorAt: null
};

const app = Fastify({ logger: { redact: ["req.headers.x-admin-token", "req.body.password", "req.body.code"] } });
let state = createInitialState();
let geminiUsage = normalizeGeminiUsage();
const processingMessages = new Set();
const chatQueues = new Map();
let telegram = null;
let pendingLogin = null;
let sendCodeCooldownUntil = 0;

function requireEnv() {
  const missing = [];
  if (!API_ID || !API_HASH) missing.push("TELEGRAM_API_ID / TELEGRAM_API_HASH");
  if (!ADMIN_TOKEN || ADMIN_TOKEN.length < 32) missing.push("ADMIN_TOKEN (at least 32 characters)");
  if (!/^[a-f0-9]{64}$/i.test(ENCRYPTION_KEY)) missing.push("SESSION_ENCRYPTION_KEY (64 hex characters)");
  if (!GEMINI_API_KEY) missing.push("GEMINI_API_KEY");
  return missing;
}
function auth(req, reply) {
  const supplied = String(req.headers["x-admin-token"] || "");
  const a = Buffer.from(supplied);
  const b = Buffer.from(ADMIN_TOKEN);
  if (!ADMIN_TOKEN || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    reply.code(401).send({ error: "Unauthorized" });
    return false;
  }
  return true;
}
async function saveState() {
  await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  const tmp = STATE_FILE + ".tmp";
  await fs.writeFile(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  await fs.rename(tmp, STATE_FILE);
}
async function loadState() {
  await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  try { state = normalizeState(JSON.parse(await fs.readFile(STATE_FILE, "utf8"))); }
  catch (e) { if (e.code !== "ENOENT") throw e; state = createInitialState(); await saveState(); }
}
function encryptSession(session) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", Buffer.from(ENCRYPTION_KEY, "hex"), iv);
  const ciphertext = Buffer.concat([cipher.update(session, "utf8"), cipher.final()]);
  return JSON.stringify({ v: 1, iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: ciphertext.toString("base64") });
}
function decryptSession(payload) {
  const saved = JSON.parse(payload);
  const decipher = crypto.createDecipheriv("aes-256-gcm", Buffer.from(ENCRYPTION_KEY, "hex"), Buffer.from(saved.iv, "base64"));
  decipher.setAuthTag(Buffer.from(saved.tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(saved.data, "base64")), decipher.final()]).toString("utf8");
}
async function saveSession(client) {
  const encrypted = encryptSession(client.session.save());
  await fs.writeFile(SESSION_FILE, encrypted, { mode: 0o600 });
}
async function saveLoginChallenge(challenge) {
  await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  const encrypted = encryptSession(JSON.stringify(challenge));
  const tmp = LOGIN_CHALLENGE_FILE + ".tmp";
  await fs.writeFile(tmp, encrypted, { mode: 0o600 });
  await fs.rename(tmp, LOGIN_CHALLENGE_FILE);
}
async function restoreLoginChallenge() {
  if (pendingLogin && pendingLogin.expiresAt > Date.now()) return pendingLogin;
  try {
    const saved = JSON.parse(decryptSession(await fs.readFile(LOGIN_CHALLENGE_FILE, "utf8")));
    if (!saved.expiresAt || saved.expiresAt < Date.now()) {
      await fs.unlink(LOGIN_CHALLENGE_FILE).catch(() => {});
      pendingLogin = null;
      return null;
    }
    const client = new TelegramClient(new StringSession(saved.session), API_ID, API_HASH, {
      connectionRetries: 5, requestRetries: 2, autoReconnect: true
    });
    await client.connect();
    pendingLogin = { ...saved, client };
    return pendingLogin;
  } catch (error) {
    if (error.code !== "ENOENT") app.log.error({ error: safeError(error) }, "Could not restore pending Telegram login challenge");
    return null;
  }
}
async function clearLoginChallenge() {
  pendingLogin = null;
  await fs.unlink(LOGIN_CHALLENGE_FILE).catch(() => {});
}
async function startTelegram(sessionString) {
  const client = new TelegramClient(new StringSession(sessionString), API_ID, API_HASH, {
    connectionRetries: 5,
    requestRetries: 3,
    autoReconnect: true
  });
  await client.connect();
  if (!(await client.checkAuthorization())) throw new Error("Telegram session is not authorized");
  telegram = client;
  client.addEventHandler(onIncomingMessage, new NewMessage({ incoming: true }));
  return client;
}
async function saveGeminiUsage() {
  await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  const tmp = GEMINI_USAGE_FILE + ".tmp";
  await fs.writeFile(tmp, JSON.stringify(geminiUsage, null, 2), { mode: 0o600 });
  await fs.rename(tmp, GEMINI_USAGE_FILE);
}
async function loadGeminiUsage() {
  try {
    geminiUsage = normalizeGeminiUsage(JSON.parse(await fs.readFile(GEMINI_USAGE_FILE, "utf8")));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    geminiUsage = normalizeGeminiUsage();
    await saveGeminiUsage();
  }
}
async function generateGeminiText(prompt) {
  if (!genAI) throw new Error("GEMINI_API_KEY is not configured");
  const reservation = reserveGeminiRequest(geminiUsage);
  geminiUsage = reservation.usage;
  await saveGeminiUsage();
  if (!reservation.allowed) {
    if (reservation.reason === "cooldown") {
      const seconds = Math.max(1, Math.ceil((reservation.retryAt - Date.now()) / 1000));
      throw new Error(`Gemini is cooling down after a rate limit. Try again in ${seconds} seconds.`);
    }
    throw new Error(`Gemini daily safety limit reached (${GEMINI_DAILY_SAFETY_LIMIT} requests). Usage resets at the next UTC day; no API request was sent.`);
  }
  try {
    const result = await genAI.interactions.create({
      model: GEMINI_MODEL,
      input: prompt,
      store: false
    });
    const text = String(result.output_text || "").trim();
    if (!text) throw new Error("Gemini returned an empty response");
    geminiUsage.lastError = null;
    await saveGeminiUsage();
    return text.slice(0, 3500);
  } catch (error) {
    const message = safeError(error);
    if (/\\b429\\b|rate.?limit|quota/i.test(message)) {
      geminiUsage = setGeminiCooldown(geminiUsage, message);
      await saveGeminiUsage();
    }
    throw error;
  }
}
async function askGemini(chatId, incomingText) {
  const chat = state.chats[chatId];
  if (!chat) throw new Error("This contact is no longer allowlisted");
  const history = (chat.history || []).slice(-16).map(x => (x.role === "user" ? "Contact: " : "Assistant: ") + x.text);
  const corrections = (chat.corrections || []).slice(-8).join("\n");
  const prompt = [
    "You draft replies for AK's personal Telegram account. Do not claim to be AK or invent memories, actions, promises, or personal facts.",
    "Write naturally in the same language as the incoming message. Match casual friend tone or professional tone based only on this chat's context.",
    "Be concise and helpful. If uncertain about a personal fact or commitment, ask a question or say AK will respond personally.",
    "This is an assistant replying on AK's behalf. Never conceal that fact.",
    corrections ? "Owner's corrections/preferences for THIS chat only:\n" + corrections : "",
    "Recent context from this one allowlisted chat only:",
    ...history,
    "New incoming message: " + incomingText,
    "Draft only the reply text. Do not include labels."
  ].filter(Boolean).join("\n\n");
  return generateGeminiText(prompt);
}
function safeError(error) {
  const message = String(error?.message || error || "Unknown error");
  return message.replace(/AIza[0-9A-Za-z_-]{20,}/g, "[redacted]").replace(/Bearer\s+\S+/gi, "Bearer [redacted]").slice(0, 500);
}
async function processIncomingMessage(event) {
  const msg = event.message;
  const chatId = event.chatId == null ? "" : String(event.chatId);
  const chat = state.chats[chatId];
  const incomingText = String(msg?.message || msg?.text || "").trim();
  const key = chatId + ":" + String(msg?.id);
  diagnostics.lastIncomingAt = Date.now();
  const eligible = shouldProcessIncoming({
    message: msg,
    isPrivate: event.isPrivate,
    paused: state.paused,
    enabled: chat?.enabled,
    incomingText
  });
  if (!eligible) {
    const reason = msg?.out ? "outgoing" :
      !event.isPrivate ? "not-private" :
      state.paused ? "paused" :
      !chat?.enabled ? "contact-not-allowlisted" :
      !incomingText ? "empty-message" :
      incomingText.startsWith("/") ? "command" : "filtered";
    app.log.info({ chatId: chatId || "unknown", reason }, "Telegram message skipped");
    return;
  }
  if (state.processed[key] || processingMessages.has(key)) {
    app.log.debug({ chatId }, "Duplicate Telegram message ignored");
    return;
  }
  processingMessages.add(key);
  try {
    const draftText = await askGemini(chatId, incomingText);
    diagnostics.lastGeminiSuccessAt = Date.now();
    diagnostics.lastProcessingError = null;
    diagnostics.lastProcessingErrorAt = null;
    const disclosure = chat.firstDisclosureSent ? "" : "Notice: an assistant is replying on AK's behalf.\n\n";
    const finalText = (disclosure + draftText).slice(0, 3900);
    const now = Date.now();
    chat.history = [...(chat.history || []), { role: "user", text: incomingText, at: now }].slice(-30);
    if (chat.autoSend === true) {
      await telegram.sendMessage(event.chatId, { message: finalText, replyTo: msg.id });
      chat.firstDisclosureSent = true;
      chat.history = [...chat.history, { role: "assistant", text: draftText, at: Date.now() }].slice(-30);
      diagnostics.lastSentAt = Date.now();
    } else {
      const id = crypto.randomUUID();
      state.drafts[id] = { id, chatId, username: chat.username || null, messageId: msg.id, incomingText, text: finalText, createdAt: now, status: "pending" };
      diagnostics.lastDraftAt = Date.now();
    }
    state.processed[key] = now;
    state.processed = pruneProcessed(state.processed);
    await saveState();
    app.log.info({ chatId, mode: chat.autoSend === true ? "auto-send" : "approval", draftCreated: chat.autoSend !== true }, "Telegram message processed");
  } catch (error) {
    diagnostics.lastProcessingError = safeError(error);
    diagnostics.lastProcessingErrorAt = Date.now();
    app.log.error({ chatId, error: diagnostics.lastProcessingError }, "Telegram message processing failed");
    throw error;
  } finally {
    processingMessages.delete(key);
  }
}
async function onIncomingMessage(event) {
  const chatId = String(event.chatId);
  const previous = chatQueues.get(chatId) || Promise.resolve();
  const next = previous.then(() => processIncomingMessage(event)).catch(error => app.log.error({ err: error }, "Incoming message processing failed"));
  chatQueues.set(chatId, next);
  try { await next; } finally { if (chatQueues.get(chatId) === next) chatQueues.delete(chatId); }
}
async function bootSavedSession() {
  try {
    const encrypted = await fs.readFile(SESSION_FILE, "utf8");
    await startTelegram(decryptSession(encrypted));
    app.log.info("Telegram personal account connected");
  } catch (e) {
    if (e.code !== "ENOENT") app.log.error({ err: e }, "Telegram session could not be restored");
  }
}

app.get("/", async (req, reply) => reply.type("text/html; charset=utf-8").send(await fs.readFile(path.join(process.cwd(), "admin.html"), "utf8")));
app.get("/health", async () => ({ ok: true, telegramConnected: Boolean(telegram), paused: state.paused }));
app.get("/chats", async (req, reply) => {
  if (!auth(req, reply)) return;
  const pending = Object.values(state.drafts).filter(x => x.status === "pending");
  return Object.entries(state.chats).map(([chatId, chat]) => ({ chatId, username: chat.username || null, enabled: Boolean(chat.enabled), autoSend: chat.autoSend === true, pendingDrafts: pending.filter(x => x.chatId === chatId).length }));
});
app.get("/status", async (req, reply) => {
  if (!auth(req, reply)) return;
  return {
    telegramConnected: Boolean(telegram),
    paused: state.paused,
    allowlistedChats: Object.keys(state.chats).filter(id => state.chats[id].enabled),
    pendingDrafts: Object.values(state.drafts).filter(x => x.status === "pending").length,
    missingEnvironment: requireEnv(),
    geminiModel: GEMINI_MODEL,
    geminiUsage: { requestsToday: geminiUsage.day === new Date().toISOString().slice(0, 10) ? geminiUsage.requests : 0, dailySafetyLimit: GEMINI_DAILY_SAFETY_LIMIT, dayUtc: geminiUsage.day, cooldownUntil: geminiUsage.cooldownUntil || null, lastError: geminiUsage.lastError },
    lastIncomingAt: diagnostics.lastIncomingAt,
    lastGeminiSuccessAt: diagnostics.lastGeminiSuccessAt,
    lastDraftAt: diagnostics.lastDraftAt,
    lastSentAt: diagnostics.lastSentAt,
    lastProcessingError: diagnostics.lastProcessingError,
    lastProcessingErrorAt: diagnostics.lastProcessingErrorAt
  };
});
app.post("/test-ai", async (req, reply) => {
  if (!auth(req, reply)) return;
  try {
    const answer = await generateGeminiText("Reply with exactly this word: OK");
    return { ok: true, model: GEMINI_MODEL, reply: answer };
  } catch (error) {
    const message = safeError(error);
    diagnostics.lastProcessingError = message;
    diagnostics.lastProcessingErrorAt = Date.now();
    app.log.error({ error: message }, "Gemini connection test failed");
    return reply.code(502).send({ ok: false, model: GEMINI_MODEL, error: message });
  }
});
app.post("/setup/send-code", async (req, reply) => {
  if (!auth(req, reply)) return;
  if (requireEnv().length) return reply.code(400).send({ error: "Configure required Railway variables first", missing: requireEnv() });
  const phone = String(req.body?.phone || "").trim();
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) return reply.code(400).send({ error: "Use phone in international format, e.g. +251..." });

  // Never destroy a valid challenge just because the user pressed Send again.
  const existingLogin = await restoreLoginChallenge();
  if (existingLogin && existingLogin.expiresAt > Date.now()) {
    const remainingSeconds = Math.max(0, Math.ceil((existingLogin.expiresAt - Date.now()) / 1000));
    return reply.code(409).send({
      error: "A Telegram login attempt is already active. Use the code from that request; do not request another one.",
      active: true,
      step: existingLogin.step,
      remainingSeconds
    });
  }

  const cooldownRemaining = Math.ceil((sendCodeCooldownUntil - Date.now()) / 1000);
  if (cooldownRemaining > 0) return reply.code(429).send({ error: `Telegram temporarily limited login-code requests. Wait ${cooldownRemaining} seconds before trying again.`, retryAfterSeconds: cooldownRemaining });

  if (pendingLogin) { try { await pendingLogin.client.disconnect(); } catch {} }
  await clearLoginChallenge();
  const client = new TelegramClient(new StringSession(""), API_ID, API_HASH, { connectionRetries: 5, requestRetries: 2 });
  try {
    await client.connect();
    const sent = await client.sendCode({ apiId: API_ID, apiHash: API_HASH }, phone);
    pendingLogin = { client, phone, phoneCodeHash: sent.phoneCodeHash, session: client.session.save(), step: "code", expiresAt: Date.now() + 10 * 60 * 1000 };
    await saveLoginChallenge({ phone, phoneCodeHash: sent.phoneCodeHash, session: pendingLogin.session, step: "code", expiresAt: pendingLogin.expiresAt });
    const sentCodeType = sent?.type?.className || sent?.type?.constructor?.name || "unknown";
    const nextCodeType = sent?.nextType?.className || sent?.nextType?.constructor?.name || null;
    app.log.info({ sentCodeType, nextCodeType, timeout: sent?.timeout ?? null }, "Telegram accepted login-code request; delivery route recorded");
    return {
      requestAccepted: true,
      deliveryType: sentCodeType,
      nextDeliveryType: nextCodeType,
      timeoutSeconds: Number.isFinite(Number(sent?.timeout)) ? Number(sent.timeout) : null,
      message: "Telegram accepted the request. This does not confirm that a code was delivered; see the delivery type below."
    };
  } catch (error) {
    try { await client.disconnect(); } catch {}
    const message = safeError(error);
    const waitMatch = message.match(/(\d+)\s*seconds?/i) || message.match(/FLOOD_WAIT_(\d+)/i);
    if (waitMatch) {
      const retryAfterSeconds = Math.max(1, Number(waitMatch[1]));
      sendCodeCooldownUntil = Date.now() + retryAfterSeconds * 1000;
      app.log.warn({ retryAfterSeconds }, "Telegram rate-limited login code request");
      return reply.code(429).send({ error: `Telegram requires a ${retryAfterSeconds}-second wait before another login-code request.`, retryAfterSeconds });
    }
    app.log.error({ error: message }, "Telegram login code request failed");
    return reply.code(502).send({ error: "Telegram did not confirm the login-code request. No code-sent confirmation was recorded. Check Railway logs before retrying." });
  }
});
app.get("/setup/challenge-status", async (req, reply) => {
  if (!auth(req, reply)) return;
  const login = await restoreLoginChallenge();
  return {
    active: Boolean(login && login.expiresAt > Date.now()),
    step: login?.step || null,
    expiresAt: login?.expiresAt || null,
    remainingSeconds: login ? Math.max(0, Math.ceil((login.expiresAt - Date.now()) / 1000)) : 0
  };
});
function telegramAuthFailure(error, step) {
  const rawCode = String(error?.errorMessage || error?.code || "").toUpperCase();
  const errorName = error?.constructor?.name || "Error";
  if (rawCode.includes("PASSWORD_HASH_INVALID") || errorName === "PasswordHashInvalidError") {
    return {
      error: "Telegram rejected the 2-Step Verification password. Enter the Telegram cloud password (not an email recovery/verification code) and try again.",
      telegramErrorCode: "PASSWORD_HASH_INVALID",
      step: "2fa"
    };
  }
  if (rawCode.includes("SRP_ID_INVALID") || rawCode.includes("SRP_PASSWORD_CHANGED")) {
    return {
      error: "Telegram's 2-Step Verification challenge is no longer valid. The current login attempt cannot be completed; check the pending login status before starting another attempt.",
      telegramErrorCode: rawCode,
      step: "2fa"
    };
  }
  if (rawCode.includes("PHONE_CODE_INVALID")) {
    return {
      error: "Telegram rejected the login code. Check that it belongs to the latest active login request.",
      telegramErrorCode: "PHONE_CODE_INVALID",
      step: "code"
    };
  }
  if (rawCode.includes("PHONE_CODE_EXPIRED")) {
    return {
      error: "The Telegram login code has expired. Check the pending login state before requesting another code.",
      telegramErrorCode: "PHONE_CODE_EXPIRED",
      step: "code"
    };
  }
  if (rawCode.includes("PHONE_CODE_HASH_EMPTY") || rawCode.includes("PHONE_CODE_EMPTY")) {
    return {
      error: "The active Telegram login challenge is missing its code details. Check pending login state; do not request another code repeatedly.",
      telegramErrorCode: rawCode,
      step
    };
  }
  return {
    error: "Telegram verification failed. The exact Telegram error is shown below so we can diagnose it without exposing your login credentials.",
    telegramErrorCode: rawCode || errorName,
    step
  };
}

app.post("/setup/verify-code", async (req, reply) => {
  if (!auth(req, reply)) return;
  const login = await restoreLoginChallenge();
  if (!login) return reply.code(400).send({ error: "No active Telegram login attempt was found. Check pending login before requesting another code." });
  if (login.expiresAt < Date.now()) {
    await clearLoginChallenge();
    return reply.code(400).send({ error: "The saved Telegram login attempt expired. Do not repeatedly request codes; check Telegram's retry limit first." });
  }

  const code = String(req.body?.code || "").replace(/\s/g, "");
  if (login.step !== "2fa" && !/^\d{4,8}$/.test(code)) {
    return reply.code(400).send({ error: "Enter the numeric Telegram login code first.", step: "code" });
  }

  try {
    if (login.step !== "2fa") {
      try {
        // The code was already requested with sendCode(), so validate it
        // against the saved phoneCodeHash using GramJS' raw auth.signIn call.
        const authorization = await login.client.invoke(new Api.auth.SignIn({
          phoneNumber: login.phone,
          phoneCode: code,
          phoneCodeHash: login.phoneCodeHash
        }));
        if (authorization instanceof Api.auth.AuthorizationSignUpRequired) {
          throw new Error("This phone number requires Telegram account registration; this assistant only connects existing accounts.");
        }
        if (!authorization?.user) {
          throw new Error("Telegram returned an unexpected authorization response.");
        }
      } catch (error) {
        const needsPassword =
          String(error?.errorMessage || "").includes("SESSION_PASSWORD_NEEDED") ||
          error?.constructor?.name === "SessionPasswordNeededError";
        if (!needsPassword) throw error;

        login.step = "2fa";
        login.session = login.client.session.save();
        await saveLoginChallenge({
          phone: login.phone,
          phoneCodeHash: login.phoneCodeHash,
          session: login.session,
          step: "2fa",
          expiresAt: login.expiresAt
        });
      }
    }

    // A 2FA retry must not require the one-time login code again.
    if (login.step === "2fa") {
      const password = String(req.body?.twoFactorPassword || "");
      if (!password) {
        return reply.code(202).send({
          twoFactorRequired: true,
          step: "2fa",
          message: "Telegram accepted the login code and requires your Telegram 2-Step Verification password. Enter that password and press Verify again; the login code is no longer needed."
        });
      }
      await login.client.signInWithPassword(
        { apiId: API_ID, apiHash: API_HASH },
        {
          password: async () => password,
          // GramJS retries after errors unless onError explicitly stops.
          // Re-throw so the real Telegram error reaches this handler.
          onError: async (error) => { throw error; }
        }
      );
    }

    const session = login.client.session.save();
    const tmp = SESSION_FILE + ".tmp";
    await fs.writeFile(tmp, encryptSession(session), { mode: 0o600 });
    await fs.rename(tmp, SESSION_FILE);
    telegram = login.client;
    telegram.addEventHandler(onIncomingMessage, new NewMessage({ incoming: true }));
    await clearLoginChallenge();
    app.log.info("Telegram personal account connected and encrypted session saved");
    return {
      connected: true,
      message: "Telegram account connected. Encrypted session saved successfully. No chats are enabled yet."
    };
  } catch (error) {
    const message = safeError(error);
    const failure = telegramAuthFailure(error, login.step);
    app.log.warn({
      error: message,
      errorName: error?.constructor?.name || null,
      errorCode: failure.telegramErrorCode,
      step: login.step
    }, "Telegram login verification failed");
    return reply.code(400).send(failure);
  }
});
app.post("/chats/allow-username", async (req, reply) => {
  if (!auth(req, reply)) return;
  if (!telegram) return reply.code(503).send({ error: "Connect the Telegram account first" });
  const username = String(req.body?.username || "").trim().replace(/^@/, "");
  if (!/^[A-Za-z0-9_]{5,32}$/.test(username)) return reply.code(400).send({ error: "Enter a valid Telegram username" });
  try {
    const entity = await telegram.getEntity(username);
    if (entity.className !== "User" || entity.bot || entity.deleted) return reply.code(400).send({ error: "Only real private user accounts can be allowlisted" });
    const chatId = String(entity.id);
    state.chats[chatId] = { ...(state.chats[chatId] || {}), enabled: true, autoSend: req.body?.autoSend === true, username, history: state.chats[chatId]?.history || [], corrections: state.chats[chatId]?.corrections || [], firstDisclosureSent: state.chats[chatId]?.firstDisclosureSent || false };
    await saveState();
    return { chatId, username, enabled: true, autoSend: state.chats[chatId].autoSend, message: "Selected private contact added. Approval mode is default." };
  } catch {
    return reply.code(404).send({ error: "Could not resolve that Telegram username. Check it and try again." });
  }
});
app.post("/chats/:chatId/allow", async (req, reply) => {
  if (!auth(req, reply)) return;
  const chatId = String(req.params.chatId || "");
  if (!/^-?\d{5,25}$/.test(chatId)) return reply.code(400).send({ error: "Invalid numeric Telegram chat ID" });
  state.chats[chatId] = { ...(state.chats[chatId] || {}), enabled: true, autoSend: req.body?.autoSend === true, history: state.chats[chatId]?.history || [], corrections: state.chats[chatId]?.corrections || [], firstDisclosureSent: state.chats[chatId]?.firstDisclosureSent || false };
  await saveState();
  return { chatId, enabled: true, autoSend: state.chats[chatId].autoSend, message: "Allowlisted. Approval mode remains default unless autoSend=true is explicitly requested." };
});
app.post("/chats/:chatId/disable", async (req, reply) => {
  if (!auth(req, reply)) return;
  const chat = state.chats[String(req.params.chatId)];
  if (chat) chat.enabled = false;
  await saveState();
  return { disabled: true };
});
app.post("/chats/:chatId/correction", async (req, reply) => {
  if (!auth(req, reply)) return;
  const chat = state.chats[String(req.params.chatId)];
  if (!chat?.enabled) return reply.code(404).send({ error: "Chat is not allowlisted" });
  const correction = String(req.body?.correction || "").trim().slice(0, 1000);
  if (!correction) return reply.code(400).send({ error: "Correction is required" });
  chat.corrections = [...(chat.corrections || []), correction].slice(-20);
  await saveState();
  return { saved: true };
});
app.get("/drafts", async (req, reply) => {
  if (!auth(req, reply)) return;
  return Object.values(state.drafts).filter(x => x.status === "pending");
});
app.post("/drafts/:id/send", async (req, reply) => {
  if (!auth(req, reply)) return;
  if (!telegram) return reply.code(503).send({ error: "Telegram is not connected" });
  const draft = state.drafts[req.params.id];
  if (!draft || draft.status !== "pending") return reply.code(404).send({ error: "Pending draft not found" });
  const chat = state.chats[draft.chatId];
  if (!chat?.enabled) return reply.code(409).send({ error: "This chat is disabled. Re-enable it before sending the draft." });
  draft.status = "sending";
  await saveState();
  try {
    await telegram.sendMessage(draft.username || draft.chatId, { message: draft.text, replyTo: draft.messageId });
    draft.status = "sent";
    diagnostics.lastSentAt = Date.now();
    chat.firstDisclosureSent = true;
    chat.history = [...(chat.history || []), { role: "assistant", text: draft.text.replace(/^Notice: an assistant is replying on AK's behalf\n\n/, ""), at: Date.now() }].slice(-30);
    await saveState();
    return { sent: true };
  } catch (error) {
    draft.status = "pending";
    await saveState();
    throw error;
  }
});
app.post("/drafts/:id/discard", async (req, reply) => {
  if (!auth(req, reply)) return;
  if (state.drafts[req.params.id]) state.drafts[req.params.id].status = "discarded";
  await saveState();
  return { discarded: true };
});
app.post("/pause", async (req, reply) => { if (!auth(req, reply)) return; state.paused = true; await saveState(); return { paused: true }; });
app.post("/resume", async (req, reply) => { if (!auth(req, reply)) return; state.paused = false; await saveState(); return { paused: false }; });
app.delete("/chats/:chatId/memory", async (req, reply) => {
  if (!auth(req, reply)) return;
  const chat = state.chats[String(req.params.chatId)];
  if (chat) { chat.history = []; chat.corrections = []; }
  await saveState();
  return { deleted: true };
});

await loadState();
await loadGeminiUsage();
await app.listen({ host: "0.0.0.0", port: PORT });
await bootSavedSession();
app.log.info({ port: PORT }, "AK personal Telegram assistant API started");
process.on("SIGTERM", async () => { try { await telegram?.disconnect(); } catch {} await app.close(); process.exit(0); });
