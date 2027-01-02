import { useIsFocused } from "@react-navigation/native";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Alert, AppState, Pressable } from "react-native";
import type { MessageId, ScopedThreadRef } from "@t3tools/contracts";
import { managedRootLifecycle } from "../../../../../owned-root-lifecycle.mjs";
import { AppText as Text } from "../../components/ui/AppText";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadDetails } from "../../state/threads";
import { getComposerDraftSnapshot } from "../../state/use-composer-drafts";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import { useGlobalVoiceInput } from "./VoiceInputProvider";
import type { VoiceInputSession } from "./voiceInputSession";
import { beginCompletion, speakReply, speech, voicePreferences } from "./voiceRuntime";
import { type VoiceIntent, canSubmitTranscript, createPauseDetector, spokenReply } from "./voicePolicy";

export function VoiceSettings() {
  const prefs = useSyncExternalStore(voicePreferences.subscribe, voicePreferences.get);
  const { isBusy } = useGlobalVoiceInput();
  if (!speech) return null;
  return (
    <SettingsSection title="Voice conversations" footer="Both options reset when the app restarts. Your transcription destination below also applies to background recordings.">
      <SettingsSwitchRow icon="mic" label="Background dictation"
        subtitle="Start with the mic, then switch apps or lock the screen. Return to finish or cancel. Stops after five minutes. In an empty thread composer, you can also choose Send after pause."
        disabled={isBusy} value={prefs.background} onValueChange={(background) => voicePreferences.update({ background })} />
      <SettingsSwitchRow icon="headphones" label="Read replies aloud"
        subtitle="Speak new replies to messages you send in the open thread. Others may hear them, even in silent mode. Longer replies may have to wait until you return."
        value={prefs.read} onValueChange={(read) => voicePreferences.update({ read })} />
    </SettingsSection>
  );
}

function listenForReply(ref: ScopedThreadRef, messageId: MessageId, update: (status: "waiting" | "speaking" | null) => void) {
  let ended = false;
  let stopSpeech: (() => void) | undefined;
  const atom = environmentThreadDetails.threadAtom(ref);
  function cancel() {
    if (ended) return;
    ended = true;
    unsubscribe();
    finishTask();
    clearTimeout(timeout);
    stopSpeech?.();
    update(null);
  }
  function check() {
    if (ended || stopSpeech) return;
    const thread = appAtomRegistry.get(atom);
    if (!thread) return;
    const text = spokenReply(thread.projection, messageId);
    if (text === null) return;
    if (!text || !voicePreferences.get().read || !managedRootLifecycle.isManagedVisible()) {
      cancel();
      return;
    }
    unsubscribe();
    clearTimeout(timeout);
    update("speaking");
    // Keep the finite UIKit task until AVSpeechSynthesizer really starts.
    // Dispatching a JS promise alone does not keep iOS awake for audio setup.
    stopSpeech = speakReply(text, cancel, finishTask);
  }
  const finishTask = beginCompletion(() => {
    if (AppState.currentState !== "active") cancel();
  });
  const timeout = setTimeout(cancel, 5 * 60_000);
  const unsubscribe = appAtomRegistry.subscribe(atom, check);
  update("waiting");
  check();
  return cancel;
}

type TurnInput = {
  session: VoiceInputSession;
  thread: ScopedThreadRef;
  owner: string;
  phase: string;
  empty: boolean;
  eligible: boolean;
  canSend: boolean;
  canRead: boolean;
  send: (intent: VoiceIntent) => Promise<void>;
};

