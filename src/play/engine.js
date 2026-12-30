// Thin view over engine.wasm (source: game/engine.blood). The only JS that knows the memory layout.
export const BODY = 5;
export const DUST = 3;
export const COMET = 5;
export const PARTICLE = 5;
export const RING_RADII = Object.freeze([4.6, 7.0, 9.4, 11.8]);
export const WORLD_R = 0.42;
export const ORBIT_R = 0.92;
export const CAPTURE_R = 1.12;
export const EDGE_R = 16.5;

const PHASES = ["orbit", "fly", "lost", "done"];
const EVENTS = ["launch", "pulse", "light", "visit", "sundive", "longshot", "dust", "lost", "respawn", "beacon", "done"];
const MAX_BODIES = 32;

export async function createEngine(source) {
  let bytes = source;
  if (typeof source === "string" || source instanceof URL) bytes = await fetch(source);
  if (typeof Response !== "undefined" && bytes instanceof Response) {
    if (!bytes.ok) throw new Error(`engine.wasm: HTTP ${bytes.status}`);
    bytes = await bytes.arrayBuffer();
  }
  const { instance } = await WebAssembly.instantiate(bytes);
  const wasm = instance.exports;
  wasm.__wasm_call_ctors?.();

  const alloc = (n) => {
    const p = wasm.blood_alloc(n, 16) >>> 0;
    if (!p) throw new Error("engine.wasm: out of memory");
    return p;
  };
  const game = alloc(wasm.g_size());
  const input = alloc(MAX_BODIES * 8);
  const layoutPtr = alloc(64);
  wasm.g_layout(layoutPtr, 16);
  const layout = new Uint32Array(wasm.memory.buffer, layoutPtr, 16).slice();
  const [hud, bodiesAt, dustAt, cometsAt, partsAt, aimAt, eventsAt] = layout;

  let buffer, h, bodies, dust, comets, particles, aim, events;
  let count = 0;
  const views = () => {
    if (buffer === wasm.memory.buffer) return;
    buffer = wasm.memory.buffer;
    const view = (word, len) => new Float32Array(buffer, game + word * 4, len);
    h = view(hud, 32);
    bodies = view(bodiesAt, count * BODY);
    dust = view(dustAt, cometsAt - dustAt);
    comets = view(cometsAt, partsAt - cometsAt);
    particles = view(partsAt, aimAt - partsAt);
    aim = view(aimAt, eventsAt - aimAt);
    events = view(eventsAt, 320);
  };
  const live = () => (views(), h);

  const ship = { x: 0, z: 0, vx: 0, vz: 0, host: -1, pulse: false };
  const stats = { score: 0, combo: 1, bestCombo: 1, lit: 0, total: 0, launches: 0, losses: 0, dust: 0 };
  const beacon = { active: false, x: 0, z: 0 };
  let auto = false;

  const engine = {
    reset({ bodies: list = [], seed = 1 } = {}) {
      const n = Math.min(list.length, MAX_BODIES);
      const pairs = new Float32Array(wasm.memory.buffer, input, n * 2);
      for (let i = 0; i < n; i++) {
        pairs[i * 2] = list[i]?.ring;
        pairs[i * 2 + 1] = list[i]?.angle;
      }
      wasm.g_reset(game, input, n * 2, seed >>> 0);
      buffer = undefined;
      count = Math.max(n, 1);
      views();
    },
    update(dt) {
      wasm.g_update(game, dt);
    },
    tap() {
      wasm.g_tap(game);
    },
    get autopilot() {
      return auto;
    },
    set autopilot(on) {
      auto = !!on;
      wasm.g_auto(game, auto ? 1 : 0);
    },
    get phase() {
      return PHASES[live()[0]];
    },
    get time() {
      return live()[1];
    },
    get ship() {
      live();
      ship.x = h[2];
      ship.z = h[3];
      ship.vx = h[4];
      ship.vz = h[5];
      ship.host = h[6];
      ship.pulse = h[7] === 1;
      return ship;
    },
    get stats() {
      live();
      stats.score = h[8];
      stats.combo = h[9];
      stats.bestCombo = h[10];
      stats.lit = h[11];
      stats.total = h[12];
      stats.launches = h[13];
      stats.losses = h[14];
      stats.dust = h[15];
      return stats;
    },
    ringAngle(i) {
      return i >= 0 && i < 4 ? live()[16 + i] : 0;
    },
    get bodies() {
      return views(), bodies;
    },
    get dust() {
      return views(), dust;
    },
    get comets() {
      return views(), comets;
    },
    get particles() {
      return views(), particles;
    },
    get aim() {
      return views(), aim;
    },
    get aimCount() {
      return live()[20];
    },
    get aimTarget() {
      return live()[21];
    },
    get beacon() {
      live();
      beacon.active = h[22] === 1;
      beacon.x = h[23];
      beacon.z = h[24];
      return beacon;
    },
    drain(fn) {
      views();
      for (let i = 0; i < h[25]; i++) {
        const o = i * 5;
        fn(EVENTS[events[o]], events[o + 1], events[o + 2], events[o + 3], events[o + 4]);
      }
      h[25] = 0;
    },
  };
  engine.reset();
  return engine;
}
