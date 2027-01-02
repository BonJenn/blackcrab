import { useAtomValue } from "@effect/atom-react";
import { HeaderHeightContext } from "@react-navigation/elements";
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { snoozeWakeLabel } from "@t3tools/client-runtime/state/thread-settled";
import { Atom } from "effect/reactivity";
import { use, useMemo, useState } from "react";
import { Pressable, ScrollView, SectionList, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { relativeTime } from "../../lib/time";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { appAtomRegistry } from "../../state/atom-registry";
import { useNavigationThreadShells, useProjects, useVisibleThreadShells } from "../../state/entities";
import { environmentShell } from "../../state/shell";
import { environmentThreadShells } from "../../state/threads";
import { workspaceConnections, useWorkspaceEnvironments } from "../../state/workspace";
import { AgentCrabIcon } from "../crabs/AgentCrab";
import { ListFilterMenu } from "../layout/workspace/ListFilterMenu";
import { openSettings } from "../settings/settings-navigation";
import { useThreadListNow } from "../threads/use-thread-list-now";
import { useOpenLinkedThread } from "../threads/useOpenLinkedThread";
import {
  currentMissionTarget, currentSubagent, missionRow, missionSections, subagentSections,
  type MissionBucket, type MissionRow,
} from "./missionControl";

// A cached shell may contain an expired approval. Only show an environment after its own
// authoritative snapshot arrives, even if another machine is already live.
const liveMachinesAtom = Atom.make((get) => {
  const live = new Set<string>();
  if (get(workspaceConnections.stateAtom).networkStatus !== "offline") {
    for (const env of get(workspaceConnections.environmentsAtom)) {
      if (env.isEnabled && env.connectionState === "connected" &&
        get(environmentShell.stateValueAtom(env.environmentId)).status === "live") {
        live.add(env.environmentId);
      }
    }
  }
  return live;
}).pipe(Atom.withEquality((a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((id) => b.has(id))));

export function MissionControlEntry(props: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly now: string;
}) {
  const navigation = useNavigation();
  const live = useAtomValue(liveMachinesAtom);
  const needsYou = props.threads.reduce((count, thread) =>
    count + (missionRow(thread, live, props.now)?.bucket === "Needs you" ? 1 : 0), 0);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={needsYou ? `Mission Control, ${needsYou} need attention` : "Mission Control"}
      accessibilityHint="Show work across all connected environments"
      onPress={() => navigation.navigate("MissionControl")}
      className="mx-3 mb-2 min-h-12 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-3 py-2 active:bg-subtle"
    >
      <SymbolView name="square.grid.2x2" size={18} tintColorClassName="accent-primary" />
      <Text className="flex-1 font-t3-medium text-base">Mission Control</Text>
      {needsYou > 0 ? (
        <Text className="rounded-full bg-primary px-2 py-0.5 font-t3-medium text-xs text-primary-foreground">
          {needsYou}
        </Text>
      ) : null}
      <SymbolView name="chevron.right" size={14} tintColorClassName="accent-icon-muted" />
    </Pressable>
  );
}

