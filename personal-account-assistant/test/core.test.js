import test from "node:test";
import assert from "node:assert/strict";

function shouldIgnore({ out = false, isPrivate = true, paused = false, enabled = false }) {
  return out || !isPrivate || paused || !enabled;
}
test("owner outgoing messages are always ignored", () => {
  assert.equal(shouldIgnore({ out: true, enabled: true }), true);
});
test("groups and channels are ignored", () => {
  assert.equal(shouldIgnore({ isPrivate: false, enabled: true }), true);
});
test("global pause blocks all processing", () => {
  assert.equal(shouldIgnore({ paused: true, enabled: true }), true);
});
test("non-allowlisted chats are ignored", () => {
  assert.equal(shouldIgnore({ enabled: false }), true);
});
test("only enabled private incoming chats can be considered", () => {
  assert.equal(shouldIgnore({ enabled: true, isPrivate: true, out: false, paused: false }), false);
});
