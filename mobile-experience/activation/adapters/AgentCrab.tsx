import { createAsyncStorage } from "@react-native-async-storage/async-storage";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { memo, useSyncExternalStore } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SvgXml } from "react-native-svg";

import { AppText as Text } from "../../components/ui/AppText";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { cn } from "../../lib/cn";
import { useNavigationThreadShells, useProjects } from "../../state/entities";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import { colors, crabSvg, faces, projectKey, resolveCrab, threadKey } from "./crab";
import { createCrabPreferences, resolveRowCrab, type ProjectArtwork } from "./crabPreferences";

const store = createCrabPreferences(createAsyncStorage("blackcrabIcons"));
function usePreferences() {
  return useSyncExternalStore(store.subscribe, store.snapshot);
}

type Thread = Pick<EnvironmentThreadShell, "environmentId" | "projectId" | "id">;

export const CrabArt = memo(function CrabArt(props: {
  readonly color: string;
  readonly face: string;
  readonly size: number;
}) {
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <SvgXml xml={crabSvg(props.color, props.face)} width={props.size} height={props.size * 7 / 8} />
    </View>
  );
});

export function useAgentCrab(thread: Thread, project?: ProjectArtwork | null) {
  const { prefs, state } = usePreferences();
  return state === "loading" || state === "read-error" ? null : resolveRowCrab(thread, prefs, project);
}

export function AgentCrabIcon({ thread, size }: { readonly thread: Thread; readonly size: number }) {
  const icon = useAgentCrab(thread);
  return icon && <CrabArt {...icon} size={size} />;
}

export function AgentCrabSettings() {
  const { prefs, state } = usePreferences();
  return (
    <SettingsSection title="Agent icons" footer="Touch and hold a thread to choose its expression and colors. Saved on this device.">
      <SettingsSwitchRow
        icon="face.smiling"
        label="Show agent crabs"
        value={prefs.enabled}
        disabled={state === "loading" || state === "read-error"}
        onValueChange={(value) => void store.edit({ field: "enabled", value })}
      />
      {state === "read-error" ? (
        <Pressable accessibilityRole="button" className="min-h-12 justify-center px-4"
          onPress={() => void store.load()}>
          <Text className="text-sm text-primary">Couldn’t load agent icons. Tap to retry.</Text>
        </Pressable>
      ) : state === "write-error" ? (
        <Text accessibilityRole="alert" className="px-4 pb-3 text-sm text-danger-foreground">
          Couldn’t save your choice. Try again.
        </Text>
      ) : null}
    </SettingsSection>
  );
}

type Choice = "face" | "color" | "project";
function Options(props: {
  readonly label: string;
  readonly field: Choice;
  readonly selected: string | undefined;
  readonly thread: Thread;
  readonly inherited: string;
  readonly face: string;
  readonly color: string;
}) {
  const { field, selected, thread } = props;
  const options = field === "face" ? faces : colors;
  return (
    <View className="gap-2">
      <Text accessibilityRole="header" className="text-base font-t3-medium">{props.label}</Text>
      <View className="flex-row flex-wrap gap-2" accessibilityRole="radiogroup">
        {[null, ...options].map((choice) => {
          const text = choice ?? (field === "color" ? "Project" : "Auto");
          const active = choice === (selected ?? null);
          const value = choice ?? props.inherited;
          return (
            <Pressable key={text} accessibilityRole="radio"
              accessibilityLabel={`${props.label}, ${text}${choice ? "" : ", " + value}`}
              accessibilityState={{ checked: active }}
              onPress={() => void store.edit({ target: thread, field, value: choice })}
              className={cn(
                "min-w-20 items-center gap-1 rounded-xl border px-2 py-2 active:opacity-70",
                active ? "border-primary bg-primary/10" : "border-border bg-card",
              )}>
              <CrabArt size={36} color={field === "face" ? props.color : value}
                face={field === "face" ? value : props.face} />
              <Text className={cn("text-xs", active && "font-t3-medium text-primary")}>
                {active ? "✓ " : ""}{text}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function AgentCrabSheet({ route }: StaticScreenProps<{
  readonly environmentId: string;
  readonly threadId: string;
}>) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { prefs, state } = usePreferences();
  const { environmentId, threadId } = route.params;
  const thread = useNavigationThreadShells().find((item) =>
    item.environmentId === environmentId && item.id === threadId);
  const project = useProjects().find((item) =>
    item.environmentId === environmentId && item.id === thread?.projectId);
  const agent = prefs.agents[threadKey(environmentId, threadId)];
  const projectColor = thread && prefs.projects[projectKey(environmentId, thread.projectId)];
  const automatic = resolveCrab(environmentId, thread?.projectId ?? "", threadId, {
    ...prefs, agents: {}, projects: {},
  });
  const icon = resolveCrab(environmentId, thread?.projectId ?? "", threadId, prefs);
  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader title="Agent icon" onClose={() => navigation.goBack()} />
      <ScreenContent>
        <ScreenScrollView className="flex-1" contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-5 px-5 pt-4"
          contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
          <View className="items-center gap-2">
            <CrabArt {...icon} size={80} />
            <Text className="text-center text-base font-t3-medium" numberOfLines={2}>
              {thread ? thread.title.trim() || "Untitled thread" : "Thread unavailable"}
            </Text>
          </View>
          <AgentCrabSettings />
          {thread && prefs.enabled && state !== "loading" && state !== "read-error" ? (
            <>
              <Options {...icon} label="Expression" field="face" thread={thread}
                selected={agent?.face} inherited={automatic.face} />
              <Options {...icon} label="Thread color" field="color" thread={thread}
                selected={agent?.color} inherited={projectColor ?? automatic.color} />
              <Options {...icon} label={project ? `Project color · ${project.title}` : "Project color"}
                field="project" thread={thread} selected={projectColor} inherited={automatic.color} />
              <Text className="text-sm text-foreground-muted">
                Project colors apply to every thread using the Project option. Individual colors stay in place.
              </Text>
            </>
          ) : null}
        </ScreenScrollView>
      </ScreenContent>
    </View>
  );
}
