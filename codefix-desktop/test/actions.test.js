"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { keysOf, createRunner, shotSize, describe } = require("../src/actions.js");

function fake() {
  const lines = [];
  const input = { send: async (l) => { lines.push(l); return l === "pos" ? "ok 1280 720" : l === "size" ? "ok 2560 1440" : "ok"; } };
  const capture = { shot: async () => ({ data: "U0hPVA==", type: "image/jpeg", w: 1366, h: 768 }), zoom: async () => ({ data: "Wk9PTQ==", type: "image/png" }) };
  return { lines, runner: createRunner({ input, capture, screen: { w: 1366, h: 768 } }) };
}

test("key names: combos with modifiers first, Windows key, F keys, unknown names refused", () => {
  assert.deepEqual(keysOf("ctrl+s"), [{ vk: 0x11, ext: false }, { vk: 0x53, ext: false }]);
  assert.deepEqual(keysOf("Return"), [{ vk: 0x0d, ext: false }]);
  assert.deepEqual(keysOf("super"), [{ vk: 0x5b, ext: true }]);
  assert.deepEqual(keysOf("alt+Tab"), [{ vk: 0x12, ext: false }, { vk: 0x09, ext: false }]);
  assert.equal(keysOf("F5")[0].vk, 0x74);
  assert.equal(keysOf("Page_Down")[0].ext, true);
  assert.equal(keysOf("hyper+q"), null);
});

test("screenshot size fits Claude's limits", () => {
  assert.deepEqual(shotSize(1920, 1080), { w: 1366, h: 768 });
  assert.deepEqual(shotSize(1280, 720), { w: 1280, h: 720 }, "never made bigger");
  const s = shotSize(2560, 1440); assert.ok(Math.ceil(s.w / 28) * Math.ceil(s.h / 28) <= 4784 && Math.max(s.w, s.h) <= 2576);
  const u = shotSize(5120, 1440); assert.ok(Math.ceil(u.w / 28) * Math.ceil(u.h / 28) <= 4784);
});

test("clicks go to the right place, keys are pressed and let go in order, card numbers are never typed", async () => {
  const { lines, runner } = fake();
  assert.deepEqual(await runner.run("left_click", { coordinate: [683, 384], text: "ctrl" }), { ok: true, text: "OK" });
  assert.deepEqual(lines, ["move 32791 32810", "key 17 down 0", "btn left down", "btn left up", "key 17 up 0"]);
  lines.length = 0;
  await runner.run("key", { text: "ctrl+shift+t" });
  assert.deepEqual(lines, ["key 17 down 0", "key 16 down 0", "key 84 down 0", "key 84 up 0", "key 16 up 0", "key 17 up 0"]);
  lines.length = 0;
  await runner.run("double_click", {});
  assert.equal(lines.filter((l) => l === "btn left down").length, 2);
  lines.length = 0;
  await runner.run("scroll", { scroll_direction: "down", scroll_amount: 5, coordinate: [10, 10] });
  assert.deepEqual(lines.at(-1), "wheel -5 v");
  assert.equal((await runner.run("type", { text: "4111 1111 1111 1111" })).ok, false, "a card number is refused");
  lines.length = 0;
  await runner.run("type", { text: "hello" });
  assert.equal(lines[0], `text ${Buffer.from("hello").toString("base64")}`);
  assert.equal((await runner.run("left_click", { coordinate: [2000, 10] })).ok, false, "outside the screen");
  assert.equal((await runner.run("cursor_position", {})).text, "X=683, Y=384");
  assert.equal((await runner.run("zoom", { region: [0, 0, 100, 100] })).image.type, "image/png");
  assert.equal((await runner.run("teleport", {})).ok, false);
});

test("a turn runs in order, stops at the first failure, and the last step brings a fresh screenshot", async () => {
  const { runner } = fake();
  const steps = [];
  const r = await runner.runAll([{ id: "a", name: "key", input: { text: "super" } }, { id: "b", name: "key", input: { text: "nope+x" } }, { id: "c", name: "type", input: { text: "x" } }],
    { settle: 0, onStep: (a, st) => steps.push(`${a.id}:${st}`) });
  assert.deepEqual(r.map((x) => [x.id, x.ok]), [["a", true], ["b", false]]);
  assert.deepEqual(steps, ["a:running", "a:done", "b:running", "b:failed"]);
  const ok = await runner.runAll([{ id: "a", name: "key", input: { text: "super" } }], { settle: 0 });
  assert.equal(ok[0].image.data, "U0hPVA==");
  let stop = false;
  const s = await runner.runAll([{ id: "a", name: "wait", input: { duration: 0 } }, { id: "b", name: "wait", input: {} }], { settle: 0, onStep: () => { stop = true; }, stopped: () => stop });
  assert.equal(s.length, 1, "Stop ends the turn before the next step");
  assert.equal(describe({ name: "type", input: { text: "hello" } }), 'Type "hello"');
});
