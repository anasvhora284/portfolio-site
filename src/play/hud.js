// Per-frame DOM writes for the /play HUD (numbers, round map, callouts, edge arrows, hints).
import { Vector3 } from "three";
import { RINGS } from "../canvas/orrery/model.js";
import { BODY, COMET, EDGE_R, RING_RADII } from "./engine.js";
import { formatTime } from "./score.js";

const v = new Vector3();
const TAU = Math.PI * 2;
const TOUCH = matchMedia("(pointer: coarse)").matches;
let screenX = 0;
let screenY = 0;

function project(x, z, camera, size) {
  v.set(x, 0, z).project(camera);
  screenX = (v.x * 0.5 + 0.5) * size.width;
  screenY = (0.5 - v.y * 0.5) * size.height;
}

// Write only on change.
function set(el, value, format) {
  if (!el || el.__v === value) return;
  el.__v = value;
  el.textContent = format ? format(value) : value;
}

const times = (n) => `×${n}`;

export const createHud = () => ({ pops: [], arrows: [], popAt: 0, ringOf: [], colors: [], card: null });

export function callout(hud, text, x, z) {
  if (!hud.pops.length) return;
  const i = hud.popAt++ % hud.pops.length;
  const p = hud.pops[i];
  p.x = x;
  p.z = z;
  p.lift = (i % 3) * 22;
  p.until = performance.now() + 1300;
  p.el.textContent = text;
  p.el.classList.remove("is-on");
  void p.el.offsetWidth; // restart the CSS animation
  p.el.classList.add("is-on");
}

function drawMap(canvas, engine, hud) {
  const g = canvas.getContext("2d");
  const w = canvas.width;
  const c = w / 2;
  const k = (c - 4) / EDGE_R;
  g.clearRect(0, 0, w, w);
  g.lineWidth = w / 160;
  for (let i = 0; i < 4; i++) {
    g.globalAlpha = 0.45;
    g.strokeStyle = RINGS[i].color;
    g.beginPath();
    g.arc(c, c, RING_RADII[i] * k, 0, TAU);
    g.stroke();
  }
  g.globalAlpha = 1;
  g.fillStyle = "#ffdc84";
  g.beginPath();
  g.arc(c, c, 1.25 * k, 0, TAU);
  g.fill();

  const b = engine.bodies;
  const dot = w / 40;
  for (let i = 0; i < hud.colors.length; i++) {
    const o = i * BODY;
    const lit = b[o + 2] > 0.5;
    g.beginPath();
    g.arc(c + b[o] * k, c + b[o + 1] * k, dot, 0, TAU);
    g.fillStyle = lit ? hud.colors[i] : "#0c0e14";
    g.strokeStyle = hud.colors[i];
    g.fill();
    g.stroke();
  }

  const cm = engine.comets;
  g.strokeStyle = g.fillStyle = "#a9c2ff";
  for (let i = 0; i < cm.length; i += COMET) {
    if (cm[i + 4] < 0.5) continue;
    const x = c + cm[i] * k;
    const y = c + cm[i + 1] * k;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x - cm[i + 2] * k * 0.5, y - cm[i + 3] * k * 0.5);
    g.stroke();
    g.beginPath();
    g.arc(x, y, dot * 0.7, 0, TAU);
    g.fill();
  }

  if (engine.beacon.active) {
    const pulse = 1 + 0.35 * Math.sin(performance.now() / 180);
    const x = c + engine.beacon.x * k;
    const y = c + engine.beacon.z * k;
    const s = dot * 1.8 * pulse;
    g.fillStyle = "#e8c547";
    g.beginPath();
    g.moveTo(x, y - s);
    g.lineTo(x + s, y);
    g.lineTo(x, y + s);
    g.lineTo(x - s, y);
    g.fill();
  }

  const { ship } = engine;
  if (engine.phase !== "lost") {
    g.save();
    g.translate(c + ship.x * k, c + ship.z * k);
    g.rotate(Math.atan2(ship.vz, ship.vx));
    g.fillStyle = "#fff8e5";
    g.beginPath();
    g.moveTo(dot * 2.1, 0);
    g.lineTo(-dot * 1.2, dot * 1.2);
    g.lineTo(-dot * 0.4, 0);
    g.lineTo(-dot * 1.2, -dot * 1.2);
    g.fill();
    g.restore();
  }
}

