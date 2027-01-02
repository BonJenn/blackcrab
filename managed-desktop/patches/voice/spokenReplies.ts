/** Only a completed run observed in progress can trigger automatic playback.
 * Hydration, history pagination and reconnects must not read old conversations. */
export function createReplyGate() {
  let pending: string | null = null;
  let consumed: string | null = null;
  return (run: { runId: string; status: string } | null, finalText: () => string | null) => {
    if (!run || run.runId === consumed) {
      pending = null;
      return null;
    }
    if (run.status === "running" || run.status === "starting") {
      pending = run.runId;
      return null;
    }
    if (run.status === "waiting" && pending === run.runId) return null;
    if (run.status !== "completed" || pending !== run.runId) {
      pending = null;
      return null;
    }
    const answer = finalText();
    if (!answer?.trim()) return null;
    pending = null;
    consumed = run.runId;
    return answer;
  };
}

// Avoid reading fenced source, link destinations and long inline data aloud.
// Short utterances also avoid platform length limits and make Stop responsive.
export function speechChunks(markdown: string) {
  const prose = markdown
    .replace(
      /^(?: {0,3})(?:```|~~~)[^\n]*\n[\s\S]*?(?:^ {0,3}(?:```|~~~).*?$|(?![\s\S]))/gm,
      " Code block omitted. ",
    )
    .replace(/!?(?:\[([^\]\n]+)\])\([^\n)]*\)/g, "$1")
    .replace(/(?:https?:\/\/|data:)\S+/gi, " link ")
    .replace(/^\s*(?:#{1,6}|[-*>]+)\s+/gm, "")
    .replace(/[`*]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const chunks: string[] = [];
  let remaining = prose.slice(0, 12000);
  while (remaining.length > 230) {
    const prefix = remaining.slice(0, 230);
    const sentence = Math.max(
      prefix.lastIndexOf(". "),
      prefix.lastIndexOf("? "),
      prefix.lastIndexOf("! "),
    );
    let end = sentence > 70 ? sentence + 1 : prefix.lastIndexOf(" ");
    if (end <= 0) end = /[\uD800-\uDBFF]$/.test(prefix) ? 229 : 230;
    chunks.push(remaining.slice(0, end));
    remaining = remaining.slice(end).trimStart();
  }
  if (remaining) chunks.push(remaining);
  if (prose.length > 12000) chunks.push("Open the reply for the remaining text.");
  return chunks;
}

type Playback = { owner: string; id: string };
type Snapshot = { enabled: string | null; playback: Playback | null; recording: boolean };
const listeners = new Set<() => void>();
let current: Snapshot = { enabled: null, playback: null, recording: false };
function update(change: Partial<Snapshot>) {
  current = { ...current, ...change };
  listeners.forEach((listener) => listener());
}
export function subscribeVoice(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const voiceSnapshot = () => current;
let release: (() => void) | undefined;
export function stopSpeaking(owner?: string) {
  if (!current.playback || (owner && current.playback.owner !== owner)) return;
  const cancel = release;
  release = undefined;
  update({ playback: null });
  cancel?.();
}
export function disableReplies(owner: string) {
  stopSpeaking(owner);
  if (current.enabled === owner) update({ enabled: null });
}
export function toggleReplies(owner: string) {
  stopSpeaking();
  update({ enabled: current.enabled === owner ? null : owner });
}
let captures = 0;
export function beginVoiceCapture() {
  stopSpeaking();
  if (++captures === 1) update({ recording: true });
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--captures === 0) update({ recording: false });
  };
}

/** Never send a private conversation to an online speech service. */
export function readReply(
  owner: string,
  id: string,
  text: string,
  onError: (reason: string) => void,
) {
  if (current.recording) return;
  stopSpeaking();
  const chunks = speechChunks(text);
  if (!chunks.length) return;
  const playback = { owner, id };
  update({ playback });
  const fail = (message: string) => {
    if (current.playback !== playback) return;
    disableReplies(owner);
    onError(message);
  };
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
    fail("Speech playback is unavailable on this device.");
    return;
  }
  const engine = window.speechSynthesis;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let utterance: SpeechSynthesisUtterance | null = null;
  const cleanup = () => {
    clearTimeout(waiting);
    engine.removeEventListener("voiceschanged", start);
  };
  release = () => {
    cleanup();
    if (utterance) engine.cancel();
    utterance = null;
  };
  function start() {
    if (current.playback !== playback || utterance) return;
    const voices = engine.getVoices().filter((v) => v.localService);
    const language = navigator.language.toLowerCase();
    const voice =
      voices.find((v) => v.lang.toLowerCase() === language) ??
      voices.find((v) => v.lang.toLowerCase().split("-")[0] === language.split("-")[0]) ??
      voices.find((v) => v.default) ??
      voices[0];
    if (!voice) return;
    cleanup();
    function next() {
      if (current.playback !== playback) return;
      const chunk = chunks.shift();
      if (!chunk) {
        release = undefined;
        update({ playback: null });
        return;
      }
      const part = new SpeechSynthesisUtterance(chunk);
      utterance = part;
      part.voice = voice!;
      part.lang = voice!.lang;
      part.onend = () => {
        if (utterance === part) next();
      };
      part.onerror = () => {
        if (utterance === part) fail("Couldn’t play the reply. Check your system speech settings.");
      };
      try {
        engine.speak(part);
      } catch {
        fail("Speech playback is unavailable on this device.");
      }
    }
    next();
  }
  engine.addEventListener("voiceschanged", start);
  waiting = setTimeout(() => fail("Install a local system voice to read replies aloud."), 2500);
  start();
}
