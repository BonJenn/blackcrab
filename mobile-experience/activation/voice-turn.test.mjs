import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import * as jsx from "react/jsx-runtime";
import { createRoot } from "react-dom/client";
import ts from "typescript";
import { applyRecordedAdapter, digest } from "./generator.mjs";
import { canSubmitTranscript, createPauseDetector, keepRecording, spokenReply } from "./adapters/voicePolicy.ts";
import * as policy from "./adapters/voicePolicy.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url));
const registry = JSON.parse(read("./registry.json"));
const adapted = (path) => applyRecordedAdapter(
  read("../../vendor/t3-mobile/apps/mobile/" + path),
  registry.adapters.find((item) => item.path === path),
).toString();
function load(source, dependencies = {}) {
  const output = ts.transpileModule(source, { fileName: "voice.tsx", compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const exports = {};
  new Function("exports", "require", output)(exports, (id) => {
    assert.ok(id in dependencies, id);
    return dependencies[id];
  });
  return exports;
}

test("iOS signs up for audio and the actual settings and composer use registered adapters", () => {
  const config = JSON.parse(read("../../apps/mobile/app.json")).expo;
  assert.ok(config.ios.infoPlist.UIBackgroundModes.includes("audio"));
  assert.match(config.ios.infoPlist.NSMicrophoneUsageDescription, /background dictation/);
  assert.ok(JSON.parse(read("../../packages/live/expo-module.config.json")).apple.modules.includes("BlackcrabSpeechModule"));
  for (const name of ["VoiceTurn.tsx", "voiceRuntime.ts", "voicePolicy.ts"]) {
    const entry = registry.additions.find((r) => r.path === "src/features/voice-input/" + name);
    assert.equal(entry.sha256, digest(read(entry.template)));
  }
  assert.match(adapted("src/features/settings/SettingsVoiceRouteScreen.tsx"), /<VoiceSettings/);
  const composer = adapted("src/features/threads/ThreadComposer.tsx");
  assert.match(composer, /voiceTurn\.control/);
  assert.match(composer, /canSubmitTranscript\(voiceIntent, draftAtSend\)/);
  assert.match(composer, /onSent\(sent.value\)/);
  assert.match(composer, /props.voiceSendAllowed === true && !props.activeThreadBusy/);
  assert.match(adapted("src/features/voice-input/VoiceInputProvider.tsx"), /keepRecording\(Platform.OS/);
});

test("only opt-in iOS dictation in the recording phase can survive backgrounding", () => {
  for (const os of ["ios", "android"]) for (const allowed of [true, false])
    for (const phase of ["preparing", "recording", "transcribing", "idle", "error"]) {
      assert.equal(keepRecording(os, allowed, phase), os === "ios" && allowed && phase === "recording");
    }
});

test("a pause needs voiced samples then three seconds of continuous quiet; gaps never trigger it", () => {
  for (const gap of [false, true]) {
    const sample = createPauseDetector();
    for (let i = 0; i <= 3000; i += 100) assert.equal(sample(i, -80), false);
    for (let i = 3100; i <= 3800; i += 100) assert.equal(sample(i, -20), false);
    assert.equal(sample(gap ? 7200 : 3900, gap ? -70 : undefined), false);
    for (let i = 7300; i <= 10800; i += 100) assert.equal(sample(i, -70), false);
    for (let i = 10900; i <= 11500; i += 100) assert.equal(sample(i, -24), false);
    for (let i = 11600; i < 14500; i += 100) assert.equal(sample(i, -70), false);
    assert.equal(sample(14500, -70), true);
    assert.equal(sample(14600, -70), false);
  }
});

test("never send an edited, expired, cancelled, attached or command draft", () => {
  const request = new AbortController();
  const intent = { signal: request.signal, deadline: Date.now() + 5000, transcript: "Hello" };
  const draft = { text: "Hello", attachments: [] };
  assert.equal(canSubmitTranscript(intent, draft), true);
  assert.equal(canSubmitTranscript({ ...intent, deadline: Date.now() }, draft), false);
  assert.equal(canSubmitTranscript(intent, { ...draft, text: "edited" }), false);
  assert.equal(canSubmitTranscript(intent, { ...draft, attachments: [{}] }), false);
  assert.equal(canSubmitTranscript(intent, { ...draft, context: { records: [{}] } }), false);
  for (const text of ["  ", " /clear"]) {
    assert.equal(canSubmitTranscript({ ...intent, transcript: text }, { ...draft, text }), false);
  }
  request.abort();
  assert.equal(canSubmitTranscript(intent, draft), false);
});

test("read the final answer belonging to the sent message, excluding streams, history, URLs and code", () => {
  const run = { id: "run", userMessageId: "prompt", status: "running" };
  const message = { role: "assistant", runId: "run", text: "Hi [there](https://private.test) ```secret```", streaming: true };
  const projection = { runs: [run], messages: [{...message, text: "step"}, message, {...message, runId: "other", streaming: false}] };
  assert.equal(spokenReply(projection, "other"), null);
  assert.equal(spokenReply(projection, "prompt"), null);
  run.status = "completed";
  assert.equal(spokenReply(projection, "prompt"), null);
  message.streaming = false;
  assert.equal(spokenReply(projection, "prompt"), "Hi there Code omitted.");
  run.status = "cancelled";
  assert.equal(spokenReply(projection, "prompt"), "");
});

test("the shared microphone outranks narration and unrelated media stays foreground-only", async () => {
  const modes = [];
  const arbiter = load(adapted("src/lib/audioSession.ts"), {
    "expo-audio": {
      AudioModule: {}, setAudioModeAsync: async (mode) => modes.push(mode), setIsAudioActiveAsync: async () => {},
    },
  });
  let stopped = 0;
  const speech = arbiter.acquireAudioSession("speech", () => stopped++);
  assert.equal(await arbiter.activateAudioSession(speech), true);
  assert.equal(modes.at(-1).shouldPlayInBackground, true);
  const mic = arbiter.acquireAudioSession("recording");
  assert.equal(stopped, 1);
  assert.equal(await arbiter.activateAudioSession(mic, false, true), true);
  assert.equal(modes.at(-1).allowsBackgroundRecording, true);
  assert.equal(await arbiter.activateAudioSession(arbiter.acquireAudioSession("speech")), false);
  assert.equal(arbiter.isAudioSessionOwner(mic), true);
  await arbiter.releaseAudioSession(mic);
  const media = arbiter.acquireAudioSession("playback");
  await arbiter.activateAudioSession(media);
  assert.equal(modes.at(-1).shouldPlayInBackground, false);
  assert.equal(modes.at(-1).allowsBackgroundRecording, false);
});

test("one deliberate background turn sends once; manual stop and interruptions leave a draft", async (t) => {
  const dom = new JSDOM("<div id='root'></div>");
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.querySelector("#root"));
  t.after(() => {
    act(() => root.unmount());
    dom.window.close();
    delete globalThis.document;
    delete globalThis.window;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });
  let stop = 0, sends = 0, confirm, turn, interrupt;
  const prefs = { background: true, read: false };
  const session = { observers: new Set(), ownerKey: "owner", controller: {
    currentState: { phase: "recording" }, stop: () => { stop++; },
  } };
  const input = { session, thread: {}, owner: "owner", phase: "recording",
    empty: true, eligible: true, canSend: false, canRead: true, send: async () => { sends++; } };
  const { useVoiceTurn } = load(read("./adapters/VoiceTurn.tsx").toString(), {
    "react/jsx-runtime": jsx, "react": React,
    "react-native": { Pressable: "button", AppState: { currentState: "active" },
      Alert: { alert: (_title, _body, actions) => { confirm = actions[1].onPress; } } },
    "@react-navigation/native": { useIsFocused: () => true },
    "../../../../../owned-root-lifecycle.mjs": { managedRootLifecycle: {
      isManagedVisible: () => true, subscribeVisibility: () => () => {},
    } },
    "../../components/ui/AppText": { AppText: "span" },
    "../../state/atom-registry": {}, "../../state/threads": {},
    "../../state/use-composer-drafts": { getComposerDraftSnapshot: () => ({ text: "Hello", attachments: [] }) },
    "../settings/components/SettingsSection": {}, "../settings/components/SettingsSwitchRow": {},
    "./voicePolicy": policy, "./VoiceInputProvider": {},
    "./voiceRuntime": {
      beginCompletion: () => () => {},
      speech: { addListener: (_, cb) => { interrupt = cb; return { remove() {} }; } },
      voicePreferences: { get: () => prefs, subscribe: () => () => {} },
    },
  });
  function Test() { turn = useVoiceTurn(input); return null; }
  const update = (phase) => {
    input.phase = phase;
    session.controller.currentState.phase = phase;
    input.canSend = phase === "idle";
    act(() => root.render(React.createElement(Test)));
  };
  for (const mode of ["manual", "interrupted", "pause"]) {
    update("recording");
    act(() => turn.control.props.onPress());
    assert.equal(session.observers.size, 0);
    act(() => confirm());
    assert.equal(session.observers.size, 1);
    const [observer] = session.observers;
    if (mode === "interrupted") act(() => interrupt());
    if (mode !== "manual") {
      for (let i = 0; i <= 4000; i += 100) observer.sample(i, i <= 800 ? -15 : -62);
    }
    update("transcribing");
    act(() => observer.commit("Hello"));
    update("idle");
    update("idle");
    assert.equal(stop, mode === "pause" ? 1 : 0);
    assert.equal(sends, mode === "pause" ? 1 : 0);
    assert.equal(session.observers.size, 0);
  }
});

test("a selected environment can transcribe in the background, but a revoked grant cannot upload", async () => {
  const original = (path) => read("../../vendor/t3-mobile/apps/mobile/src/" + path).toString();
  const { createEnvironmentTranscriber } = load(original("features/voice-input/environmentTranscriber.ts"), {
    "@t3tools/client-runtime/voice-input": {
      VOICE_RECORDING_LIMIT_SECONDS: 300,
      throwIfVoiceTranscriptionAborted: (signal) => signal.throwIfAborted(),
      VoiceTranscriptionError: class extends Error { constructor(reason) { super(reason.message); } },
    },
  });
  const signal = new AbortController().signal;
  let connectedAndGranted = true;
  let uploads = 0;
  const make = () => createEnvironmentTranscriber({
    canSend: () => connectedAndGranted,
    prepare: async () => "en-US",
    decode: async () => new Uint8Array([1, 0, 2, 0]),
    upload: async (bytes) => { assert.equal(bytes.length, 8); uploads++; return "transcribed"; },
  }).prepare({ signal });
  const remote = await make();
  assert.equal(await remote.transcribe("file:///recording", { signal }), "transcribed");
  const pending = await make();
  connectedAndGranted = false;
  await assert.rejects(pending.transcribe("file:///recording", { signal }), /choice changed/);
  assert.equal(uploads, 1);
  const provider = adapted("src/features/voice-input/VoiceInputProvider.tsx");
  assert.equal(provider.match(/createVoiceRecordingPermission\(/g).length, 1);
  assert.match(provider, /endHandoff \?\?= beginForegroundHandoff/);
  assert.match(original("features/updates/app-updates.ts"), /if \(isForegroundHandoffActive\(\)\) return false/);
});

test("the spoken reply releases native ownership and its updater deferral on cancellation", async () => {
  const events = [];
  let started;
  const native = {
    addListener(name, handler) {
      assert.equal(name, "onVoiceStarted");
      started = handler;
      return { remove: () => events.push("removed") };
    },
    stop: async (id) => { events.push(["stop", id]); },
    speak: async (id, text) => { events.push(["speak", id, text]); return new Promise(() => {}); },
  };
  const runtime = load(read("./adapters/voiceRuntime.ts").toString(), {
    expo: { requireOptionalNativeModule: () => native },
    "react-native": { Platform: { OS: "ios" } },
    "../../lib/audioSession": {
      acquireAudioSession: (kind) => { events.push(kind); return "mine"; },
      releaseAudioSession: async (token) => { events.push(["release", token]); },
      activateAudioSession: async () => true,
      isAudioSessionOwner: (token) => token === "mine",
    },
    "../../lib/foreground-handoff": { beginForegroundHandoff: () => () => events.push("released") },
    "../../lib/uuid": { uuidv4: () => "speech-id" },
  });
  assert.deepEqual(runtime.voicePreferences.get(), { background: false, read: false });
  const stop = runtime.speakReply("Test", () => events.push("done"), () => events.push("started"));
  await Promise.resolve();
  started({ id: "someone-else" });
  assert.deepEqual(events, ["speech", ["speak", "speech-id", "Test"]]);
  started({ id: "speech-id" });
  stop();
  stop();
  started({ id: "speech-id" });
  assert.deepEqual(events, ["speech", ["speak", "speech-id", "Test"], "started", "released", "removed",
    ["stop", "speech-id"], ["release", "mine"], "done"]);
});
