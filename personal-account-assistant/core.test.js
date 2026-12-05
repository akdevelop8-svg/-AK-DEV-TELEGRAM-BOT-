import test from "node:test";
import assert from "node:assert/strict";
import {
  GEMINI_DAILY_SAFETY_LIMIT,
  normalizeGeminiUsage,
  reserveGeminiRequest,
  parseRetryDelayMs,
  setGeminiCooldown,
  utcDayKey
} from "./core.js";

test("daily safety budget allows 18 calls and blocks the next one", () => {
  let usage = normalizeGeminiUsage({ day: utcDayKey(), requests: 0 });
  for (let i = 0; i < GEMINI_DAILY_SAFETY_LIMIT; i++) {
    const result = reserveGeminiRequest(usage);
    assert.equal(result.allowed, true);
    usage = result.usage;
  }
  const blocked = reserveGeminiRequest(usage);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, "daily-limit");
});

test("daily budget resets on a new UTC day", () => {
  const now = Date.parse("2026-12-05T23:59:00Z");
  const usage = { day: utcDayKey(now), requests: 18, cooldownUntil: 0 };
  const result = reserveGeminiRequest(usage, now + 120_000);
  assert.equal(result.allowed, true);
  assert.equal(result.usage.requests, 1);
});

test("parses provider retry durations", () => {
  assert.equal(parseRetryDelayMs("Please retry in 53s"), 53_000);
  assert.equal(parseRetryDelayMs("Please retry in 23h32m3s"), 84_723_000);
  assert.equal(parseRetryDelayMs("no retry hint"), null);
});

test("rate limit cooldown blocks requests until retry time", () => {
  const now = 1_000_000;
  const cooled = setGeminiCooldown({ day: utcDayKey(now), requests: 2 }, "429 rate limit; retry in 53s", now);
  const blocked = reserveGeminiRequest(cooled, now + 10_000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, "cooldown");
  assert.equal(blocked.retryAt, now + 53_000);
});
