# Slingshot: the orrery, playable

`/play` turns the home-page orrery into a one-button game. You fly a small brass probe that orbits a
project-planet. Tap to let go, fall through the sun's gravity, and get caught by another world. Each new
world lights up and shows its project. Light all of them and a beacon opens past the last ring; reach it to finish.

The simulation is written in [Blood](https://github.com/anomalyco/blood) and compiled to a small
WebAssembly module with no host imports. React and three.js only draw what it reports.

- `game/engine.blood`: the whole simulation. Tests in `game/engine_tests.blood`.
- `src/play/engine.wasm`: the built module, **committed**, because Netlify has no Blood compiler.
- `src/play/engine.js`: the only JS that knows the memory layout.
- `src/play/engine.test.js`: runs the real wasm in Node, including an autopilot that finishes the game.

```sh
curl -fsSL https://blood-lang.org/install.sh | sh   # Blood 0.0.27
npm run game:test    # Blood unit tests
npm run game:build   # rebuild src/play/engine.wasm after editing engine.blood
npm test             # includes the wasm tests
```

## Rules

World units, on the x/z plane, sun at the origin.

| Thing | Value |
|---|---|
| Ring radii (Web, Odoo, Mobile, Hardware) | 4.6, 7.0, 9.4, 11.8 |
| Ring drift, rad/s | +0.10, -0.075, +0.06, -0.045 |
| World radius / orbit radius / capture radius | 0.42 / 0.92 / 1.12 |
| Orbit speed / launch speed | 2.6 / 5.2 u/s along the tangent, plus the world's own velocity |
| Aim assist | a launch may bend up to 12 degrees to reach an unlit world or the beacon; the preview shows the bent path |
| Sun | radius 1.25 (touching it loses the probe), pull `mu / max(r, 1.6)^2`, mu about 9 |
| Edge | r > 16.5 loses the probe; so does a flight longer than 7 s |
| Start | orbiting the first world of the Web ring, already lit |
| Pulse | one per flight: a tap in flight pushes toward the nearest world within 5 units, refilled on capture |
| Lost probe | 1.1 s pause, back to the last world, combo resets; never a game over |
| Comets | none until 6 worlds are lit, then 1, 2 at 10, 3 at 14; crossing chords of the system; touching one loses the probe |
| Stardust | 40 motes in the gaps between rings, 10 points each |
| Capture | a new world: 100 x combo; combo +1 (max 5) per new world without a loss; +50 "sun dive" if the flight passed within 3.2 of the sun; +50 "long shot" if it covered more than 7 units |
| Revisiting a lit world | no points, combo unchanged |
| Aim preview | the real integrator run ahead against moving worlds; 2.4 s long, shrinking to 1.4 s as worlds are lit |
| Finale | all lit: beacon at r = 14, drifting slowly; catching it completes the game, +500 |

Fixed step of 1/120 s. The same seed and the same taps give the same run.

## `engine.js` contract

```js
const engine = await createEngine(source)      // source: URL string/Response (browser) or BufferSource (Node)
engine.reset({ bodies: [{ ring, angle }], seed })  // ring: 0..3 (index in RINGS), angle: radians; up to 32 bodies
engine.update(dt)        // seconds; clamps to 0.1, runs fixed steps, then refreshes the aim preview
engine.tap()             // launch when orbiting, pulse when flying, ignored otherwise
engine.autopilot = true  // engine plays itself (title screen and tests)

// Live reads; no allocation in the per-frame path
engine.phase             // "orbit" | "fly" | "lost" | "done"
engine.time              // seconds of play since reset (frozen when done)
engine.ship              // { x, z, vx, vz, host, pulse }   host: body index, -1 in flight; pulse: boolean
engine.stats             // { score, combo, bestCombo, lit, total, launches, losses, dust }
engine.ringAngle(i)      // current rotation of ring i
engine.bodies            // Float32Array, stride BODY: x, z, lit (0/1), age (seconds since lit), ring
engine.dust              // Float32Array, stride DUST: x, z, alive
engine.comets            // Float32Array, stride COMET: x, z, vx, vz, active
engine.particles         // Float32Array, stride PARTICLE: x, y, z, life (1..0), hue (ring 0..3, 4 = gold, 5 = white)
engine.aim               // Float32Array of x, z pairs; engine.aimCount pairs are valid
engine.aimTarget         // body index the current preview would be caught by, -1 for none, -2 for the beacon
engine.beacon            // { active, x, z }
engine.drain(fn)         // fn(type, index, x, z, value) for each event since the last drain
```

Constants exported beside it: `BODY = 5`, `DUST = 3`, `COMET = 5`, `PARTICLE = 5`, `RING_RADII`, `WORLD_R`,
`ORBIT_R`, `CAPTURE_R`, `EDGE_R`.

Events: `launch`(host), `pulse`, `light`(body, value = points), `visit`(body), `sundive`, `longshot`, `dust`(index),
`lost`(value 0 = drifted out, 1 = sun, 2 = comet), `respawn`(body), `beacon`, `done`.

Bodies move with their ring: position = (cos(a), sin(a)) * radius with a = angle + ringAngle.
