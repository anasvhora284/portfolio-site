// The moving parts of the game board. Each reads the engine in useFrame and allocates nothing there.
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Object3D,
  ShaderMaterial,
} from "three";
import { Glow } from "../canvas/orrery/Glow.jsx";
import { HARDWARE_MODELS } from "../canvas/orrery/models/index.js";
import { RINGS } from "../canvas/orrery/model.js";
import { BODY, COMET, DUST, ORBIT_R, PARTICLE, WORLD_R } from "./engine.js";

const GOLD = new Color("#e8c547");
const BRASS = "#d9b25a";
const dummy = new Object3D();
const tint = new Color();

// ── Sun ─────────────────────────────────────────────────────────────────

// The home page's sun is a small light; here it fills the middle of the board, so it gets a surface.
export function GameSun({ motion }) {
  const mat = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: { uTime: { value: 0 } },
        vertexShader: `
          varying vec3 vP; varying vec3 vN; varying vec3 vV;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vP = normalize(position); vN = normalize(normalMatrix * normal); vV = -mv.xyz;
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: `
          uniform float uTime; varying vec3 vP; varying vec3 vN; varying vec3 vV;
          float hash(vec3 p) { p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
          float noise(vec3 x) {
            vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                       mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
          }
          void main() {
            vec3 q = vP * 5.5 + vec3(0.0, uTime * 0.05, 0.0);
            float warp = noise(q + uTime * 0.06);
            float n = noise(q * 1.6 + warp * 2.2) * 0.62 + noise(q * 4.5 - warp) * 0.38;
            float mu = max(dot(normalize(vN), normalize(vV)), 0.0);
            vec3 c = mix(vec3(1.0, 0.70, 0.27), vec3(1.0, 0.88, 0.56), smoothstep(0.15, 0.85, n));
            c = mix(c, vec3(1.0, 0.96, 0.80), smoothstep(0.62, 0.95, n) * 0.7);
            c *= 0.56 + 0.50 * pow(mu, 0.6);
            c += vec3(1.0, 0.62, 0.2) * pow(1.0 - mu, 4.0) * 0.55;
            gl_FragColor = vec4(c, 1.0);
          }`,
      }),
    [],
  );
  useEffect(() => () => mat.dispose(), [mat]);
  useFrame(({ clock }) => {
    if (motion) mat.uniforms.uTime.value = clock.elapsedTime;
  });
  return (
    <group>
      <mesh material={mat}>
        <sphereGeometry args={[1.15, 64, 48]} />
      </mesh>
      <Glow color="#ffb84a" scale={6.4} opacity={0.75} />
      <Glow color="#ffcf5a" scale={11} opacity={0.4} />
      <Glow color="#ff9a30" scale={22} opacity={0.16} />
      <pointLight color="#ffd890" intensity={60} distance={30} decay={1.6} />
    </group>
  );
}

// ── Worlds ──────────────────────────────────────────────────────────────

const rimMaterial = (color) =>
  new ShaderMaterial({
    uniforms: { uColor: { value: new Color(color) }, uStrength: { value: 0.5 } },
    vertexShader: `
      varying vec3 vN; varying vec3 vV;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uColor; uniform float uStrength;
      varying vec3 vN; varying vec3 vV;
      void main() {
        float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.6);
        gl_FragColor = vec4(uColor, f * uStrength);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });

