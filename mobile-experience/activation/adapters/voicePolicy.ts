// A background transition before the native recorder has actually started must
// still abort permission/model setup. Never start a microphone from suspension.
export function keepRecording(platform: string, enabled: boolean, phase: string) {
  return platform === "ios" && enabled && phase === "recording";
}

// Measure the audio clock, not JS timer ticks. A missed interval or missing
// meter isn't evidence of silence. Require speech after arming this one turn.
export function createPauseDetector() {
  let previous = -1;
  let voiced = 0;
  let quiet = 0;
  let fired = false;
  return (duration: number, db: number | undefined): boolean => {
    if (fired) return false;
    const elapsed = duration - previous;
    const gap = previous < 0 || elapsed <= 0 || elapsed > 500 || !Number.isFinite(duration);
    previous = duration;
    if (gap || db === undefined || !Number.isFinite(db)) {
      voiced = quiet = 0;
      return false;
    }
    if (db >= -36) {
      voiced += elapsed;
      quiet = 0;
    } else if (db <= -44) {
      quiet += elapsed;
      if (voiced < 480 && quiet >= 500) voiced = 0;
    } else {
      quiet = 0;
    }
    fired = voiced >= 480 && quiet >= 3_000;
    return fired;
  };
}

export type VoiceIntent = {
  readonly signal: AbortSignal;
  readonly transcript: string;
  readonly deadline: number;
};

export function canSubmitTranscript(
  intent: VoiceIntent,
  current: {
    readonly text: string;
    readonly attachments: readonly unknown[];
    readonly context?: { readonly records: readonly unknown[] };
  },
) {
  if (intent.signal.aborted || Date.now() >= intent.deadline) return false;
  const expected = intent.transcript;
  const text = expected.trim();
  return text.length > 0 && !text.startsWith("/") &&
    current.text === expected && current.attachments.length === 0 &&
    (current.context?.records.length ?? 0) === 0;
}

type Projection = {
  readonly runs: readonly { id: string; userMessageId: string; status: string }[];
  readonly messages: readonly {
    role: string; runId: string | null; text: string; streaming: boolean;
  }[];
};

// Subscribe only for a specific, acknowledged submission. A completion from a
// neighbouring thread, previous turn, tool or partial stream cannot speak.
export function spokenReply(projection: Projection, userMessageId: string): string | null {
  const run = projection.runs.find((r) => r.userMessageId === userMessageId);
  if (!run) return null;
  if (["interrupted", "failed", "cancelled", "rolled_back"].includes(run.status)) return "";
  if (run.status !== "completed") return null;
  const message = projection.messages.findLast((m) => m.runId === run.id && m.role === "assistant");
  if (!message || message.streaming) return null;
  const text = message.text
    .replace(/```[\s\S]*?(?:```|$)/gu, " Code omitted. ")
    .replace(/\[([^\]]+)\]\([^)]+\)/gu, "$1")
    .replace(/https?:\/\/\S+/gu, " Link omitted. ")
    .replace(/[*_`#>~]/gu, "")
    .replace(/\s+/gu, " ").trim();
  return text.length > 3800 ? text.slice(0, 3750) + "… Open the thread for the rest." : text;
}
