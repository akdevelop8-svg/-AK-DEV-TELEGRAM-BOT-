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