export function World({ index, world, engine, mode, motion, lite }) {
  const group = useRef();
  const shape = useRef();
  const core = useRef();
  const halo = useRef();
  const orbit = useRef();
  const flare = useRef();
  const skin = useRef(null); // hardware model materials with their lit colours
  const lastLit = useRef(-1);
  const Model = HARDWARE_MODELS[world.slug];
  const full = useMemo(() => new Color(world.color), [world.color]);
  const dark = useMemo(() => new Color(world.color).multiplyScalar(0.035), [world.color]);
  const rim = useMemo(() => rimMaterial(world.color), [world.color]);
  useEffect(() => () => rim.dispose(), [rim]);

  useLayoutEffect(() => {
    if (!Model) return;
    const list = [];
    shape.current.traverse((o) => {
      const m = o.material;
      if (m) list.push({ m, color: m.color.clone(), emissive: m.emissive?.clone() });
    });
    skin.current = list;
    lastLit.current = -1;
  }, [Model]);

  useFrame(({ clock }) => {
    const b = engine.bodies;
    const o = index * BODY;
    group.current.position.set(b[o], 0, b[o + 1]);
    const lit = b[o + 2] > 0.5;
    const age = b[o + 3];
    const f = lit ? Math.min(1, age / 0.3) : 0;
    const burst = lit && age < 1.4 ? 1 - age / 1.4 : 0;

    if (core.current) {
      const m = core.current.material;
      m.color.lerpColors(dark, full, f);
      m.emissiveIntensity = 0.012 + 0.14 * f + burst * (lite ? 0.3 : 1);
      m.envMapIntensity = 0.22 + 0.9 * f;
    } else if (skin.current && lastLit.current !== f) {
      lastLit.current = f;
      for (let i = 0; i < skin.current.length; i++) {
        const s = skin.current[i];
        s.m.color.copy(s.color).multiplyScalar(0.1 + 0.9 * f);
        s.m.envMapIntensity = 0.3 + 0.7 * f;
        s.m.emissive?.copy(s.emissive).multiplyScalar(f);
      }
    }
    rim.uniforms.uStrength.value = 0.7 + burst;
    const sprite = halo.current.children[0];
    sprite.material.opacity = 0.03 + 0.45 * f + (lite ? 0 : burst * 0.5);
    sprite.scale.setScalar(2 + (lite ? 0 : burst * 2.4));

    const playing = mode.current !== "title";
    const host = engine.ship.host === index;
    const aimed = playing && !host && engine.phase === "orbit" && engine.aimTarget === index;
    const om = orbit.current.material;
    om.color.copy(aimed || host ? GOLD : full);
    om.opacity = aimed ? 0.95 : host ? 0.6 : lit ? 0.14 : 0.28;
    orbit.current.scale.setScalar(aimed && motion ? 1 + Math.sin(clock.elapsedTime * 7) * 0.04 : 1);

    flare.current.visible = burst > 0 && !lite;
    if (flare.current.visible) {
      flare.current.scale.setScalar(1 + (1 - burst * burst) * 2.6);
      flare.current.material.opacity = burst * burst * 0.8;
    }
  });

  return (
    <group ref={group}>
      <group ref={shape} scale={Model ? 1.3 : 1}>
        {Model ? (
          <Model motion={motion} />
        ) : (
          <mesh ref={core}>
            {world.hardware ? (
              <octahedronGeometry args={[WORLD_R, 0]} />
            ) : (
              <sphereGeometry args={[WORLD_R, 40, 28]} />
            )}
            <meshStandardMaterial
              metalness={world.hardware ? 0.9 : 0.35}
              roughness={0.12}
              emissive={world.color}
              flatShading={world.hardware}
            />
          </mesh>
        )}
      </group>
      <mesh material={rim}>
        <sphereGeometry args={[WORLD_R * (Model ? 1.45 : 1.07), 32, 24]} />
      </mesh>
      <group ref={halo}>
        <Glow color={world.color} scale={2} opacity={0.1} />
      </group>
      <mesh ref={orbit} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[ORBIT_R - 0.014, ORBIT_R + 0.014, 72]} />
        <meshBasicMaterial transparent depthWrite={false} blending={AdditiveBlending} />
      </mesh>
      <mesh ref={flare} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
        <ringGeometry args={[WORLD_R * 1.5, WORLD_R * 1.5 + 0.05, 64]} />
        <meshBasicMaterial color={world.color} transparent depthWrite={false} blending={AdditiveBlending} />
      </mesh>
    </group>
  );
}

// ── Probe and trail ─────────────────────────────────────────────────────

const TRAIL = 40;

function trailGeometry() {
  const g = new BufferGeometry();
  const pos = new BufferAttribute(new Float32Array(TRAIL * 6), 3).setUsage(DynamicDrawUsage);
  const col = new Float32Array(TRAIL * 6);
  const index = [];
  for (let i = 0; i < TRAIL; i++) {
    const a = (1 - i / (TRAIL - 1)) ** 1.8 * 0.6;
    for (let s = 0; s < 2; s++) GOLD.toArray(col, (i * 2 + s) * 3);
    for (let c = 0; c < 6; c++) col[i * 6 + c] *= a; // additive: black is transparent
    if (i < TRAIL - 1) {
      const v = i * 2;
      index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    }
  }
  g.setAttribute("position", pos);
  g.setAttribute("color", new BufferAttribute(col, 3));
  g.setIndex(index);
  return g;
}

