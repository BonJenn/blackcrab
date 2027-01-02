// Shared, offline artwork for the desktop and native thread lists.
// Only these fixed palette entries ever reach the SVG renderer.
const shells: Record<string, readonly [string, string, string]> = {
  Coral: ["#ff7467", "#db3f50", "#ffb198"],
  Tangerine: ["#ff9945", "#e55b2e", "#ffd28a"],
  Honey: ["#ffd357", "#ed9525", "#fff29a"],
  Mint: ["#55dbb2", "#159e8b", "#aeffdc"],
  Sky: ["#64c6ff", "#3878de", "#b6edff"],
  Violet: ["#b899ff", "#8156da", "#e2cfff"],
  Rose: ["#ff94cb", "#dc4891", "#ffd0e6"],
  Pebble: ["#a5b5c9", "#63718b", "#dee9f6"],
};
export const colors: readonly string[] = Object.keys(shells);
export const faces: readonly string[] = ["Sunny", "Wink", "Dreamy", "Curious", "Starry", "Scout"];

export type CrabPrefs = {
  enabled: boolean;
  projects: Record<string, string>;
  agents: Record<string, { color?: string; face?: string }>;
};
export const projectKey = (env: string, project: string) => JSON.stringify([env, project]);
export const threadKey = (env: string, thread: string) => JSON.stringify([env, thread]);

export function parsePrefs(raw: string | null): CrabPrefs {
  const prefs: CrabPrefs = { enabled: true, projects: {}, agents: {} };
  if (!raw) return prefs;
  try {
    const value = JSON.parse(raw);
    prefs.enabled = value?.enabled !== false;
    for (const [key, color] of Object.entries(value?.projects ?? {})) {
      if (key.startsWith("[") && typeof color === "string" && colors.includes(color))
        prefs.projects[key] = color;
    }
    for (const [key, choice] of Object.entries(value?.agents ?? {})) {
      if (!key.startsWith("[") || !choice || typeof choice !== "object") continue;
      const valid: CrabPrefs["agents"][string] = {};
      if ("color" in choice && typeof choice.color === "string" && colors.includes(choice.color))
        valid.color = choice.color;
      if ("face" in choice && typeof choice.face === "string" && faces.includes(choice.face))
        valid.face = choice.face;
      if (valid.color || valid.face) prefs.agents[key] = valid;
    }
  } catch {
    /* A corrupt preference must never block the thread list. */
  }
  return prefs;
}

function pick(key: string, options: readonly string[]) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return options[(h >>> 0) % options.length]!;
}

export function resolveCrab(env: string, project: string, thread: string, prefs: CrabPrefs) {
  const p = projectKey(env, project),
    t = threadKey(env, thread);
  const agent = prefs.agents[t];
  return {
    color: agent?.color ?? prefs.projects[p] ?? pick(p, colors),
    face: agent?.face ?? pick(t, faces),
  };
}

// Thread lists already subscribe to these flags. Never open the transcript or start a
// clock per row. A missing shell (or an icon in the picker) keeps its normal expression.
export type CrabActivity = {
  readonly runtime?: { status: string; activeRunId?: string | null } | null;
  readonly latestRun?: { status: string; runId?: string; turnEnded?: boolean } | null;
  readonly hasPendingApprovals?: boolean;
  readonly hasPendingUserInput?: boolean;
  readonly pendingSubagentRequest?: string | null;
  readonly pendingGuestMessageCount?: number;
  readonly blockedOnThreadWait?: boolean;
  readonly hasActionableProposedPlan?: boolean;
  readonly settledOverride?: string | null;
};
export type CrabPose = "still" | "dance" | "think" | "relax" | "sleep";

export function crabPose(thread: CrabActivity, waitingOnWork = false): CrabPose {
  const { runtime, latestRun } = thread;
  if (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.pendingSubagentRequest ||
    (thread.pendingGuestMessageCount ?? 0) > 0
  )
    return "still";
  const status = runtime?.status ?? latestRun?.status;
  if (status === "running") {
    if (latestRun?.turnEnded && latestRun.runId === runtime?.activeRunId) return "relax";
    return thread.blockedOnThreadWait ? "think" : "dance";
  }
  if (
    status === "queued" ||
    status === "preparing" ||
    status === "starting" ||
    status === "waiting"
  )
    return "think";
  if (thread.hasActionableProposedPlan || status === "failed" || status === "interrupted")
    return "still";
  if (thread.settledOverride === "settled") return "sleep";
  if (status === "idle") return waitingOnWork ? "think" : "sleep";
  if (status === "completed") return "relax";
  return runtime === null && latestRun === null ? "sleep" : "still";
}

