// The 3D view of /play. Reads the engine every frame and writes refs; React state never changes per frame.
import { memo, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { PerformanceMonitor } from "@react-three/drei";
import { ACESFilmicToneMapping } from "three";
import { Lighting } from "../canvas/orrery/Lighting.jsx";
import { Starfield } from "../canvas/orrery/Starfield.jsx";
import { RingBand } from "../canvas/orrery/Rings.jsx";
import { RINGS } from "../canvas/orrery/model.js";
import { EDGE_R, RING_RADII } from "./engine.js";
import { AimDots, Beacon, Comets, Dust, GameSun, Particles, Probe, World } from "./world.jsx";
import { updateHud } from "./hud.js";

const PLAY_RINGS = RINGS.map((r, i) => ({ ...r, radius: RING_RADII[i] }));
const FOV = 42;
const TAN = Math.tan((FOV * Math.PI) / 360);
const ELEV = (56 * Math.PI) / 180;
const SIN = Math.sin(ELEV);
const COS = Math.cos(ELEV);

// Runs before every other useFrame (priority -1): step the sim, then camera, then DOM.
function Driver({ engine, mode, motion, hud, onEvent }) {
  const cam = useRef({ x: 0, z: 0, d: 40, ax: 0, az: 0, shake: 0, punch: 0, first: true });
  const handle = useMemo(
    () => (type, index, x, z, value) => {
      if (motion && mode.current === "playing") {
        if (type === "lost") cam.current.shake = 1;
        if (type === "light") cam.current.punch = 1;
      }
      onEvent(type, index, x, z, value);
    },
    [motion, mode, onEvent],
  );

  useFrame(({ camera, size, clock }, delta) => {
    const dt = Math.min(delta, 0.1);
    if (mode.current !== "paused") engine.update(dt);
    engine.drain(handle);

    const c = cam.current;
    const { ship, bodies, phase } = engine;
    // Follow the host world rather than the orbiting probe, so orbiting never wobbles the view.
    if (phase !== "lost") {
      const o = ship.host * 5;
      c.ax = ship.host >= 0 ? bodies[o] : ship.x;
      c.az = ship.host >= 0 ? bodies[o + 1] : ship.z;
    }
    const aspect = size.width / size.height;
    const portrait = aspect < 0.9;
    let tx, tz, halfW, halfH;
    if (mode.current === "title") {
      // Frame the whole system beside (portrait: above) the title block.
      tx = portrait ? 0 : -11;
      tz = portrait ? 9 : 0.8;
      halfW = portrait ? 11 : 22;
      halfH = portrait ? 12 : 10.6;
    } else {
      const r = Math.min(Math.hypot(c.ax, c.az), EDGE_R);
      tx = c.ax * 0.68;
      tz = c.az * 0.68;
      halfH = 6.4 + r * 0.3;
      halfW = portrait ? 5 + r * 0.16 : halfH;
    }
    const td = Math.max((halfH * SIN) / TAN, halfW / (TAN * aspect));
    const k = c.first ? 1 : 1 - Math.exp(-dt * (motion ? 2.2 : 4));
    c.first = false;
    if (mode.current !== "paused") {
      c.x += (tx - c.x) * k;
      c.z += (tz - c.z) * k;
    }
    c.d += (td - c.d) * k;
    c.shake *= Math.exp(-dt * 6);
    c.punch *= Math.exp(-dt * 5);
    const d = c.d * (1 - 0.035 * c.punch);
    const sx = Math.sin(clock.elapsedTime * 43) * c.shake * 0.22;
    const sz = Math.cos(clock.elapsedTime * 37) * c.shake * 0.16;
    camera.position.set(c.x + sx, SIN * d, c.z + COS * d + sz);
    camera.lookAt(c.x + sx, 0, c.z + sz);
    camera.updateMatrixWorld();

    updateHud(hud.current, engine, camera, size, mode.current);
  }, -1);
  return null;
}

function Rings({ engine }) {
  const refs = useRef([]);
  useFrame(() => {
    for (let i = 0; i < refs.current.length; i++) refs.current[i].rotation.y = -engine.ringAngle(i);
  });
  return PLAY_RINGS.map((r, i) => (
    <group key={r.key} ref={(g) => (refs.current[i] = g)}>
      <RingBand ring={r} />
    </group>
  ));
}

// The line past which a probe is lost.
const Edge = () => (
  <mesh rotation={[-Math.PI / 2, 0, 0]}>
    <ringGeometry args={[EDGE_R - 0.02, EDGE_R + 0.02, 256]} />
    <meshBasicMaterial color="#e8c547" transparent opacity={0.1} depthWrite={false} />
  </mesh>
);

function GameCanvas({ engine, worlds, tier, motion, mode, hud, onEvent }) {
  const lite = tier === "lite";
  // Start sharp; give up pixels, never frames, when the device can't keep up.
  const [quality, setQuality] = useState(1);
  return (
    <Canvas
      dpr={Math.min(window.devicePixelRatio || 1, lite ? 1 : 1.5) * quality}
      camera={{ position: [0, 34, 24], fov: FOV, near: 0.5, far: 400 }}
      gl={{ antialias: !lite, toneMapping: ACESFilmicToneMapping, toneMappingExposure: 1.15 }}
      style={{ background: "#07080c" }}
    >
      <PerformanceMonitor
        bounds={() => [40, 57]}
        flipflops={3}
        onDecline={() => setQuality((q) => Math.max(0.75, q - 0.125))}
        onIncline={() => setQuality((q) => Math.min(1, q + 0.125))}
      />
      <Driver engine={engine} mode={mode} motion={motion} hud={hud} onEvent={onEvent} />
      <Lighting />
      <Starfield motion={motion} count={lite ? 400 : tier === "balanced" ? 1000 : 2500} />
      <GameSun motion={motion} />
      <Rings engine={engine} />
      <Edge />
      {worlds.map((w, i) => (
        <World key={w.slug} index={i} world={w} engine={engine} mode={mode} motion={motion} lite={lite} />
      ))}
      <Dust engine={engine} />
      <Comets engine={engine} />
      <Beacon engine={engine} motion={motion} />
      <AimDots engine={engine} mode={mode} />
      <Probe engine={engine} />
      {lite ? null : <Particles engine={engine} />}
    </Canvas>
  );
}

export default memo(GameCanvas);
