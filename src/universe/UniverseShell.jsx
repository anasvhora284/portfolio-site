import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Helmet } from "react-helmet-async";
import { useLocation, useNavigate } from "react-router-dom";
import { projects, siteSettings } from "../generated/content.manifest.js";
import { setDiveOrigin, starScreen, useUniverseStore } from "../store/universeStore.js";
import {
  useCinematicAudio,
  playDoorOpen,
  playDoorClose,
} from "../audio/useCinematicAudio.js";
import { CanvasBoundary } from "../canvas/CanvasBoundary.jsx";
import { BootSequence } from "./BootSequence.jsx";
import { CustomCursor } from "./CustomCursor.jsx";
import { HudChrome } from "./HudChrome.jsx";
import { HeroOverlay } from "./HeroOverlay.jsx";
import { ScreenReaderNav } from "./ScreenReaderNav.jsx";
import { CaseStudyScreen } from "./CaseStudyScreen.jsx";
import { WorkIndex } from "./WorkIndex.jsx";
import { AboutScreen } from "./AboutScreen.jsx";
import { ContactScreen } from "./ContactScreen.jsx";
import "./UniverseShell.css";

const LazyCanvas = lazy(() => import("../canvas/UniverseCanvas.jsx"));
const loadOrrery = () => import("../canvas/orrery/OrreryCanvas.jsx");
const LazyOrrery = lazy(loadOrrery);

