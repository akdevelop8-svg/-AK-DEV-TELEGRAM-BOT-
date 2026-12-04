import test from "node:test";
import assert from "node:assert/strict";
import { createInitialState, normalizeState, shouldProcessIncoming, pruneProcessed } from "../core.js";

test("new state starts paused with empty allowlist and drafts", () => {
  assert.deepEqual(createInitialState(), { paused: true, chats: {}, drafts: {}, processed: {} });
});

test("state loading preserves existing data and repairs missing collections", () => {
  const state = normalizeState({ paused: false, chats: { "123": { enabled: true } } });
  assert.equal(state.paused, false);
  assert.equal(state.chats["123"].enabled, true);
  assert.deepEqual(state.drafts, {});
  assert.deepEqual(state.processed, {});
});

test("malformed persisted state is normalized safely", () => {
  assert.deepEqual(normalizeState(null), createInitialState());
  assert.deepEqual(normalizeState({ chats: [] }).chats, {});
});

test("outgoing messages, groups, paused state and unapproved chats are ignored", () => {
  const base = { message: { message: "hello", out: false }, isPrivate: true, paused: false, enabled: true };
  assert.equal(shouldProcessIncoming({ ...base, message: { ...base.message, out: true } }), false);
  assert.equal(shouldProcessIncoming({ ...base, isPrivate: false }), false);
  assert.equal(shouldProcessIncoming({ ...base, paused: true }), false);
  assert.equal(shouldProcessIncoming({ ...base, enabled: false }), false);
});

test("empty messages and slash commands are ignored", () => {
  const base = { message: { message: "hello", out: false }, isPrivate: true, paused: false, enabled: true };
  assert.equal(shouldProcessIncoming({ ...base, incomingText: "   " }), false);
  assert.equal(shouldProcessIncoming({ ...base, incomingText: "/start" }), false);
});

test("only enabled private incoming text is eligible", () => {
  assert.equal(shouldProcessIncoming({ message: { message: "hello", out: false }, isPrivate: true, paused: false, enabled: true }), true);
});

test("processed-message history is bounded and retains newest entries", () => {
  const processed = Object.fromEntries(Array.from({ length: 1500 }, (_, i) => ["m" + i, i]));
  const result = pruneProcessed(processed, 1000);
  assert.equal(Object.keys(result).length, 1000);
  assert.equal(result.m1499, 1499);
  assert.equal(result.m500, 500);
});
