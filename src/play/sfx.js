// Small WebAudio synth for /play. No files; silent while the site is muted.
import { useUniverseStore } from "../store/universeStore.js";

const PENTA = [0, 2, 4, 7, 9];
const note = (i) => 261.63 * 2 ** ((Math.floor(i / 5) * 12 + PENTA[i % 5]) / 12);

let ctx, out, noise;
let run = 0; // step up the scale; a lost probe starts it again

// Call from a user gesture: browsers keep the context suspended otherwise.
export function unlock() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  if (!ctx) {
    ctx = new AC();
    out = ctx.createGain();
    out.gain.value = 0.5;
    out.connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === "suspended") ctx.resume();
}

const live = () => ctx && !useUniverseStore.getState().audioMuted;

function env(gain, at, dur, attack = 0.01) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  g.connect(out);
  return g;
}

function tone(freq, { gain = 0.2, dur = 0.4, type = "sine", to, delay = 0, attack } = {}) {
  const at = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  if (to) o.frequency.exponentialRampToValueAtTime(to, at + dur);
  o.connect(env(gain, at, dur, attack));
  o.start(at);
  o.stop(at + dur);
}

function whoosh(from, to, gain, dur) {
  const at = ctx.currentTime;
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const f = ctx.createBiquadFilter();
  f.type = "bandpass";
  f.Q.value = 1.4;
  f.frequency.setValueAtTime(from, at);
  f.frequency.exponentialRampToValueAtTime(to, at + dur);
  src.connect(f).connect(env(gain, at, dur, dur * 0.35));
  src.start(at);
  src.stop(at + dur);
}

export const sfx = {
  reset() {
    run = 0;
  },
  light(combo) {
    const step = Math.min(14, run++ + combo - 1);
    if (!live()) return;
    tone(note(step), { gain: 0.22, dur: 1.1 });
    tone(note(step) * 2, { gain: 0.06, dur: 0.6, type: "triangle" });
  },
  launch() {
    if (live()) whoosh(300, 1400, 0.12, 0.45);
  },
  pulse() {
    if (!live()) return;
    whoosh(900, 3200, 0.1, 0.25);
    tone(520, { gain: 0.1, dur: 0.25, to: 1040 });
  },
  dust() {
    if (live()) tone(2100 + Math.random() * 500, { gain: 0.045, dur: 0.12, type: "triangle" });
  },
  lost() {
    run = 0;
    if (live()) tone(110, { gain: 0.45, dur: 0.6, to: 38 });
  },
  finale() {
    if (!live()) return;
    [0, 2, 4, 5, 7].forEach((s, i) =>
      tone(note(s), { gain: 0.13, dur: 3, delay: i * 0.09, attack: 0.08, type: i ? "sine" : "triangle" }),
    );
  },
};
