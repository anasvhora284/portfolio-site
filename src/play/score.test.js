import test from "node:test";
import assert from "node:assert/strict";
import { formatTime, rankName, saveBest } from "./score.js";

test("score helpers", () => {
  assert.equal(formatTime(125.9), "2:05");
  assert.equal(rankName({ losses: 0, bestCombo: 5 }), "Astronomer Royal");
  assert.equal(rankName({ losses: 9, bestCombo: 5 }), "Stargazer");

  let stored = "not json";
  const storage = { getItem: () => stored, setItem: (_, v) => (stored = v) };
  assert.equal(saveBest({ score: 100, time: 60 }, storage).record, true);
  assert.equal(saveBest({ score: 90, time: 10 }, storage).record, false);
  assert.equal(saveBest({ score: 100, time: 50 }, storage).best.time, 50);
  const broken = { getItem: () => { throw new Error(); }, setItem: () => { throw new Error(); } };
  assert.equal(saveBest({ score: 1, time: 1 }, broken).record, true);
});
