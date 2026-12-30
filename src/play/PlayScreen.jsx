// /play — "Slingshot": the home-page orrery made playable. Rules live in game/README.md.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Helmet } from "react-helmet-async";
import { Link, useNavigate } from "react-router-dom";
import { projects, siteSettings } from "../generated/content.manifest.js";
import { useUniverseStore } from "../store/universeStore.js";
import { useCinematicAudio } from "../audio/useCinematicAudio.js";
import { useFocusTrap } from "../hooks/useFocusTrap.js";
import { MuteToggle } from "../hud/MuteToggle.jsx";
import { CanvasBoundary } from "../canvas/CanvasBoundary.jsx";
import { RINGS, layoutBodies } from "../canvas/orrery/model.js";
import { CustomCursor } from "../universe/CustomCursor.jsx";
import { createEngine } from "./engine.js";
import wasmUrl from "./engine.wasm?url";
import GameCanvas from "./GameCanvas.jsx";
import { callout, createHud } from "./hud.js";
import { sfx, unlock } from "./sfx.js";
import { BEST_KEY, formatTime, rankName, saveBest } from "./score.js";
import "../universe/HudChrome.css"; // MuteToggle's pill styles
import "./play.css";

const bySlug = Object.fromEntries(projects.map((p) => [p.slug, p]));
const WORLDS = layoutBodies(projects).map((b) => {
  const ring = RINGS.findIndex((r) => r.key === b.ring);
  return {
    slug: b.slug,
    angle: b.angle,
    ring,
    color: RINGS[ring].color,
    hardware: b.ring === "Hardware",
  };
});
// Listed the way the Work index lists them.
const ALL = [...projects].sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || (b.sortOrder ?? 0) - (a.sortOrder ?? 0));

const LOST_TEXT = ["Drifted out", "Into the sun", "Comet strike"];
const CARD_MS = 5200;

const hasWebGL = () => {
  try {
    return Boolean(document.createElement("canvas").getContext("webgl2"));
  } catch {
    return false;
  }
};

const readBest = () => {
  try {
    return JSON.parse(localStorage.getItem(BEST_KEY))?.score ?? null;
  } catch {
    return null;
  }
};

const newRun = (engine, auto) => {
  engine.reset({ bodies: WORLDS, seed: (Math.random() * 2 ** 32) >>> 0 });
  engine.autopilot = auto;
  engine.drain(() => {});
};