function arrow(el, x, z, color, camera, size) {
  project(x, z, camera, size);
  const m = 22;
  if (screenX >= 0 && screenX <= size.width && screenY >= 0 && screenY <= size.height) return false;
  const cx = size.width / 2;
  const cy = size.height / 2;
  const dx = screenX - cx;
  const dy = screenY - cy;
  const t = Math.min((cx - m) / Math.abs(dx || 1), (cy - m) / Math.abs(dy || 1));
  el.style.transform = `translate(${cx + dx * t}px, ${cy + dy * t}px) rotate(${Math.atan2(dy, dx)}rad)`;
  el.style.color = color;
  el.style.opacity = 1;
  return true;
}

// Arrows for the two nearest unlit worlds that are off screen; the beacon takes over at the end.
function updateArrows(hud, engine, camera, size) {
  let used = 0;
  const b = engine.bodies;
  const { ship, beacon } = engine;
  if (beacon.active) used += arrow(hud.arrows[0], beacon.x, beacon.z, "#e8c547", camera, size);
  else {
    let a = -1;
    let c = -1;
    let da = Infinity;
    let dc = Infinity;
    for (let i = 0; i < hud.colors.length; i++) {
      const o = i * BODY;
      if (b[o + 2] > 0.5) continue;
      project(b[o], b[o + 1], camera, size);
      if (screenX >= 0 && screenX <= size.width && screenY >= 0 && screenY <= size.height) continue;
      const d = Math.hypot(b[o] - ship.x, b[o + 1] - ship.z);
      if (d < da) {
        c = a;
        dc = da;
        a = i;
        da = d;
      } else if (d < dc) {
        c = i;
        dc = d;
      }
    }
    if (a >= 0) used += arrow(hud.arrows[used], b[a * BODY], b[a * BODY + 1], hud.colors[a], camera, size);
    if (c >= 0) used += arrow(hud.arrows[used], b[c * BODY], b[c * BODY + 1], hud.colors[c], camera, size);
  }
  for (let i = used; i < hud.arrows.length; i++) hud.arrows[i].style.opacity = 0;
}

// The project card swaps to its other anchor when the probe would pass under it.
function dodgeCard(hud, engine, camera, size) {
  const card = hud.card;
  if (!card) return;
  const now = performance.now();
  if (now < (hud.dodgeAt ?? 0)) return;
  project(engine.ship.x, engine.ship.z, camera, size);
  const { offsetLeft: l, offsetTop: t, offsetWidth: w, offsetHeight: h } = card;
  if (screenX > l - 36 && screenX < l + w + 36 && screenY > t - 36 && screenY < t + h + 36) {
    card.classList.toggle("is-alt");
    hud.dodgeAt = now + 600;
  }
}

export function updateHud(hud, engine, camera, size, mode) {
  const { stats, phase, ship } = engine;
  set(hud.score, stats.score);
  set(hud.combo, stats.combo, times);
  set(hud.lit, `${stats.lit}/${stats.total}`);
  set(hud.time, Math.floor(engine.time), formatTime);

  const playing = mode === "playing";
  if (hud.map && mode !== "title") drawMap(hud.map, engine, hud);
  if (playing) {
    updateArrows(hud, engine, camera, size);
    dodgeCard(hud, engine, camera, size);
  } else for (const el of hud.arrows) el.style.opacity = 0;

  const now = performance.now();
  for (const p of hud.pops) {
    if (!p.until) continue;
    if (now > p.until || mode === "title") {
      p.until = 0;
      p.el.classList.remove("is-on");
      continue;
    }
    project(p.x, p.z, camera, size);
    p.el.style.transform = `translate(${screenX}px, ${screenY - 58 - p.lift}px)`;
  }

  if (hud.hint) {
    let text = "";
    if (phase === "fly" && !ship.pulse) hud.pulsed = true;
    if (hud.card) text = ""; // the card needs the room
    else if (playing && phase === "orbit" && stats.launches < 2) text = TOUCH ? "Tap when the dots reach a world" : "Space or click when the dots reach a world";
    else if (playing && phase === "fly" && ship.pulse && !hud.pulsed && stats.launches <= 4)
      text = `${TOUCH ? "Tap" : "Press"} once more for a pulse toward the nearest world`;
    if (hud.hint.__v !== text) {
      hud.hint.classList.toggle("is-on", Boolean(text));
      if (text) hud.hint.textContent = text;
      hud.hint.__v = text;
    }
  }
}