export function Probe({ engine }) {
  const craft = useRef();
  const ready = useRef();
  const geo = useMemo(trailGeometry, []);
  useEffect(() => () => geo.dispose(), [geo]);
  const hist = useRef({ p: new Float32Array(TRAIL * 2), n: 0 });

  useFrame(() => {
    const { ship, phase } = engine;
    const shown = phase !== "lost";
    const c = craft.current;
    c.visible = shown;
    c.position.set(ship.x, 0.02, ship.z);
    if (ship.vx || ship.vz) c.rotation.y = Math.atan2(ship.vx, ship.vz);
    ready.current.visible = shown && phase === "fly" && ship.pulse;

    const h = hist.current;
    const p = h.p;
    if (!shown || (h.n && Math.hypot(ship.x - p[0], ship.z - p[1]) > 2)) h.n = 0; // lost or respawned
    if (h.n < 2 || Math.hypot(ship.x - p[2], ship.z - p[3]) > 0.09) {
      p.copyWithin(2, 0, (TRAIL - 1) * 2);
      h.n = Math.min(TRAIL, h.n + 1);
    }
    p[0] = ship.x;
    p[1] = ship.z;
    const pos = geo.attributes.position.array;
    const last = Math.max(0, h.n - 1);
    for (let i = 0; i < TRAIL; i++) {
      const j = Math.min(i, last) * 2;
      const a = Math.min(Math.max(i - 1, 0), last) * 2;
      const b = Math.min(i + 1, last) * 2;
      let nx = -(p[b + 1] - p[a + 1]);
      let nz = p[b] - p[a];
      const len = Math.hypot(nx, nz) || 1;
      const w = (0.065 * (1 - i / TRAIL)) / len;
      nx *= w;
      nz *= w;
      pos[i * 6] = p[j] + nx;
      pos[i * 6 + 2] = p[j + 1] + nz;
      pos[i * 6 + 3] = p[j] - nx;
      pos[i * 6 + 5] = p[j + 1] - nz;
    }
    geo.attributes.position.needsUpdate = true;
  });

  return (
    <>
      <mesh geometry={geo} frustumCulled={false}>
        <meshBasicMaterial vertexColors transparent side={DoubleSide} depthWrite={false} blending={AdditiveBlending} />
      </mesh>
      <group ref={craft}>
        <group scale={1.25}>
          <mesh position={[0, 0, 0.17]} rotation={[Math.PI / 2, 0, 0]}>
            <coneGeometry args={[0.11, 0.22, 20]} />
            <meshStandardMaterial color="#ffe6a0" metalness={1} roughness={0.2} emissive="#5a420c" />
          </mesh>
          <mesh position={[0, 0, -0.04]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.11, 0.09, 0.2, 20]} />
            <meshStandardMaterial color={BRASS} metalness={1} roughness={0.28} emissive="#3a2a06" />
          </mesh>
          <mesh position={[0, 0, -0.16]}>
            <sphereGeometry args={[0.055, 16, 12]} />
            <meshBasicMaterial color="#fff4c8" toneMapped={false} />
          </mesh>
          {[-1, 1].map((s) => (
            <group key={s} position={[s * 0.22, 0, -0.04]}>
              <mesh>
                <boxGeometry args={[0.2, 0.014, 0.13]} />
                <meshStandardMaterial color="#27365f" metalness={0.8} roughness={0.15} emissive="#101a3a" />
              </mesh>
              <mesh position={[s * 0.105, 0, 0]}>
                <boxGeometry args={[0.018, 0.028, 0.16]} />
                <meshStandardMaterial color={BRASS} metalness={1} roughness={0.2} />
              </mesh>
            </group>
          ))}
        </group>
        <Glow color="#ffd36a" scale={1.3} opacity={0.45} />
        <mesh ref={ready} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.46, 0.485, 48]} />
          <meshBasicMaterial color="#fff4c8" transparent opacity={0.4} depthWrite={false} />
        </mesh>
      </group>
    </>
  );
}

// ── Aim preview ─────────────────────────────────────────────────────────

const DOTS = 64;
const GAP = 0.34;

