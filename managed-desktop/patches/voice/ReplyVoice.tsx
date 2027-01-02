import { use, useEffect, useRef, useSyncExternalStore } from "react";
import { useNavigate } from "@tanstack/react-router";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { MicIcon, Volume2Icon, VolumeXIcon, SquareIcon } from "lucide-react";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { toastManager } from "../ui/toast";
import { BackgroundThreadContext } from "../chat/backgroundThread";
import type { TimelineEntry } from "../../session-logic";
import {
  createReplyGate,
  subscribeVoice,
  voiceSnapshot,
  toggleReplies,
  disableReplies,
  readReply,
  stopSpeaking,
} from "./spokenReplies";

const error = (description: string) =>
  toastManager.add({ type: "error", title: "Read aloud", description });

function VoiceButton({
  label,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            aria-pressed={active}
            className={
              active ? "shrink-0 bg-primary/10 text-primary" : "shrink-0 text-muted-foreground"
            }
            onPointerDown={(event) => event.preventDefault()}
            disabled={disabled}
            onClick={onClick}
          >
            {children}
          </Button>
        }
      />
      <TooltipPopup side="top">{label}</TooltipPopup>
    </Tooltip>
  );
}

export function VoiceSetupButton() {
  const navigate = useNavigate();
  return (
    <VoiceButton
      label="Set up voice input"
      onClick={() =>
        void navigate({ to: "/settings/voice", hash: "voice-transcription-destination" })
      }
    >
      <MicIcon />
    </VoiceButton>
  );
}

export function ReplyControls({ thread }: { thread: ScopedThreadRef }) {
  const owner = scopedThreadKey(thread);
  const { enabled, playback } = useSyncExternalStore(subscribeVoice, voiceSnapshot);
  const active = enabled === owner;
  if (playback?.owner === owner)
    return (
      <VoiceButton label="Stop reading aloud" onClick={() => stopSpeaking(owner)}>
        <SquareIcon className="fill-current" />
      </VoiceButton>
    );
  return (
    <VoiceButton
      label={active ? "Turn off spoken replies" : "Read new replies aloud in this thread"}
      active={active}
      onClick={() => toggleReplies(owner)}
    >
      {active ? <Volume2Icon /> : <VolumeXIcon />}
    </VoiceButton>
  );
}

export function ReadMessage({
  thread,
  id,
  text,
}: {
  thread: ScopedThreadRef;
  id: string;
  text: string;
}) {
  const owner = scopedThreadKey(thread);
  const { playback, recording } = useSyncExternalStore(subscribeVoice, voiceSnapshot);
  const playing = playback?.owner === owner && playback.id === id;
  return (
    <VoiceButton
      label={playing ? "Stop reading this reply" : "Read this reply aloud"}
      disabled={recording}
      onClick={() => (playing ? stopSpeaking(owner) : readReply(owner, id, text, error))}
    >
      {playing ? <SquareIcon className="fill-current" /> : <Volume2Icon />}
    </VoiceButton>
  );
}

export function useSpokenReplies(
  owner: string | null,
  run: { runId: string; status: string } | null,
  entries: readonly TimelineEntry[],
  ready: boolean,
) {
  const background = use(BackgroundThreadContext);
  const enabled = useSyncExternalStore(subscribeVoice, () => voiceSnapshot().enabled);
  const gate = useRef(createReplyGate());
  useEffect(() => {
    if (!owner || background) return;
    const leave = () => disableReplies(owner);
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [owner, background]);
  useEffect(() => {
    if (!ready || !owner || background || enabled !== owner) {
      gate.current = createReplyGate();
      return;
    }
    let id = "";
    const answer = gate.current(run, () => {
      const row = entries.findLast(
        (entry) =>
          entry.kind === "message" &&
          entry.message.role === "assistant" &&
          entry.message.runId === run?.runId,
      );
      if (row?.kind !== "message" || row.message.streaming) return null;
      id = row.message.id;
      return row.message.text;
    });
    if (answer && !voiceSnapshot().playback && !document.hidden)
      readReply(owner, id, answer, error);
  }, [owner, background, enabled, entries, ready, run]);
}
