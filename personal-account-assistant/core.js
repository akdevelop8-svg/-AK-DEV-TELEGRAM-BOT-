export function createInitialState() {
  return { paused: true, chats: {}, drafts: {}, processed: {} };
}

export function normalizeState(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  return {
    paused: source.paused !== false,
    chats: source.chats && typeof source.chats === "object" && !Array.isArray(source.chats) ? source.chats : {},
    drafts: source.drafts && typeof source.drafts === "object" && !Array.isArray(source.drafts) ? source.drafts : {},
    processed: source.processed && typeof source.processed === "object" && !Array.isArray(source.processed) ? source.processed : {}
  };
}

export function shouldProcessIncoming({ message, isPrivate, paused, enabled, incomingText }) {
  if (!message || message.out || !isPrivate || paused || !enabled) return false;
  const text = String(incomingText ?? message.message ?? "").trim();
  return Boolean(text) && !text.startsWith("/");
}

export function pruneProcessed(processed, limit = 1000) {
  const entries = Object.entries(processed || {}).sort((a, b) => Number(a[1]) - Number(b[1]));
  return Object.fromEntries(entries.slice(-Math.max(1, limit)));
}


export const GEMINI_DAILY_SAFETY_LIMIT = 18;

export function utcDayKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

export function normalizeGeminiUsage(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  return {
    day: typeof source.day === "string" ? source.day : utcDayKey(),
    requests: Number.isInteger(source.requests) && source.requests >= 0 ? source.requests : 0,
    cooldownUntil: Number.isFinite(source.cooldownUntil) ? source.cooldownUntil : 0,
    lastError: typeof source.lastError === "string" ? source.lastError.slice(0, 500) : null
  };
}

export function reserveGeminiRequest(usage, now = Date.now(), dailyLimit = GEMINI_DAILY_SAFETY_LIMIT) {
  const current = normalizeGeminiUsage(usage);
  if (current.day !== utcDayKey(now)) {
    current.day = utcDayKey(now);
    current.requests = 0;
    current.cooldownUntil = 0;
    current.lastError = null;
  }
  if (current.cooldownUntil > now) {
    return { allowed: false, reason: "cooldown", retryAt: current.cooldownUntil, usage: current };
  }
  if (current.requests >= dailyLimit) {
    return { allowed: false, reason: "daily-limit", retryAt: null, usage: current };
  }
  current.requests += 1;
  return { allowed: true, usage: current };
}

export function parseRetryDelayMs(message) {
  const text = String(message || "");
  const match = text.match(/retry in\\s+((?:\\d+h)?\\s*(?:\\d+m)?\\s*(?:\\d+(?:\\.\\d+)?s)?)/i);
  if (!match) return null;
  const value = match[1].replace(/\\s/g, "");
  const hours = Number(value.match(/(\\d+(?:\\.\\d+)?)h/i)?.[1] || 0);
  const minutes = Number(value.match(/(\\d+(?:\\.\\d+)?)m/i)?.[1] || 0);
  const seconds = Number(value.match(/(\\d+(?:\\.\\d+)?)s/i)?.[1] || 0);
  const total = ((hours * 60 + minutes) * 60 + seconds) * 1000;
  return total > 0 ? total : null;
}

export function setGeminiCooldown(usage, message, now = Date.now()) {
  const current = normalizeGeminiUsage(usage);
  const delay = parseRetryDelayMs(message) ?? 60_000;
  current.cooldownUntil = Math.max(current.cooldownUntil, now + delay);
  current.lastError = String(message || "Gemini rate limit reached").slice(0, 500);
  return current;
}
