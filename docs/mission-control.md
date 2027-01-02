# Mission Control

Open **Mission Control** in the desktop sidebar or the Threads list on iPhone
and iPad. A badge counts requests that need attention across connected machines.
Both platforms open on **Subagents**. Select **Inbox** for your main threads
and requests. Arena, Resources and Issues are desktop tools.

## Subagents

Each group belongs to a parent thread. Click or tap a crab to open that
subagent’s conversation and follow its work. Search for a parent, subagent,
project, machine, model, branch or status. The machine filter applies to the
computer running the child, so a Mac can delegate work to another computer
and still have both sets of agents in the same group.

The list includes live child threads and tasks delegated through a linked
environment. It shows queued, starting, running and waiting agents, including
those blocked on a question or approval. A child waiting on background work
that holds up completion can also appear. Completed runs drop out. Ordinary
forks, side chats, deleted or archived children and threads hidden by tags
stay out of the list. A provider task needs a visible child thread to appear.

A disconnected computer’s cached children stay off the board. A live child
can still appear under **Parent unavailable** if its parent is offline or
hidden. Blackcrab checks the child’s machine and thread again before opening
it.

## Inbox

Filter by machine, search by project, thread, branch or model, or select a group
to narrow the list. Select that group again to clear it.

- **Needs you** includes questions, approvals, guest messages, plans, failures
  and usage limits. Opening a row takes you to the original conversation to act.
- **Working** includes running, queued and waiting work.
- **Review** lists completed and interrupted runs. Settle the thread to clear it.
- **Sleeping** lists snoozed threads in wake order. A new request can wake a
  snoozed thread. Snoozing changes visibility and has no effect on memory use.

Disconnected machines and cached snapshots do not contribute actions. The host
continues to own replies, approval checks, queueing and preferences. The inbox
does not create another copy of message history or mark a thread visited just
by displaying it.

## Agent crabs

Each thread gets a crab. Threads in a project share a shell color, and each
thread keeps its expression when you rename it. There are six expressions and
eight colors. Two threads can have the same face. A crab is a visual cue,
and the status, provider and approval indicators still tell you what is running.

A running crab dances. Queued, starting and waiting crabs tilt as if thinking.
Completed crabs relax, and idle crabs can sleep. A pending question or approval
keeps the crab still so you can focus on the request. The animations follow
your system’s reduced motion setting. On iPhone and iPad, they also pause when
you leave the screen or put Blackcrab in the background.

- On desktop, click the crab beside a conversation title or right-click a
  sidebar thread and choose **Customize crab**. Set the expression and choose
  **This agent** or **Project default** for the color.
- On iPhone or iPad, touch and hold a thread and choose **Customize agent icon**.
  Touch and hold a Mission Control row to open the picker directly.
- Restore automatic choices with **Automatic** and **Use project color** on
  desktop or **Auto** and **Project** on mobile. A custom project icon stays
  in its usual place until you pick a crab for the thread or project.
- To bring back the standard icons without forgetting your choices, turn off
  **Crab icons** in desktop Mission Control or **Show agent crabs** under
  **Settings → Appearance** on mobile.

Automatic colors and faces use the same rules on both platforms. Custom
choices stay on each device and are scoped to the connected environment.
Changing an icon never sends a message or changes an agent's model.

## Model Arena

Choose **New comparison** and start a new Git thread. Shift-click two or three
models, choose a base branch and send one prompt. Each model gets a separate
worktree. Return to Arena to choose the parallel launch or select separate
worktrees from the same project and machine.

Compare completed checkpoints and inspect changed lines by file. Statistics
use available run history and complete token records. Test counts cover
recognized test commands and their exit status, not individual assertions.
Open the original thread for full logs, incomplete diffs or unrecognized commands.

When two selected worktrees touch a file during a run, Arena can warn as soon
as a completed file tool reports the change. After a checkpoint, Arena compares
original line ranges and insertion points when Git reports matching bases.
Different or unknown bases require manual inspection. These warnings cover
the selected worktrees while Arena is open. They do not predict every Git conflict.

A colored model label means the path, line, side and text matched a recorded
file edit. Arena looks at the last three relevant edits per file in loaded
history. A dash means no unique match. An editor change or a shell write can
remain unattributed. No author data is added to commits.

Choose **Continue with A/B/C** to open that worktree, or **Draft independent
review** to prepare a request in a new worktree. To combine approaches, pick a
source candidate on each desired file and select **Draft combination**. Check
the proposed paths, model, base branch and permissions before sending. The
draft asks the agent to inspect the sources. It cannot grant access to another
worktree. Selecting files never merges branches or discards alternatives.

## Resources

Choose a machine to see CPU, resident memory, provider process totals, database
size and the latest cleanup report where supported. Background check profiles
apply to the selected machine. Settings permissions and managed policies apply.

The host already releases eligible idle provider sessions after about 30
minutes. Busy or shared sessions can stay loaded. **Inspect** checks the
provider state for one thread. Elapsed time alone does not prove release.
Open the thread and send the next message to resume. No cleanup or stop
command runs when opening this view.

## Issues

Select a connected Git project and paste a GitHub, Linear or Jira Cloud issue
URL. Alternatively, use **Load issues** in the desktop app to fetch up to 50
items directly from a provider.

- GitHub accepts an owner/repository pair and an optional read token for
  private repositories. The list excludes pull requests.
- Linear uses a personal API key for open issues assigned to you.
- Jira Cloud uses the site name, account email and API token for assigned
  issues. Use a token compatible with the site's REST endpoint.

The desktop sends credentials to the chosen service for that request only.
It does not save them, place them in drafts or pass them to coding agents.
The draft contains the canonical issue link and, if selected from the list,
the issue title. Review the content before sending, especially on a remote
machine. Sending starts the usual worktree flow. Issue content is external
input and the agent may need separate access to read it.

The originating device stores the canonical URL for its allocated thread
under the environment and project. Linked threads show PR numbers once
the host links them. Other devices do not receive this local index. Changing
a draft, retrying under a new thread ID or starting multiple models can
leave a local association without a matching conversation. This is a
read-only integration with the issue trackers.

## Validation

Run the portable tests from the Blackcrab checkout with the pinned toolchain.

```sh
node --test managed-desktop/mission-*.test.mjs mobile-experience/activation/mission-control.test.mjs
node --test managed-desktop/agent-crabs.test.mjs mobile-experience/activation/agent-crabs.test.mjs
npm test --workspace apps/mobile -- src/missionControl.test.ts src/agentCrabs.test.ts
```

For Chromium regression tests, use a fresh desktop producer source prepared
by `managed-desktop/source.mjs` with the frozen dependencies installed. Set
`SOURCE` to that temporary source root. Run these commands from Blackcrab.

```sh
cp -R managed-desktop/mission-qa "$SOURCE/apps/web/"
cd "$SOURCE/apps/web"
node ../../node_modules/vite-plus/bin/vp test run --config mission-qa/config.ts
```

The fixtures use synthetic provider events and scoped host responses. They
exercise real React components. They do not launch installed workspaces,
use personal data or run coding agents.