export function useVoiceTurn(input: TurnInput) {
  const prefs = useSyncExternalStore(voicePreferences.subscribe, voicePreferences.get);
  const focused = useIsFocused();
  const visible = useSyncExternalStore(managedRootLifecycle.subscribeVisibility, managedRootLifecycle.isManagedVisible);
  const active = focused && visible && !!speech;
  const [reply, setReply] = useState<"waiting" | "speaking" | null>(null);
  const cancelReply = useRef<(() => void) | null>(null);
  const [armed, setArmed] = useState(false);
  const [pending, setPending] = useState<VoiceIntent | null>(null);
  const turn = useRef<AbortController | null>(null);
  const { owner, session, phase } = input;
  const mayArm = active && prefs.background && input.eligible;
  const mayRead = active && prefs.read && input.canRead;
  const generation = useRef(0);
  const clear = () => {
    turn.current?.abort();
    turn.current = null;
    setPending(null);
    setArmed(false);
  };

  useLayoutEffect(() => {
    if (!active) return;
    const reset = () => {
      generation.current++;
      clear();
      cancelReply.current?.();
    };
    const subscription = speech?.addListener("onVoiceInterrupted", reset);
    return () => { subscription?.remove(); reset(); };
  }, [active, owner]);
  useLayoutEffect(() => {
    if (!mayRead || phase === "preparing" || phase === "recording") {
      generation.current++;
      cancelReply.current?.();
    }
  }, [mayRead, phase]);
  useLayoutEffect(() => {
    if (!mayArm || phase === "error" || phase === "preparing") clear();
  }, [mayArm, phase]);
  useLayoutEffect(() => {
    if (!armed || !mayArm || !turn.current) return;
    const request = turn.current;
    const detect = createPauseDetector();
    let deadline = 0;
    const listener = {
      sample(duration: number, db: number | undefined) {
        if (request.signal.aborted || session.ownerKey !== owner || !detect(duration, db)) return;
        if (!voicePreferences.get().background || !managedRootLifecycle.isManagedVisible()) return;
        deadline = Date.now() + 25_000;
        const finish = beginCompletion(clear);
        request.signal.addEventListener("abort", finish, { once: true });
        void session.controller.stop();
      },
      commit(transcript: string) {
        if (deadline > Date.now() && !request.signal.aborted && session.ownerKey === owner) {
          setPending({ signal: request.signal, transcript, deadline });
        }
      },
    };
    session.observers.add(listener);
    return () => { session.observers.delete(listener); };
  }, [armed, mayArm, owner, session]);
  useLayoutEffect(() => {
    if (!armed || phase !== "idle") return;
    setArmed(false);
    setPending(null);
    if (!pending || pending.signal.aborted || !mayArm || !input.canSend ||
        !canSubmitTranscript(pending, getComposerDraftSnapshot(owner))) {
      clear();
      return;
    }
    const request = turn.current;
    void input.send(pending).finally(() => request?.abort()).catch(() => {});
  }, [armed, pending, phase, mayArm, input.canSend, input.send, owner]);

  // Arm for a single empty draft. No timeout, recorder stop, permission change,
  // interruption, manual checkmark or cancelled transcription can initiate send.
  const arm = () => {
    const epoch = generation.current;
    Alert.alert("Send after a pause?", "After you speak, three seconds of quiet will send this dictation to the agent, even while locked. Nearby voices can be included. Applies to this recording only.", [
      { text: "Cancel", style: "cancel" },
      { text: "Send after pause", onPress: () => {
        if (epoch !== generation.current || session.ownerKey !== owner ||
            session.controller.currentState.phase !== "recording" || AppState.currentState !== "active") return;
        clear();
        turn.current = new AbortController();
        setArmed(true);
      } },
    ]);
  };
  const beginReply = () => {
    const epoch = ++generation.current;
    cancelReply.current?.();
    return (id: MessageId) => {
      if (!mayRead || generation.current !== epoch || !voicePreferences.get().read) return;
      cancelReply.current = listenForReply(input.thread, id, setReply);
    };
  };
  const label = reply ? (reply === "speaking" ? "Stop reading" : "Cancel spoken reply")
    : armed ? "Send after pause is on · Cancel"
    : mayArm && input.empty && phase === "recording" ? "Send after pause" : null;
  const control = label ? (
    <Pressable accessibilityRole="button" className="min-h-11 justify-center self-center px-3"
      onPress={reply ? () => cancelReply.current?.() : armed ? clear : arm}>
      <Text className="font-t3-medium text-sm text-primary">{label}</Text>
    </Pressable>
  ) : null;
  // Recheck the live approval/queue snapshot after the native editor flush.
  // A spoken prompt must never answer or decline an approval.
  const canDispatch = () => {
    if (!mayArm || !voicePreferences.get().background || !managedRootLifecycle.isManagedVisible()) return false;
    const pendingRequests = appAtomRegistry.get(environmentThreadDetails.pendingRequestsAtom(input.thread));
    return !!pendingRequests && pendingRequests.approvals.length === 0 &&
      pendingRequests.userInputs.length === 0 &&
      appAtomRegistry.get(environmentThreadDetails.queuedCountAtom(input.thread)) === 0;
  };
  return { control, beginReply, canDispatch };
}