export function AimDots({ engine, mode }) {
  const ref = useRef();
  useFrame(() => {
    const mesh = ref.current;
    const count = engine.aimCount;
    let n = 0;
    if (mode.current !== "title" && engine.phase === "orbit" && count > 1) {
      const a = engine.aim;
      let total = 0;
      for (let i = 1; i < count; i++) total += Math.hypot(a[i * 2] - a[i * 2 - 2], a[i * 2 + 1] - a[i * 2 - 1]);
      const bright = engine.aimTarget !== -1 ? 1 : 0.75;
      let walked = 0;
      let next = 0.45;
      for (let i = 1; i < count && n < DOTS; i++) {
        const x0 = a[i * 2 - 2];
        const z0 = a[i * 2 - 1];
        const dx = a[i * 2] - x0;
        const dz = a[i * 2 + 1] - z0;
        const len = Math.hypot(dx, dz);
        while (next <= walked + len && n < DOTS) {
          const t = (next - walked) / len;
          const fade = 1 - (next / total) * 0.85;
          dummy.position.set(x0 + dx * t, 0, z0 + dz * t);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.setScalar(0.55 + 0.45 * fade);
          dummy.updateMatrix();
          mesh.setMatrixAt(n, dummy.matrix);
          mesh.setColorAt(n, tint.copy(GOLD).multiplyScalar(fade * bright * 1.3));
          n++;
          next += GAP;
        }
        walked += len;
      }
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });
  return (
    <instancedMesh ref={ref} args={[null, null, DOTS]} frustumCulled={false}>
      <sphereGeometry args={[0.065, 10, 8]} />
      <meshBasicMaterial transparent depthWrite={false} blending={AdditiveBlending} toneMapped={false} />
    </instancedMesh>
  );
}

// ── Stardust ────────────────────────────────────────────────────────────

export function Dust({ engine }) {
  const ref = useRef();
  const n = engine.dust.length / DUST;
  useFrame(({ clock }) => {
    const d = engine.dust;
    const t = clock.elapsedTime;
    for (let i = 0; i < n; i++) {
      const alive = d[i * DUST + 2] > 0.5;
      dummy.position.set(d[i * DUST], 0, d[i * DUST + 1]);
      dummy.rotation.set(0, t * 0.8 + i, 0);
      dummy.scale.setScalar(alive ? 0.8 + 0.3 * Math.sin(t * 2.4 + i * 2.1) : 0);
      dummy.updateMatrix();
      ref.current.setMatrixAt(i, dummy.matrix);
    }
    ref.current.instanceMatrix.needsUpdate = true;
  });
  return (
    <instancedMesh ref={ref} args={[null, null, n]} frustumCulled={false}>
      <octahedronGeometry args={[0.062, 0]} />
      <meshBasicMaterial color="#ffe08a" transparent opacity={0.85} depthWrite={false} blending={AdditiveBlending} />
    </instancedMesh>
  );
}

// ── Sparks ──────────────────────────────────────────────────────────────

const HUES = [...RINGS.map((r) => r.color), "#e8c547", "#ffffff"].map((c) => new Color(c));

export function Particles({ engine }) {
  const max = engine.particles.length / PARTICLE;
  const [geo, mat] = useMemo(() => {
    const g = new BufferGeometry();
    for (const [name, size] of [["position", 3], ["color", 3], ["life", 1]])
      g.setAttribute(name, new BufferAttribute(new Float32Array(max * size), size).setUsage(DynamicDrawUsage));
    const m = new ShaderMaterial({
      uniforms: { uScale: { value: 1 } },
      vertexShader: `
        attribute vec3 color; attribute float life; uniform float uScale;
        varying vec3 vColor; varying float vLife;
        void main() {
          vColor = color; vLife = life;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = uScale * (0.06 + 0.14 * life) / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying vec3 vColor; varying float vLife;
        void main() {
          float a = smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5)) * vLife;
          if (a <= 0.0) discard;
          gl_FragColor = vec4(vColor, a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    return [g, m];
  }, [max]);
  useEffect(() => () => (geo.dispose(), mat.dispose()), [geo, mat]);

  useFrame(({ gl, size }) => {
    mat.uniforms.uScale.value = (size.height * gl.getPixelRatio()) / (2 * Math.tan(0.3665));
    const src = engine.particles;
    const { position, color, life } = geo.attributes;
    for (let i = 0; i < max; i++) {
      const o = i * PARTICLE;
      const l = Math.max(0, src[o + 3]);
      life.array[i] = l;
      if (!l) continue;
      position.array[i * 3] = src[o];
      position.array[i * 3 + 1] = src[o + 1];
      position.array[i * 3 + 2] = src[o + 2];
      HUES[src[o + 4] | 0]?.toArray(color.array, i * 3);
    }
    position.needsUpdate = color.needsUpdate = life.needsUpdate = true;
  });
  return <points geometry={geo} material={mat} frustumCulled={false} />;
}

// ── Comets ──────────────────────────────────────────────────────────────

function tailGeometry() {
  const g = new BufferGeometry();
  // Bright spine, black (transparent) edges and tip: a soft tail instead of a hard wedge.
  g.setAttribute("position", new BufferAttribute(new Float32Array([0, 0, 0.1, -0.2, 0, -0.5, 0.2, 0, -0.5, 0, 0, -4]), 3));
  g.setAttribute("color", new BufferAttribute(new Float32Array([0.4, 0.58, 0.95, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 3));
  g.setIndex([0, 1, 3, 0, 3, 2]);
  return g;
}

export function Comets({ engine }) {
  const refs = useRef([]);
  const tail = useMemo(tailGeometry, []);
  useEffect(() => () => tail.dispose(), [tail]);
  const n = engine.comets.length / COMET;
  useFrame(() => {
    const c = engine.comets;
    for (let i = 0; i < n; i++) {
      const g = refs.current[i];
      const o = i * COMET;
      g.visible = c[o + 4] > 0.5;
      if (!g.visible) continue;
      g.position.set(c[o], 0, c[o + 1]);
      g.rotation.y = Math.atan2(c[o + 2], c[o + 3]);
    }
  });
  return Array.from({ length: n }, (_, i) => (
    <group key={i} ref={(g) => (refs.current[i] = g)} visible={false}>
      <mesh>
        <icosahedronGeometry args={[0.17, 1]} />
        <meshStandardMaterial color="#dbe8ff" emissive="#6f8cff" emissiveIntensity={1.2} flatShading />
      </mesh>
      <mesh geometry={tail}>
        <meshBasicMaterial vertexColors transparent side={DoubleSide} depthWrite={false} blending={AdditiveBlending} />
      </mesh>
      <Glow color="#8fb0ff" scale={1.8} opacity={0.6} />
    </group>
  ));
}

// ── Beacon ──────────────────────────────────────────────────────────────

export function Beacon({ engine, motion }) {
  const group = useRef();
  const a = useRef();
  const b = useRef();
  useFrame(({ clock }) => {
    const { beacon } = engine;
    group.current.visible = Boolean(beacon.active);
    if (!beacon.active) return;
    group.current.position.set(beacon.x, 0, beacon.z);
    group.current.scale.setScalar(engine.phase === "orbit" && engine.aimTarget === -2 ? 1.25 : 1);
    if (!motion) return;
    const t = clock.elapsedTime;
    a.current.rotation.set(t * 0.9, t * 0.5, 0);
    b.current.rotation.set(Math.PI / 2 + Math.sin(t) * 0.4, t * -0.7, 0);
  });
  return (
    <group ref={group} visible={false}>
      <mesh>
        <octahedronGeometry args={[0.42, 0]} />
        <meshStandardMaterial color="#ffdc84" metalness={1} roughness={0.2} emissive="#e8c547" flatShading />
      </mesh>
      {[a, b].map((ref, i) => (
        <mesh key={i} ref={ref}>
          <torusGeometry args={[0.75 + i * 0.25, 0.022, 10, 72]} />
          <meshStandardMaterial color={BRASS} metalness={1} roughness={0.2} envMapIntensity={2} />
        </mesh>
      ))}
      <mesh position={[0, 3.5, 0]}>
        <cylinderGeometry args={[0.05, 0.3, 7, 24, 1, true]} />
        <meshBasicMaterial color="#e8c547" transparent opacity={0.16} depthWrite={false} blending={AdditiveBlending} />
      </mesh>
      <Glow color="#ffcf5a" scale={4.5} opacity={0.6} />
    </group>
  );
}
