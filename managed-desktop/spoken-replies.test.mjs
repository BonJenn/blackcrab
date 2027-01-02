import test from "node:test";
import assert from "node:assert/strict";
import {
  createReplyGate,
  speechChunks,
  voiceSnapshot,
  beginVoiceCapture,
  toggleReplies,
  readReply,
  disableReplies,
  stopSpeaking,
} from "./patches/voice/spokenReplies.ts";

test("read only the completed run we observed, never a stale, partial or failed turn", () => {
  const gate = createReplyGate();
  const tick = (status, runId = "one", text = "answer") => gate({ status, runId }, () => text);
  assert.equal(tick("completed"), null);
  assert.equal(tick("running"), null);
  assert.equal(tick("failed"), null);
  assert.equal(tick("completed"), null);
  assert.equal(tick("running"), null);
  assert.equal(tick("completed", "two"), null);
  assert.equal(tick("completed", "one"), null);
  assert.equal(tick("starting", "two"), null);
  assert.equal(tick("running", "two"), null);
  assert.equal(tick("waiting", "two"), null);
  assert.equal(tick("completed", "two", null), null);
  assert.equal(tick("completed", "two"), "answer");
  assert.equal(tick("completed", "two"), null);
  assert.equal(tick("running", "two"), null);
  assert.equal(tick("completed", "two"), null);
});

test("speech omits fenced code and URL destinations and chunks long replies", () => {
  const lines = [
    "## Done",
    "See [results](https://internal.invalid/secret).",
    "~~~sh",
    "sensitive",
    "~~~",
    "\u{1F980}".repeat(600),
    "\u0060\u0060\u0060",
    "more code",
  ];
  const spoken = speechChunks(lines.join("\n"));
  assert.ok(spoken.length > 4);
  assert.ok(spoken.every((s) => s.length <= 230 && s.isWellFormed()));
  assert.match(spoken.join(" "), /Done See results/);
  assert.doesNotMatch(spoken.join(" "), /sensitive|invalid|secret|more code/);
});

test("recording preempts playback and stale utterances cannot restart it", (t) => {
  const engine = new EventTarget();
  const spoken = [];
  let cancels = 0;
  engine.getVoices = () => [
    { localService: false, default: true, lang: navigator.language },
    { localService: true, lang: "en-US" },
  ];
  engine.speak = (part) => spoken.push(part);
  engine.cancel = () => cancels++;
  globalThis.window = { speechSynthesis: engine, SpeechSynthesisUtterance: class {} };
  globalThis.SpeechSynthesisUtterance = class {
    constructor(text) {
      this.text = text;
    }
  };
  t.after(() => {
    disableReplies("A");
    delete globalThis.window;
    delete globalThis.SpeechSynthesisUtterance;
  });
  const say = () => readReply("A", "reply", "First sentence. ".repeat(42), assert.fail);
  toggleReplies("A");
  say();
  assert.equal(spoken.length, 1);
  assert.equal(spoken[0].voice.localService, true);
  const end = beginVoiceCapture(),
    endSecond = beginVoiceCapture();
  assert.equal(cancels, 1);
  spoken[0].onend();
  end();
  end();
  say();
  assert.equal(spoken.length, 1);
  endSecond();
  say();
  assert.equal(spoken.length, 2);
  spoken[0].onerror();
  assert.equal(voiceSnapshot().playback.id, "reply");
  spoken[1].onend();
  assert.equal(spoken.length, 3);
  stopSpeaking("B");
  assert.equal(cancels, 1);
  disableReplies("A");
  assert.equal(cancels, 2);
  assert.deepEqual(voiceSnapshot(), { playback: null, enabled: null, recording: false });
});
