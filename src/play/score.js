// End-of-run naming, time formatting and the personal best kept in localStorage.
export const BEST_KEY = "slingshot_best";

export const formatTime = (s) => {
  const t = Math.floor(s);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

export function rankName({ losses, bestCombo }) {
  if (losses === 0 && bestCombo >= 5) return "Astronomer Royal";
  if (losses <= 2) return "Master of the Orrery";
  if (losses <= 6) return "Navigator";
  return "Stargazer";
}

// Higher score wins; equal score, faster run.
export const beats = (run, best) =>
  !best || run.score > best.score || (run.score === best.score && run.time < best.time);

export function saveBest(run, storage = globalThis.localStorage) {
  let best = null;
  try {
    best = JSON.parse(storage.getItem(BEST_KEY));
    if (typeof best?.score !== "number" || typeof best?.time !== "number") best = null;
  } catch {
    best = null;
  }
  const record = beats(run, best);
  if (record) {
    best = { score: run.score, time: run.time };
    try {
      storage.setItem(BEST_KEY, JSON.stringify(best));
    } catch {
      /* private mode: the run still shows */
    }
  }
  return { best, record };
}