const ink = "#252038";
const memo = new Map<string, string>();
export function crabSvg(color: string, face: string, pose: CrabPose = "still"): string {
  const tone = colors.includes(color) ? color : "Coral";
  const mood = faces.includes(face) ? face : "Sunny";
  const asleep = pose === "sleep";
  const lowered = asleep || pose === "relax";
  const id = tone + mood + (asleep ? "asleep" : lowered ? "resting" : "up");
  const hit = memo.get(id);
  if (hit) return hit;
  const [base, shade, light] = shells[tone]!;
  const claw = `<path d="M17 33Q7 34 9 23" stroke-width="7"/><path d="M17 33Q7 34 9 23" stroke="${base}" stroke-width="3"/>
    <path fill="${base}" d="M9 26C-1 24 0 12 5 9Q7 8 8 11L11 16 14 10Q15 8 17 10C23 16 19 27 9 26Z"/>
    <path fill="${shade}" stroke="none" d="M4 19Q10 26 18 18C17 26 6 27 4 19Z"/>
    <path stroke="${light}" d="M5 14L5 16"/>`;
  const arms = lowered ? `<g transform="translate(0 7)">${claw}</g>` : claw;
  const legs = `<path d="M19 34Q9 32 4 40M22 40Q10 40 9 47M26 43Q16 46 17 51" stroke-width="6"/>
    <path d="M19 34Q9 32 4 40M22 40Q10 40 9 47M26 43Q16 46 17 51" stroke="${base}" stroke-width="2.5"/>`;
  function eye(x: number, left: boolean) {
    const closed = asleep || mood === "Dreamy" || (mood === "Wink" && !left);
    const pupil = mood === "Curious" ? 2 : mood === "Scout" ? (left ? 1 : -1) : 0;
    return (
      `<g transform="translate(${x} ${mood === "Curious" && left ? 18 : 20})">
      <circle r="10" fill="${base}"/><circle r="7.6" fill="#fffdf4" stroke="none"/>` +
      (closed
        ? `<path d="${asleep || mood === "Dreamy" ? "M-4 0Q0 5 4 0" : "M-4 2Q0 -4 4 2"}" stroke-width="2.6"/>`
        : `<g transform="translate(${pupil} 0)"><ellipse rx="5.3" ry="6.3" fill="${ink}" stroke="none"/>` +
          (mood === "Starry"
            ? '<path fill="#fff4a6" stroke="none" d="M0 -5L1.6 -1.6 5 0 1.6 1.6 0 5 -1.6 1.6 -5 0 -1.6 -1.6Z"/>'
            : '<circle cx="-1.6" cy="-2.3" r="1.8" fill="white" stroke="none"/>') +
          "</g>") +
      (!asleep && mood === "Scout"
        ? `<path d="${left ? "M-5 -7L5 -4" : "M5 -7L-5 -4"}" stroke-width="3.5"/>`
        : "") +
      "</g>"
    );
  }
  const mouth =
    asleep || mood === "Curious"
      ? '<ellipse cx="32" cy="36" rx="2.8" ry="3.4" fill="#252038" stroke="none"/>'
      : mood === "Sunny" || mood === "Starry"
        ? '<path fill="#58263a" d="M26 33Q32 35 38 33C37 43 27 43 26 33Z"/><path stroke="#ff9392" d="M30 38Q32 37 34 38"/>'
        : '<path stroke-width="2.6" d="M27 34Q32 40 37 34"/>';
  const snooze = asleep
    ? `<path stroke="${ink}" stroke-width="4.5" d="M47 4H55L47 12H55"/><path stroke="${light}" stroke-width="2" d="M47 4H55L47 12H55"/>`
    : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 56" fill="none" stroke="${ink}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">
    ${arms}${legs}<g transform="translate(64 0) scale(-1 1)">${arms}${legs}</g>
    <path fill="${base}" d="M11 34C11 24 18 19 32 19S53 24 53 34C53 45 45 48 32 48S11 45 11 34Z"/>
    <path fill="${shade}" stroke="none" d="M13 36Q15 43 32 43T51 36Q50 47 32 47T13 36Z"/>
    ${eye(22, true)}${eye(42, false)}
    <path d="M17 34H21M43 34H47" stroke="${light}" stroke-width="3.3"/>${mouth}${snooze}</svg>`;
  memo.set(id, svg);
  return svg;
}