function useReducedMotion() {
  const [reduced, setReduced] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

function Meta() {
  const siteName = siteSettings?.siteTitle ?? "Anas Vhora — Portfolio";
  const base = (siteSettings?.siteUrl ?? "https://anasvhora.tech").replace(/\/$/, "");
  const image = `${base}/og/play.jpg`;
  const title = `Slingshot · ${siteName}`;
  const description =
    "A small orbital game in the portfolio's orrery: sling a brass probe from world to world and light every project.";
  const url = `${base}/play/`;
  return (
    <Helmet prioritizeSeoTags>
      <title>{title}</title>
      <meta name="description" content={description} />
      <link rel="canonical" href={url} />
      <meta property="og:type" content="website" />
      <meta property="og:title" content={title} />
      <meta property="og:description" content={description} />
      <meta property="og:url" content={url} />
      <meta property="og:image" content={image} />
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={title} />
      <meta name="twitter:description" content={description} />
      <meta name="twitter:image" content={image} />
    </Helmet>
  );
}

const CaseLink = ({ slug, children, ...rest }) => (
  <a href={`/work/${slug}`} target="_blank" rel="noopener" {...rest}>
    {children}
  </a>
);

function Card({ card, cardRef }) {
  const p = card.project;
  const thumb = p.thumb || p.image;
  return (
    // preventDefault: a click must not park focus on the link, or Space would stop launching
    <aside ref={cardRef} onMouseDown={(e) => e.preventDefault()} className="play-card" style={{ "--ring": card.color }} aria-label={`${p.name} lit`}>
      {thumb ? (
        <img
          className={`play-card__thumb${p.imageKind === "logo" ? " is-logo" : ""}`}
          src={thumb}
          alt=""
          draggable="false"
        />
      ) : null}
      <div className="play-card__body">
        <p className="play-card__meta">{[p.year, p.roles?.join(" / ")].filter(Boolean).join(" · ")}</p>
        <h2 className="play-card__name">{p.name}</h2>
        {p.tagline ? <p className="play-card__tagline">{p.tagline}</p> : null}
        <CaseLink slug={p.slug} className="play-card__link">
          Case study <span aria-hidden>→</span>
        </CaseLink>
      </div>
    </aside>
  );
}

function PauseDialog({ onResume, onRestart, onExit }) {
  const ref = useFocusTrap(true);
  return (
    <div className="play-veil">
      <div ref={ref} className="play-sheet play-sheet--pause" role="dialog" aria-modal="true" aria-labelledby="play-paused">
        <h2 id="play-paused" className="play-title play-title--small">Paused</h2>
        <button type="button" className="play-btn play-btn--primary" onClick={onResume}>Resume</button>
        <button type="button" className="play-btn" onClick={onRestart}>Restart</button>
        <button type="button" className="play-btn" onClick={onExit}>Exit to star map</button>
      </div>
    </div>
  );
}

function DoneDialog({ result, onAgain }) {
  const ref = useFocusTrap(true);
  const stats = [
    ["Time", formatTime(result.time)],
    ["Score", result.score],
    ["Launches", result.launches],
    ["Probes lost", result.losses],
    ["Best combo", `×${result.bestCombo}`],
  ];
  return (
    <div className="play-veil play-veil--done">
      <div ref={ref} className="play-sheet play-sheet--done" role="dialog" aria-modal="true" aria-labelledby="play-done">
        <p className="play-eyebrow">All worlds lit</p>
        {/* Takes the first focus, so a Space meant for the probe cannot hit "Play again". */}
        <h2 id="play-done" tabIndex={0} className="play-title play-title--small">{rankName(result)}</h2>
        <dl className="play-stats">
          {stats.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <p className="play-best">
          {result.record
            ? "A new personal best"
            : `Personal best ${result.best.score} in ${formatTime(result.best.time)}`}
        </p>
        <div className="play-row">
          <button type="button" className="play-btn play-btn--primary" onClick={onAgain}>Play again</button>
          <Link className="play-btn" to="/contact">Contact</Link>
          <Link className="play-btn" to="/">Star map</Link>
        </div>
        <h3 className="play-eyebrow">The worlds you lit</h3>
        <ul className="play-list">
          {ALL.map((p) => (
            <li key={p.slug}>
              <CaseLink slug={p.slug} style={{ "--ring": WORLDS.find((w) => w.slug === p.slug)?.color }}>
                <span>{p.name}</span>
                <span className="play-list__year">{p.year}</span>
              </CaseLink>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

const Unavailable = ({ text }) => (
  <div className="play play--message">
    <Meta />
    <div className="play-sheet">
      <h1 className="play-title play-title--small">Slingshot</h1>
      <p className="play-lede">{text}</p>
      <Link className="play-btn play-btn--primary" to="/work">Browse the work instead</Link>
      <Link className="play-link" to="/">Back to the star map</Link>
    </div>
  </div>
);

export default function PlayScreen() {
  const navigate = useNavigate();
  const tier = useUniverseStore((s) => s.qualityTier);
  useCinematicAudio(); // the ambient bed follows the mute button here too
  const reduced = useReducedMotion();
  const [webgl] = useState(hasWebGL);
  const [engine, setEngine] = useState(null);
  const [failed, setFailed] = useState(false);
  const [mode, setModeState] = useState("title");
  const [card, setCard] = useState(null);
  const [result, setResult] = useState(null);
  const [announce, setAnnounce] = useState("");
  const [best, setBest] = useState(readBest);

  const modeRef = useRef(mode);
  const hud = useRef(null);
  hud.current ??= { ...createHud(), colors: WORLDS.map((w) => w.color) };
  const cardId = useRef(0);
  const finishing = useRef(0);

  // The canvas reads the ref, so it changes in the same tick as the engine does.
  const setMode = useCallback((m) => {
    modeRef.current = m;
    setModeState(m);
  }, []);

  useEffect(() => {
    let live = true;
    createEngine(wasmUrl).then(
      (e) => {
        if (!live) return;
        newRun(e, true);
        if (import.meta.env.DEV || location.search.includes("play-test")) window.__PLAY__ = { engine: e };
        setEngine(e);
      },
      (err) => {
        console.warn("Slingshot failed to load:", err);
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
      clearTimeout(finishing.current);
      delete window.__PLAY__;
    };
  }, []);

  const start = useCallback(() => {
    if (!engine) return;
    unlock();
    clearTimeout(finishing.current);
    finishing.current = 0;
    newRun(engine, false);
    sfx.reset();
    hud.current.pulsed = false;
    for (const p of hud.current.pops) p.until = 1; // expires on the next frame
    setCard(null);
    setResult(null);
    setAnnounce("Probe in orbit. Press Space, click or tap to let go.");
    document.activeElement?.blur?.();
    setMode("playing");
  }, [engine, setMode]);

  const pause = useCallback(() => {
    if (modeRef.current === "playing" && !finishing.current) setMode("paused");
  }, [setMode]);
  const resume = useCallback(() => {
    document.activeElement?.blur?.();
    setMode("playing");
  }, [setMode]);
  const exit = useCallback(() => navigate("/"), [navigate]);

  const onEvent = useCallback(
    (type, index, x, z, value) => {
      if (modeRef.current === "title") {
        // The attract run finished: start another, outside this drain loop.
        if (type === "done") setTimeout(() => modeRef.current === "title" && newRun(engine, true), 2500);
        return;
      }
      const h = hud.current;
      if (type === "launch") sfx.launch();
      else if (type === "pulse") sfx.pulse();
      else if (type === "dust") sfx.dust();
      else if (type === "light") {
        const world = WORLDS[index];
        const project = bySlug[world.slug];
        const { combo, lit, total } = engine.stats;
        sfx.light(combo);
        callout(h, `+${value}`, x, z);
        setCard({ id: ++cardId.current, project, color: world.color });
        setAnnounce(`${project.name} lit. ${lit} of ${total} worlds.`);
      } else if (type === "sundive") callout(h, "Sun dive +50", x, z);
      else if (type === "longshot") callout(h, "Long shot +50", x, z);
      else if (type === "lost") {
        sfx.lost();
        callout(h, LOST_TEXT[value] ?? "Probe lost", x, z);
        setAnnounce(`${LOST_TEXT[value] ?? "Probe lost"}. Probe lost.`);
      } else if (type === "beacon") {
        setAnnounce("All worlds lit. A beacon has opened beyond the last ring. Reach it to finish.");
        callout(h, "Beacon open", x, z);
      } else if (type === "done") {
        sfx.finale();
        const { score, bestCombo, launches, losses } = engine.stats;
        const run = { time: engine.time, score, bestCombo, launches, losses };
        const saved = saveBest(run);
        setBest(saved.best.score);
        setCard(null);
        setAnnounce(`Finished in ${formatTime(run.time)} with ${score} points. Rank: ${rankName(run)}.`);
        finishing.current = setTimeout(() => {
          finishing.current = 0;
          setResult({ ...run, ...saved });
          setMode("done");
        }, 1500); // let the finale land before the sheet covers it
      }
    },
    [engine, setMode],
  );

  useEffect(() => {
    if (!card || mode === "paused") return undefined;
    const id = setTimeout(() => setCard(null), CARD_MS);
    return () => clearTimeout(id);
  }, [card, mode]);

  useEffect(() => {
    const onKey = (e) => {
      unlock();
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "Escape" || e.key === "p" || e.key === "P") {
        if (e.repeat) return;
        if (modeRef.current === "playing") pause();
        else if (modeRef.current === "paused") resume();
        return;
      }
      if (e.key !== " " && e.key !== "Enter") return;
      if (e.target.closest?.("a, button, input, textarea, select")) return; // the control handles it
      const m = modeRef.current;
      if (m !== "playing" && m !== "title") return;
      e.preventDefault();
      if (e.repeat) return;
      if (m === "title") start();
      else engine?.tap();
    };
    const onHide = () => document.hidden && pause();
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("blur", pause);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("blur", pause);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [engine, start, pause, resume]);

  const onPointerDown = (e) => {
    if (modeRef.current !== "playing" || !e.isPrimary || e.button !== 0) return;
    e.preventDefault();
    engine?.tap();
  };

  const refs = useMemo(() => {
    const h = hud.current;
    const at = (key) => (el) => (h[key] = el);
    return {
      score: at("score"),
      combo: at("combo"),
      lit: at("lit"),
      time: at("time"),
      map: at("map"),
      hint: at("hint"),
      card: at("card"),
      pop: [0, 1, 2, 3].map((i) => (el) => el && (h.pops[i] = { ...h.pops[i], el })),
      arrow: [0, 1].map((i) => (el) => el && (h.arrows[i] = el)),
    };
  }, []);

  if (!webgl) return <Unavailable text="Slingshot needs WebGL, which this browser or device has switched off." />;
  if (failed) return <Unavailable text="The game engine could not load. Check your connection and reload." />;

  const inRun = mode === "playing" || mode === "paused";

  return (
    <main className={`play play--${mode}`}>
      <Meta />
      <CustomCursor />
      <div className="play__stage" onPointerDown={onPointerDown} aria-hidden>
        {engine ? (
          <CanvasBoundary fallback={<p className="play-lede play__crash">The 3D view stopped. Reload to try again.</p>}>
            <GameCanvas
              engine={engine}
              worlds={WORLDS}
              tier={tier}
              motion={!reduced}
              mode={modeRef}
              hud={hud}
              onEvent={onEvent}
            />
          </CanvasBoundary>
        ) : null}
      </div>

      {/* Always mounted so per-frame refs stay valid; hidden outside a run. */}
      <div className="play-hud" hidden={!inRun}>
        <dl className="play-meter">
          <div className="play-meter__score"><dt>Score</dt><dd ref={refs.score}>0</dd></div>
          <div><dt>Combo</dt><dd ref={refs.combo}>×1</dd></div>
          <div><dt>Worlds</dt><dd ref={refs.lit}>1/{WORLDS.length}</dd></div>
          <div><dt>Time</dt><dd ref={refs.time}>0:00</dd></div>
        </dl>
        {/* preventDefault keeps mouse clicks from parking focus here, so Space still launches. */}
        <div className="play-tools" onMouseDown={(e) => e.preventDefault()}>
          <button type="button" className="play-tool" onClick={pause} aria-label="Pause (P)">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden><path d="M7 5h3.4v14H7zM13.6 5H17v14h-3.4z" /></svg>
          </button>
          <MuteToggle />
          <button type="button" className="play-tool" onClick={exit} aria-label="Exit to star map">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </div>
        <canvas ref={refs.map} className="play-map" width="300" height="300" aria-label="Map of the orrery" role="img" />
        <p ref={refs.hint} className="play-hint" />
        {card ? <Card key={card.id} card={card} cardRef={refs.card} /> : null}
      </div>

      <div className="play-fx" aria-hidden>
        {refs.pop.map((ref, i) => (
          <div key={i} className="play-pop" ref={ref} />
        ))}
        {refs.arrow.map((ref, i) => (
          <svg key={i} ref={ref} className="play-arrow" viewBox="-8 -8 16 16" width="16" height="16">
            <path d="M-3-6 4 0-3 6" fill="none" stroke="currentColor" strokeWidth="1.8" />
          </svg>
        ))}
      </div>

      {mode === "title" ? (
        <div className="play-intro">
          <p className="play-eyebrow">The orrery, playable</p>
          <h1 className="play-title">Slingshot</h1>
          <p className="play-lede">
            Sling a brass probe from world to world and light all {WORLDS.length} projects in the orrery.
          </p>
          <button type="button" className="play-btn play-btn--primary play-btn--launch" onClick={start} disabled={!engine}>
            {engine ? "Launch" : "Warming up"}
          </button>
          <p className="play-howto">
            <kbd>Space</kbd> click or tap when the dots reach a world. Once more in flight for a pulse.
          </p>
          <p className="play-intro__foot">
            <Link className="play-link" to="/">← Back to the star map</Link>
            {best != null ? <span>Best {best}</span> : null}
          </p>
        </div>
      ) : null}
      {mode === "paused" ? <PauseDialog onResume={resume} onRestart={start} onExit={exit} /> : null}
      {mode === "done" && result ? <DoneDialog result={result} onAgain={start} /> : null}

      <div className="sr-only" aria-live="polite">{announce}</div>
    </main>
  );
}