export default function UniverseShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const bootPhase = useUniverseStore((s) => s.bootPhase);
  const panel = useUniverseStore((s) => s.panel);
  const targetSlug = useUniverseStore((s) => s.targetSlug);

  const tier = useUniverseStore((s) => s.qualityTier);
  /** Deep links: keep the Orrery chunk off the panel's first paint until idle. */
  const [orreryAllowed, setOrreryAllowed] = useState(() => location.pathname === "/");
  useEffect(() => {
    if (orreryAllowed) return undefined;
    if (window.requestIdleCallback) {
      const id = window.requestIdleCallback(() => setOrreryAllowed(true));
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(() => setOrreryAllowed(true), 1500);
    return () => window.clearTimeout(id);
  }, [orreryAllowed]);

  // Start the chunk during boot (not after) once the deep-link deferral allows it.
  useEffect(() => {
    if (tier !== "lite" && orreryAllowed) loadOrrery();
  }, [tier, orreryAllowed]);

  const { playWarp } = useCinematicAudio();

  /**
   * Panel transitions → door sounds. Store `panel` changes from:
   *   null → 'project'|'about'|'contact'  : door slides open
   *   anything → null                     : door slides closed
   *   'about' → 'project' etc.            : treat as close+open
   */
  const prevPanelRef = useRef(panel);
  useEffect(() => {
    const prev = prevPanelRef.current;
    if (prev === panel) return;
    if (prev && !panel) playDoorClose();
    else if (!prev && panel) playDoorOpen();
    else if (prev && panel) {
      playDoorClose();
      window.setTimeout(() => playDoorOpen(), 260);
    }
    prevPanelRef.current = panel;
  }, [panel]);

  /**
   * Every project is reachable via scroll / arrows / click — not just featured ones.
   * (The "4th/6th/8th node unreachable by keyboard" bug was because they weren't featured.)
   */
  const navProjects = useMemo(
    () =>
      [...projects].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)),
    [],
  );
  const featIndex = useRef(0);
  const wheelAccumRef = useRef(0);
  const wheelLockRef = useRef(false);
  const touchYRef = useRef(0);
  const touchAccumRef = useRef(0);
  const touchLockRef = useRef(false);

  useEffect(() => {
    useUniverseStore.getState().setFocusedSlug(navProjects[0]?.slug ?? null);
  }, [navProjects]);

  const advanceFocus = useCallback(
    (dir, options = {}) => {
      const playNavSound = Boolean(options.playNavSound);
      const st = useUniverseStore.getState();
      if (st.panel || navProjects.length < 2) return false;
      featIndex.current =
        (featIndex.current + dir + navProjects.length) % navProjects.length;
      const slug = navProjects[featIndex.current]?.slug;
      if (!slug) return false;
      st.setFocusedSlug(slug);
      if (playNavSound) playWarp();
      return true;
    },
    [navProjects, playWarp],
  );

  const dockHeroOnMobile = useCallback(() => {
    if (!window.matchMedia("(max-width: 720px)").matches) return;
    const st = useUniverseStore.getState();
    if (st.heroDocked) return;
    st.setHeroDocked(true);
  }, []);

  const syncRoute = useCallback(() => {
    const path = location.pathname;
    const st = useUniverseStore.getState();

    const m = path.match(/^\/work\/([^/]+)\/?$/);
    if (m) {
      st.setPanel("project", m[1]);
      st.setFocusedSlug(m[1]);
      return;
    }
    if (path === "/work" || path === "/work/") {
      st.setPanel("index", null);
      return;
    }
    if (path === "/about") {
      st.setPanel("about", null);
      return;
    }
    if (path === "/contact") {
      st.setPanel("contact", null);
      return;
    }
    st.closePanel();
  }, [location.pathname]);

  useEffect(() => {
    syncRoute();
  }, [syncRoute]);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 720px)");
    const syncHeroDock = () => {
      useUniverseStore.getState().setHeroDocked(mq.matches);
    };
    syncHeroDock();
    mq.addEventListener("change", syncHeroDock);
    return () => mq.removeEventListener("change", syncHeroDock);
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const st = useUniverseStore.getState();
      const t = e.target;
      const typing = t?.matches?.('input, textarea, select, [contenteditable="true"]');
      if (e.key === "Escape") {
        if (typing) {
          t.blur();
          return;
        }
        if (st.panel) {
          st.closePanel();
          navigate("/");
        }
        return;
      }
      if (typing) return;
      const fwd = e.key === "ArrowRight" || (!st.panel && e.key === "ArrowDown");
      const back = e.key === "ArrowLeft" || (!st.panel && e.key === "ArrowUp");
      if (!fwd && !back) return;
      const dir = fwd ? 1 : -1;
      if (!st.panel) {
        if (advanceFocus(dir, { playNavSound: true })) e.preventDefault();
        return;
      }
      if (st.panel !== "project") return;
      const cur = navProjects.findIndex((p) => p.slug === st.targetSlug);
      if (cur < 0 || navProjects.length < 2) return;
      const idx = (cur + dir + navProjects.length) % navProjects.length;
      e.preventDefault();
      setDiveOrigin(window.innerWidth / 2, window.innerHeight / 2);
      featIndex.current = idx;
      navigate(`/work/${navProjects[idx].slug}`);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [advanceFocus, navigate, navProjects]);

  useEffect(() => {
    const onWheel = (e) => {
      const st = useUniverseStore.getState();
      if (st.panel || navProjects.length < 2) return;
      e.preventDefault();
      wheelAccumRef.current += e.deltaY;
      if (wheelLockRef.current) return;
      if (Math.abs(wheelAccumRef.current) < 40) return;
      const dir = Math.sign(wheelAccumRef.current);
      wheelAccumRef.current = 0;
      wheelLockRef.current = true;
      setTimeout(() => {
        wheelLockRef.current = false;
      }, 360);
      if (advanceFocus(dir)) dockHeroOnMobile();
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => window.removeEventListener("wheel", onWheel);
  }, [advanceFocus, dockHeroOnMobile, navProjects.length]);

  useEffect(() => {
    const onTouchStart = (e) => {
      if (!e.touches?.length) return;
      touchYRef.current = e.touches[0].clientY;
      touchAccumRef.current = 0;
    };
    const onTouchMove = (e) => {
      const st = useUniverseStore.getState();
      if (st.panel || navProjects.length < 2 || !e.touches?.length) return;
      const y = e.touches[0].clientY;
      const delta = touchYRef.current - y;
      touchYRef.current = y;
      touchAccumRef.current += delta;
      if (touchLockRef.current) return;
      if (Math.abs(touchAccumRef.current) < 28) return;
      const dir = Math.sign(touchAccumRef.current);
      touchAccumRef.current = 0;
      touchLockRef.current = true;
      setTimeout(() => {
        touchLockRef.current = false;
      }, 360);
      if (advanceFocus(dir)) {
        dockHeroOnMobile();
        e.preventDefault();
      }
    };
    const onTouchEnd = () => {
      touchAccumRef.current = 0;
    };
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("touchcancel", onTouchEnd, { passive: true });
    return () => {
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [advanceFocus, dockHeroOnMobile, navProjects.length]);

  useEffect(() => {
    let raf = 0;
    let nx = 0;
    let ny = 0;
    const onMove = (e) => {
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      nx = (e.clientX / w) * 2 - 1;
      ny = -((e.clientY / h) * 2 - 1);
      if (!raf) {
        raf = requestAnimationFrame(() => {
          useUniverseStore.getState().setPointer(nx, ny);
          raf = 0;
        });
      }
    };
    const onLeave = () => useUniverseStore.getState().setPointer(0, 0);
    /** Phones: tilt drives the same parallax the mouse does on desktop.
     *  (Android fires this freely; iOS would need a permission prompt — skipped.) */
    const onTilt = (e) => {
      if (e.gamma == null || e.beta == null) return;
      const clamp = (v) => Math.max(-1, Math.min(1, v));
      nx = clamp(e.gamma / 25);
      ny = clamp((45 - e.beta) / 25);
      if (!raf) {
        raf = requestAnimationFrame(() => {
          useUniverseStore.getState().setPointer(nx, ny);
          raf = 0;
        });
      }
    };
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    window.addEventListener("mousemove", onMove, { passive: true });
    window.addEventListener("mouseleave", onLeave);
    if (coarse) window.addEventListener("deviceorientation", onTilt, { passive: true });
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseleave", onLeave);
      window.removeEventListener("deviceorientation", onTilt);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  /** Magnetic buttons: anything with [data-magnetic] leans toward the cursor. */
  useEffect(() => {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return undefined;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return undefined;
    let active = null;
    const release = () => {
      if (active) active.style.transform = "";
      active = null;
    };
    const onMove = (e) => {
      const el = e.target instanceof Element ? e.target.closest("[data-magnetic]") : null;
      if (el !== active) release();
      if (!el) return;
      active = el;
      const r = el.getBoundingClientRect();
      const dx = (e.clientX - (r.left + r.width / 2)) * 0.28;
      const dy = (e.clientY - (r.top + r.height / 2)) * 0.36;
      el.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("blur", release);
      release();
    };
  }, []);

  /**
   * Canvas click → just set the active/focused node and play warp.
   * Opening the full project panel is a separate action (NOW VIEWING card).
   */
  const onStarSelect = useCallback(
    (slug, options = {}) => {
      const open = Boolean(options?.open);
      const st = useUniverseStore.getState();
      if (open) {
        st.setFocusedSlug(slug);
        const idx = navProjects.findIndex((p) => p.slug === slug);
        if (idx >= 0) featIndex.current = idx;
        navigate(`/work/${slug}`);
        return;
      }
      if (st.focusedSlug === slug) {
        navigate(`/work/${slug}`);
        return;
      }
      st.setFocusedSlug(slug);
      const idx = navProjects.findIndex((p) => p.slug === slug);
      if (idx >= 0) featIndex.current = idx;
    },
    [navProjects, navigate],
  );

  const closeAll = useCallback(() => {
    useUniverseStore.getState().closePanel();
    navigate("/");
  }, [navigate]);

  const activeProject = useMemo(() => {
    if (panel !== "project" || !targetSlug) return null;
    return projects.find((p) => p.slug === targetSlug) ?? null;
  }, [panel, targetSlug]);

  /** Route-aware metadata — titles, descriptions, OG + Twitter tags, canonical. */
  const meta = useMemo(() => {
    const siteName = siteSettings?.siteTitle ?? "Anas Vhora — Portfolio";
    const baseUrl = (siteSettings?.siteUrl ?? "https://anasvhora.tech").replace(/\/$/, "");
    const ogRel = siteSettings?.ogImage ?? "/og-image.png";
    const ogImage = ogRel.startsWith("http") ? ogRel : `${baseUrl}${ogRel}`;
    const defaultDesc = siteSettings?.defaultMetaDescription ?? "";

    if (activeProject) {
      const desc =
        activeProject.tagline || activeProject.description?.slice(0, 180) || defaultDesc;
      return {
        title: `${activeProject.name} · ${siteName}`,
        description: desc,
        url: `${baseUrl}/work/${activeProject.slug}/`,
        image: ogImage,
        type: "article",
      };
    }
    if (panel === "index") {
      return {
        title: `Work · ${siteName}`,
        description:
          "Every project by Anas Vhora — Android tools, Odoo apps, web products and hardware builds.",
        url: `${baseUrl}/work/`,
        image: ogImage,
        type: "website",
      };
    }
    if (panel === "about") {
      return {
        title: `About · ${siteName}`,
        description:
          "About Anas Vhora — background, experience timeline, and the stack he works in.",
        url: `${baseUrl}/about/`,
        image: ogImage,
        type: "profile",
      };
    }
    if (panel === "contact") {
      return {
        title: `Contact · ${siteName}`,
        description:
          "Email, profiles and a direct message form to reach Anas Vhora.",
        url: `${baseUrl}/contact/`,
        image: ogImage,
        type: "website",
      };
    }
    return {
      title: `${siteName} · Full-stack & Odoo Developer`,
      description: defaultDesc,
      url: `${baseUrl}/`,
      image: ogImage,
      type: "website",
    };
  }, [activeProject, panel]);

  return (
    <div className="universe-root">
      <Helmet prioritizeSeoTags>
        <title>{meta.title}</title>
        <meta name="description" content={meta.description} />
        <link rel="canonical" href={meta.url} />
        <meta property="og:type" content={meta.type} />
        <meta property="og:title" content={meta.title} />
        <meta property="og:description" content={meta.description} />
        <meta property="og:url" content={meta.url} />
        <meta property="og:image" content={meta.image} />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={meta.title} />
        <meta name="twitter:description" content={meta.description} />
        <meta name="twitter:image" content={meta.image} />
      </Helmet>
      <CustomCursor />
      <BootSequence />
      {bootPhase === "ready" ? (
        <>
          <div
            className={`universe-canvas-wrap${panel === "project" ? " is-diving" : ""}`}
            style={
              panel === "project" && starScreen.x != null
                ? { "--dive-x": `${starScreen.x}px`, "--dive-y": `${starScreen.y}px` }
                : undefined
            }
          >
            <Suspense fallback={<div className="universe-canvas-fallback" aria-hidden />}>
              {tier === "lite" ? (
                <LazyCanvas projects={projects} onStarSelect={onStarSelect} />
              ) : orreryAllowed ? (
                <CanvasBoundary
                  fallback={<LazyCanvas projects={projects} onStarSelect={onStarSelect} />}
                >
                  <LazyOrrery projects={projects} onStarSelect={onStarSelect} />
                </CanvasBoundary>
              ) : null}
            </Suspense>
            <div className="universe-depth-overlay" aria-hidden />
          </div>
          <HeroOverlay />
          <HudChrome />
          {panel === "project" && activeProject ? (
            <CaseStudyScreen key={activeProject.slug} project={activeProject} onClose={closeAll} />
          ) : null}
          {panel === "index" ? <WorkIndex onClose={closeAll} /> : null}
          {panel === "about" ? <AboutScreen onClose={closeAll} /> : null}
          {panel === "contact" ? <ContactScreen onClose={closeAll} /> : null}
        </>
      ) : null}
      <ScreenReaderNav />
    </div>
  );
}
