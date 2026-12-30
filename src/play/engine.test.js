import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { layoutBodies, RINGS } from "../canvas/orrery/model.js";
import * as api from "./engine.js";

const wasm = readFileSync(new URL("./engine.wasm", import.meta.url));

// The real home-page mix: Web 9, Odoo 2, Mobile 4, Hardware 2.
const projects = [["Web", 9], ["Odoo", 2], ["Mobile", 4], ["IoT", 2]].flatMap(([role, n], g) =>
  Array.from({ length: n }, (_, i) => ({ slug: `${role}${i}`, sortOrder: g * 100 + i, roles: [role] })),
);
const bodies = layoutBodies(projects).map((b) => ({ ring: RINGS.findIndex((r) => r.key === b.ring), angle: b.angle }));

async function start(seed, list = bodies) {
  const engine = await api.createEngine(wasm);
  engine.reset({ bodies: list, seed });
  return engine;
}

const snapshot = (e) =>
  JSON.stringify([e.phase, e.time, e.ship, e.stats, [...e.bodies], [...e.particles], [...e.comets], e.beacon]);

test("exported constants match the wasm", async () => {
  const { instance } = await WebAssembly.instantiate(wasm);
  const x = instance.exports;
  x.__wasm_call_ctors?.();
  const p = x.blood_alloc(64, 16) >>> 0;
  x.g_layout(p, 16);
  const f = new Float32Array(x.memory.buffer, p, 16);
  const want = [...api.RING_RADII, api.WORLD_R, api.ORBIT_R, api.CAPTURE_R, api.EDGE_R].map(Math.fround);
  assert.deepEqual([...f.slice(7, 15)], want);
});

test("autopilot finishes the game", async (t) => {
  for (const seed of [1, 2, 3, 42, 1234, 9999, 31337, 2026]) {
    const e = await start(seed);
    e.autopilot = true;
    const seen = {};
    let last = 0;
    let longest = 0;
    while (e.phase !== "done" && e.time < 600) {
      e.update(0.1);
      e.drain((type) => {
        seen[type] = (seen[type] ?? 0) + 1;
        if (type === "launch") longest = Math.max(longest, e.time - last);
        if (type === "launch" || type === "light") last = e.time;
      });
    }
    const s = e.stats;
    t.diagnostic(
      `seed ${seed}: ${e.phase} in ${e.time.toFixed(1)}s, launches ${s.launches}, losses ${s.losses}, ` +
        `pulses ${seen.pulse ?? 0}, longest wait ${longest.toFixed(1)}s, score ${s.score}, dust ${s.dust}`,
    );
    assert.equal(e.phase, "done");
    assert.equal(s.lit, 17);
    assert.ok(e.time < 240, `took ${e.time}s`);
    assert.equal(seen.light, 16);
    assert.equal(seen.beacon, 1);
    assert.equal(seen.done, 1);
    const frozen = e.time;
    e.update(0.1);
    assert.equal(e.time, frozen);
  }
});

test("what the preview promises, the flight delivers", async () => {
  let caught = 0;
  for (const seed of [1, 5, 8]) {
    const e = await start(seed);
    // under 6 worlds there are no comets to break a promise
    for (let i = 0; i < 4000 && e.stats.lit < 6; i++) {
      e.update(1 / 60);
      const k = e.aimTarget;
      if (e.phase !== "orbit" || k < 0 || k === e.ship.host) continue;
      const end = [e.aim[(e.aimCount - 1) * 2], e.aim[(e.aimCount - 1) * 2 + 1]];
      e.tap();
      while (e.phase === "fly") e.update(1 / 120);
      assert.equal(e.phase, "orbit");
      assert.equal(e.ship.host, k);
      assert.ok(Math.hypot(e.ship.x - end[0], e.ship.z - end[1]) < 0.3);
      caught++;
    }
  }
  assert.ok(caught >= 10, `only ${caught} promised shots`);
});

test("same seed and taps give the same run", async () => {
  const run = async (seed) => {
    const e = await start(seed);
    for (let i = 0; i < 1500; i++) {
      if (i % 47 === 0) e.tap();
      e.update(1 / 60);
    }
    return snapshot(e);
  };
  assert.equal(await run(11), await run(11));
  assert.notEqual(await run(11), await run(12));
});

test("a lost probe respawns at the last world", async () => {
  const e = await start(3);
  const home = e.ship.host;
  const log = [];
  // tap at arbitrary moments until something is lost
  for (let i = 0; i < 20000 && !log.includes("respawn"); i++) {
    if (e.phase === "orbit" && e.aimTarget < 0) e.tap();
    e.update(1 / 60);
    e.drain((type, index) => {
      log.push(type);
      if (type === "respawn") assert.equal(index, e.ship.host);
    });
  }
  assert.ok(log.includes("lost") && log.includes("respawn"));
  assert.equal(e.phase, "orbit");
  assert.equal(e.stats.combo, 1);
  assert.ok(e.stats.losses >= 1);
  if (e.stats.lit === 1) assert.equal(e.ship.host, home);
});

test("garbage input neither traps nor poisons state", async () => {
  const bad = [
    [],
    [{ ring: -5, angle: NaN }, { ring: 99, angle: Infinity }, { ring: NaN, angle: 1e30 }, {}, null],
    Array.from({ length: 80 }, (_, i) => ({ ring: i % 7, angle: i })),
  ];
  const e = await start(1);
  for (const list of bad) {
    e.reset({ bodies: list, seed: -1 });
    for (const dt of [NaN, -1, 0, Infinity, undefined, "x", 1e9]) e.update(dt);
    e.autopilot = true;
    for (let i = 0; i < 300; i++) {
      e.tap();
      e.update(0.1);
    }
    e.autopilot = false;
    assert.ok(e.stats.total >= 1 && e.stats.total <= 32);
    assert.ok([e.ship.x, e.ship.z, e.time, e.ringAngle(9), ...e.bodies].every(Number.isFinite));
  }
  e.reset();
  assert.equal(e.phase, "orbit");
});