export function MissionControlScreen() {
  const navigation = useNavigation();
  const openThread = useOpenLinkedThread();
  const barHeight = use(HeaderHeightContext) ?? 0;
  const insets = useSafeAreaInsets();
  const [tab, select] = useState<"Subagents" | "Inbox">("Subagents");
  const agents = tab === "Subagents";
  const visible = useVisibleThreadShells();
  const threads = useNavigationThreadShells();
  const now = useThreadListNow(threads);
  const live = useAtomValue(liveMachinesAtom);
  const environments = useWorkspaceEnvironments().filter((env) => env.isEnabled);
  const projects = useProjects();
  const [query, setQuery] = useState("");
  const [bucket, setBucket] = useState<MissionBucket | null>(null);
  const [machine, setMachine] = useState<string | null>(null);
  const selected = environments.find((env) => env.environmentId === machine);
  const scope = selected ? [selected] : environments;
  const unavailable = scope.filter((env) => !live.has(env.environmentId));
  const names = new Map(environments.map((env) => [env.environmentId, env.environmentLabel]));
  const titles = useMemo(() => new Map(projects.map((project) => [
    scopedProjectKey(project.environmentId, project.id), project.title,
  ])), [projects]);
  const projectTitle = (thread: EnvironmentThreadShell) =>
    titles.get(scopedProjectKey(thread.environmentId, thread.projectId)) ?? "";
  const rows = useMemo(() => threads.flatMap((thread) => {
    const row = missionRow(thread, live, now);
    return row === null ? [] : [row];
  }), [threads, live, now]);
  const location = (thread: EnvironmentThreadShell) =>
    [projectTitle(thread), names.get(thread.environmentId) ?? thread.environmentId].filter(Boolean).join(" · ");
  const families = agents
    ? subagentSections(visible, live, selected?.environmentId ?? null, query, location)
    : [];
  const groups = missionSections(rows, selected?.environmentId ?? null, query, projectTitle);
  const shown = groups.filter((group) => group.data.length && (!bucket || bucket === group.title));
  const count = groups.reduce((n, group) => n + group.data.length, 0);

  const sections = agents ? families : shown.map((section) => ({
    key: section.title, title: section.title, parent: null, data: section.data,
  }));

  function changeTab(next: "Subagents" | "Inbox") {
    if (next === tab) return;
    select(next);
    setQuery("");
    setMachine(null);
    setBucket(null);
  }

  function open(row: MissionRow) {
    if (agents) {
      const current = currentSubagent(
        row,
        appAtomRegistry.get(liveMachinesAtom),
        appAtomRegistry.get(environmentThreadShells.visibleThreadShellsAtom),
      );
      if (current) openThread({ environmentId: current.environmentId, threadId: current.id });
      return;
    }
    const target = currentMissionTarget(
      row,
      appAtomRegistry.get(liveMachinesAtom),
      appAtomRegistry.get(environmentThreadShells.navigationThreadShellsAtom),
    );
    if (target) openThread(target);
  }

  return (
    <View className="flex-1 bg-screen" style={{ paddingTop: barHeight }}>
      <AppBar title="Mission Control" onBack={() => navigation.goBack()} />
      <View className="mx-4 my-2 flex-row gap-1 rounded-xl bg-subtle p-1">
        {(["Subagents", "Inbox"] as const).map((name) => (
          <Pressable key={name} accessibilityRole="tab" accessibilityState={{ selected: tab === name }}
            onPress={() => changeTab(name)}
            className={tab === name
              ? "min-h-11 flex-1 items-center justify-center rounded-lg bg-card"
              : "min-h-11 flex-1 items-center justify-center rounded-lg active:bg-card"}>
            <Text className={tab === name ? "font-t3-medium text-sm" : "font-t3-medium text-sm text-foreground-muted"}>
              {name}
            </Text>
          </Pressable>
        ))}
      </View>
      <SectionList
        key={tab}
        sections={sections}
        keyExtractor={(row) => row.key}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        renderScrollComponent={(props) => <NativeScrollView {...props} />}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        ListHeaderComponent={
          <View className="gap-3 pt-2">
            <AppTextInput
              autoCorrect={false}
              autoCapitalize="none"
              clearButtonMode="while-editing"
              accessibilityLabel="Filter by title, project, branch, model or status"
              placeholder={agents ? "Search agents, parents, projects" : "Search threads, projects, branches"}
              className="mx-4 min-h-11 rounded-xl py-2 text-sm"
              value={query}
              onChangeText={setQuery}
            />
            {!agents || environments.length > 1 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} className="grow-0"
              contentContainerClassName="items-center gap-2 px-4 py-1.5">
              {environments.length > 1 ? (
                <ListFilterMenu
                  label={selected?.environmentLabel ?? "All environments"}
                  active={Boolean(selected)}
                  accessibilityLabel="Filter Mission Control by environment"
                  actions={[
                    { id: "all", title: "All environments", state: !selected ? "on" : "off" },
                    ...environments.map((env) => ({
                      id: JSON.stringify(env.environmentId),
                      title: env.environmentLabel,
                      state: selected === env ? "on" as const : "off" as const,
                    })),
                  ]}
                  onSelect={(id) => setMachine(environments.find((env) =>
                    JSON.stringify(env.environmentId) === id)?.environmentId ?? null)}
                />
              ) : null}
              {!agents ? <Chip label={`All · ${count}`} selected={!bucket} onPress={() => setBucket(null)} /> : null}
              {!agents ? groups.map((group) => (
                <Chip key={group.title} label={`${group.title} · ${group.data.length}`}
                  selected={bucket === group.title}
                  onPress={() => setBucket(bucket === group.title ? null : group.title)} />
              )) : null}
            </ScrollView>
            ) : null}
            {unavailable.length || !scope.length ? (
              <Pressable accessibilityRole="button" className="mx-4 gap-1 rounded-xl bg-subtle p-3"
                onPress={() => openSettings(navigation, "SettingsEnvironments")}>
                <Text className="text-sm text-foreground-muted">
                  {unavailable.length
                    ? `Waiting for live data from ${unavailable.map((env) => env.environmentLabel).join(", ")}.`
                    : "Connect an environment to see its threads."}
                </Text>
                <Text className="text-sm font-t3-medium text-primary">Manage connections</Text>
              </Pressable>
            ) : null}
          </View>
        }
        renderSectionHeader={({ section }) => (
          <View className="gap-0.5 px-5 pb-1 pt-5">
            <Text accessibilityRole="header" numberOfLines={2} className="font-t3-bold text-base">
              {section.title} · {section.data.length}
            </Text>
            {section.parent ? (
              <Text className="text-xs text-foreground-muted" numberOfLines={1}>{location(section.parent)}</Text>
            ) : null}
          </View>
        )}
        renderItem={({ item }) => {
          const { thread } = item;
          const editIcon = () => navigation.navigate("AgentCrab", {
            environmentId: thread.environmentId,
            threadId: thread.id,
          });
          const title = thread.title.trim() || "Untitled thread";
          const detail = [location(thread), thread.modelSelection.model, thread.branch].filter(Boolean).join(" · ");
          const time = item.bucket === "Sleeping" && thread.snoozedUntil
            ? `Wakes in ${snoozeWakeLabel(thread.snoozedUntil, { now })}`
            : item.time ? relativeTime(new Date(item.time).toISOString(), Date.parse(now)) : "";
          return (
            <Pressable accessibilityRole="button" accessibilityHint="Open thread"
              accessibilityLabel={[title, item.reason, time, detail].filter(Boolean).join(", ")}
              onPress={() => open(item)}
              onLongPress={editIcon}
              accessibilityActions={[{ name: "agentIcon", label: "Customize agent icon" }]}
              onAccessibilityAction={(event) => {
                if (event.nativeEvent.actionName === "agentIcon") editIcon();
              }}
              className="mx-4 my-1 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 active:bg-subtle">
              <AgentCrabIcon thread={thread} size={agents ? 44 : 36} />
              <View className="flex-1 gap-1">
                <View className="flex-row items-center justify-between gap-2">
                  <Text className={item.bucket === "Needs you"
                    ? "shrink text-xs font-t3-medium text-warning-foreground"
                    : "shrink text-xs font-t3-medium text-primary"}>{item.reason}</Text>
                  <Text className="text-xs text-foreground-muted">{time}</Text>
                </View>
                <Text className="font-t3-medium text-base" numberOfLines={2}>{title}</Text>
                <Text className="text-xs text-foreground-muted" numberOfLines={2}>{detail}</Text>
              </View>
              <SymbolView name="chevron.right" size={14} tintColorClassName="accent-icon-muted" />
            </Pressable>
          );
        }}
        ListEmptyComponent={scope.length > unavailable.length ? agents ? (
          <View className="items-center gap-3 px-6 py-12">
            <EmptyState variant="plain"
              title={query.trim() || selected ? "No matching subagents" : "No active subagents"}
              detail={query.trim() || selected ? "Try another search or include all computers."
                : "When a thread delegates work, its subagents appear here. Tap one to follow along."}
            />
            <Pressable accessibilityRole="button" className="min-h-11 justify-center rounded-xl bg-subtle px-4"
              onPress={() => {
                if (query.trim() || selected) { setQuery(""); setMachine(null); }
                else changeTab("Inbox");
              }}>
              <Text className="font-t3-medium text-sm text-primary">
                {query.trim() || selected ? "Clear filters" : "Open inbox"}
              </Text>
            </Pressable>
          </View>
        ) : (
          <View className="px-6 py-12">
            <EmptyState variant="plain"
              title={query.trim() || bucket ? "No matching threads" : "All caught up"}
              detail={query.trim() || bucket ? "Try a different filter." : "New work and requests will appear here."}
            />
          </View>
        ) : undefined}
      />
    </View>
  );
}
