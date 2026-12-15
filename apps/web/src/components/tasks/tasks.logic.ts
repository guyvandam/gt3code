import { threadKey } from "@t3tools/client-runtime/state/entities";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  CommandId,
  isListedThreadLineage,
  MessageId,
  isProviderNativeSubagentThread,
  type EnvironmentId,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadShell,
  taskDraftGroupId,
  type TaskBoardSummary,
  ThreadId,
  type ThreadGroup,
} from "@t3tools/contracts";
import type { StartThreadTurnInput } from "@t3tools/client-runtime/operations";
import { normalizeSearchQuery, scoreSubsequenceMatch } from "@t3tools/shared/searchRanking";

export interface TaskWorker {
  readonly shell: EnvironmentThreadShell;
  /** 0 for a direct child of the manager; nested workers count up from there. */
  readonly depth: number;
}

/** A child started with T3's delegate_task. Provider-native subagents are not workers. */
export function isWorkerThread(
  thread: Pick<OrchestrationV2ThreadShell, "lineage" | "creationSource">,
): boolean {
  return (
    thread.lineage.relationshipToParent === "subagent" &&
    thread.lineage.sideChat !== true &&
    thread.lineage.parentThreadId !== null &&
    !isProviderNativeSubagentThread(thread)
  );
}

export function isThreadBusy(
  shell: Pick<
    EnvironmentThreadShell,
    "runtime" | "hasPendingApprovals" | "hasPendingUserInput" | "pendingSubagentRequest"
  >,
): boolean {
  return (
    threadRuntimeIsActive(shell.runtime) ||
    shell.hasPendingApprovals ||
    shell.hasPendingUserInput ||
    (shell.pendingSubagentRequest ?? null) !== null
  );
}

type WorkerNode = Pick<OrchestrationV2ThreadShell, "id" | "lineage"> & {
  readonly archivedAt: unknown;
};

/** Unarchived workers keyed by parent thread id. Threads must share one environment. */
function groupWorkersByParent<T extends WorkerNode>(
  threads: Iterable<T>,
  source: (thread: T) => Pick<OrchestrationV2ThreadShell, "lineage" | "creationSource">,
): ReadonlyMap<ThreadId, ReadonlyArray<T>> {
  const byParent = new Map<ThreadId, T[]>();
  for (const thread of threads) {
    const parentThreadId = thread.lineage.parentThreadId;
    if (thread.archivedAt !== null || parentThreadId === null || !isWorkerThread(source(thread))) {
      continue;
    }
    const siblings = byParent.get(parentThreadId);
    if (siblings) siblings.push(thread);
    else byParent.set(parentThreadId, [thread]);
  }
  return byParent;
}

/** A manager's workers in tree order: each worker is followed by its own workers. */
function collectTaskWorkers<T extends WorkerNode>(
  managerId: ThreadId,
  workersByParent: ReadonlyMap<ThreadId, ReadonlyArray<T>>,
): Array<{ readonly thread: T; readonly depth: number }> {
  const workers: Array<{ readonly thread: T; readonly depth: number }> = [];
  const seen = new Set<ThreadId>([managerId]);
  const visit = (parentId: ThreadId, depth: number) => {
    for (const thread of workersByParent.get(parentId) ?? []) {
      if (seen.has(thread.id)) continue;
      seen.add(thread.id);
      workers.push({ thread, depth });
      visit(thread.id, depth + 1);
    }
  };
  visit(managerId, 0);
  return workers;
}

/** A task's spec file, its wiki. */
export interface TaskSpec {
  readonly path: string;
}

export const TASK_SPEC_ROOT = ".t3/specs";

export function taskSpecPath(threadId: ThreadId): string {
  return `${TASK_SPEC_ROOT}/${threadId}.md`;
}

const TASK_SPEC_PATH = /^\.t3\/specs\/([^/]+)\.md$/;

/** The thread a spec file belongs to, or null for any other path. */
export function parseTaskSpecPath(path: string): ThreadId | null {
  const match = TASK_SPEC_PATH.exec(path);
  return match === null ? null : ThreadId.make(match[1]!);
}

/**
 * The thread group of the sessions the user added to a task. Its id comes from the manager, so a
 * group the manager shares with other threads or tasks adds nothing to the task.
 */
export function taskGroup(manager: Pick<EnvironmentThreadShell, "id" | "title">): ThreadGroup {
  return {
    id: taskDraftGroupId(manager.id),
    name: manager.title.slice(0, 80).trim() || "Task",
  };
}

/** A manager thread and the sessions connected to it. */
export interface Task {
  readonly key: string;
  readonly manager: EnvironmentThreadShell;
  readonly spec: TaskSpec | null;
  readonly progress?: TaskBoardSummary;
  /** Sessions the user added to the task: threads in `taskGroup(manager)`. */
  readonly members: ReadonlyArray<EnvironmentThreadShell>;
  /** Threads forked from the manager, and forks of those forks. */
  readonly forks: ReadonlyArray<EnvironmentThreadShell>;
  readonly workers: ReadonlyArray<TaskWorker>;
  readonly active: boolean;
  readonly updatedAt: string;
}

/**
 * Every listed root thread the user started that has a board, spec file, or worker, the most
 * recently updated first. Threads agents start are sessions, never tasks. `specs` is keyed by
 * `threadKey`.
 */
export function deriveTasks(
  shells: ReadonlyArray<EnvironmentThreadShell>,
  specs: ReadonlyMap<string, TaskSpec>,
  boards: ReadonlyMap<string, TaskBoardSummary> = new Map(),
): Task[] {
  const shellsByEnvironment = new Map<EnvironmentId, EnvironmentThreadShell[]>();
  for (const shell of shells) {
    const group = shellsByEnvironment.get(shell.environmentId);
    if (group) group.push(shell);
    else shellsByEnvironment.set(shell.environmentId, [shell]);
  }
  // A group can hold threads of linked machines, so a task's members can be on any of them.
  // Subagents keep their parent's group but show only inside their parent.
  const membersByGroup = new Map<string, EnvironmentThreadShell[]>();
  for (const shell of shells) {
    const groupId = shell.group?.id;
    if (shell.archivedAt !== null || groupId === undefined || isShownUnderParent(shell)) continue;
    const members = membersByGroup.get(groupId);
    if (members) members.push(shell);
    else membersByGroup.set(groupId, [shell]);
  }
  const ownsTask = (shell: EnvironmentThreadShell) => {
    const key = threadKey({ environmentId: shell.environmentId, threadId: shell.id });
    return shell.source.createdBy === "user" && (specs.has(key) || boards.has(key));
  };
  const tasks: Task[] = [];
  for (const environmentShells of shellsByEnvironment.values()) {
    const workersByParent = groupWorkersByParent(environmentShells, (shell) => shell.source);
    const forksBySource = new Map<ThreadId, EnvironmentThreadShell[]>();
    for (const shell of environmentShells) {
      if (shell.archivedAt !== null) continue;
      if (shell.forkedFrom?.type === "run") {
        const siblings = forksBySource.get(shell.forkedFrom.threadId);
        if (siblings) siblings.push(shell);
        else forksBySource.set(shell.forkedFrom.threadId, [shell]);
      }
    }
    const collectForks = (managerId: ThreadId) => {
      const forks: EnvironmentThreadShell[] = [];
      const seen = new Set<ThreadId>([managerId]);
      const queue = [managerId];
      for (const sourceId of queue) {
        for (const fork of forksBySource.get(sourceId) ?? []) {
          if (seen.has(fork.id)) continue;
          seen.add(fork.id);
          forks.push(fork);
          queue.push(fork.id);
        }
      }
      return forks;
    };
    for (const manager of environmentShells) {
      if (
        manager.archivedAt !== null ||
        manager.source.createdBy !== "user" ||
        !isListedThreadLineage(manager.lineage)
      )
        continue;
      const workers = collectTaskWorkers(manager.id, workersByParent).map(({ thread, depth }) => ({
        shell: thread,
        depth,
      }));
      const key = threadKey({ environmentId: manager.environmentId, threadId: manager.id });
      const spec = specs.get(key) ?? null;
      const progress = boards.get(key);
      if (workers.length === 0 && spec === null && !progress) continue;
      const forks = collectForks(manager.id);
      const forkIds = new Set(forks.map((fork) => fork.id));
      // Another task the user put in this one keeps its own place.
      const members = (membersByGroup.get(taskGroup(manager).id) ?? []).filter(
        (member) => member.id !== manager.id && !forkIds.has(member.id) && !ownsTask(member),
      );
      const sessions = [...members, ...forks, ...workers.map(({ shell }) => shell)];
      tasks.push({
        key,
        manager,
        spec,
        ...(progress ? { progress } : {}),
        members,
        forks,
        workers,
        active:
          (progress !== undefined && progress.total > progress.done) ||
          isThreadBusy(manager) ||
          sessions.some(isThreadBusy),
        updatedAt: sessions.reduce(
          (latest, shell) => (shell.updatedAt > latest ? shell.updatedAt : latest),
          progress && progress.updatedAt > manager.updatedAt
            ? progress.updatedAt
            : manager.updatedAt,
        ),
      });
    }
  }
  return tasks.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export type TaskSessionKind = "session" | "fork" | "worker";

/**
 * When a task's steps last asked for the user, or null. A message the user sent after that answers
 * it: the agent has the answer before it updates the step.
 */
export function stepsAskedAt(
  manager: Pick<EnvironmentThreadShell, "latestUserAuthoredMessageAt" | "latestUserMessageAt">,
  steps: TaskBoardSummary | undefined,
): string | null {
  if (!steps?.needsInput) return null;
  const answeredAt = manager.latestUserAuthoredMessageAt ?? manager.latestUserMessageAt;
  return answeredAt != null && answeredAt > steps.updatedAt ? null : steps.updatedAt;
}

/**
 * When a task last asked for the user, through its steps or a session listed under it, or null.
 * Those sessions have no row of their own, so the task's row must come up for them. Workers are
 * left out: the manager's shell already carries their requests.
 */
export function taskAskedAt(task: Task): string | null {
  return [...task.members, ...task.forks].reduce(
    (latest, shell) => {
      const asks =
        shell.hasPendingApprovals ||
        shell.hasPendingUserInput ||
        (shell.pendingSubagentRequest ?? null) !== null;
      if (!asks || shell.settledOverride === "settled") return latest;
      const askedAt = shell.pendingUserInputAt ?? shell.updatedAt;
      // Snoozed after it asked: "ask me later".
      if (shell.snoozedAt != null && askedAt <= shell.snoozedAt) return latest;
      return latest === null || askedAt > latest ? askedAt : latest;
    },
    stepsAskedAt(task.manager, task.progress),
  );
}

/** The shell as one that waits on the user since `askedAt`, so lists and notifications raise it. */
export function askingThread(
  shell: EnvironmentThreadShell,
  askedAt: string | null,
): EnvironmentThreadShell {
  if (askedAt === null) return shell;
  const ownAskedAt = shell.pendingUserInputAt ?? null;
  return {
    ...shell,
    hasPendingUserInput: true,
    pendingUserInputAt: ownAskedAt !== null && ownAskedAt > askedAt ? ownAskedAt : askedAt,
  };
}

/** The sessions agents started that are in no task and no group, the newest first. */
export function rogueSessions(
  shells: ReadonlyArray<EnvironmentThreadShell>,
  tasks: ReadonlyArray<Task>,
): EnvironmentThreadShell[] {
  const keyOf = (shell: EnvironmentThreadShell) =>
    threadKey({ environmentId: shell.environmentId, threadId: shell.id });
  const inTask = new Set(tasks.flatMap((task) => task.forks.map(keyOf)));
  return shells
    .filter(
      (shell) =>
        shell.source.createdBy === "agent" &&
        shell.archivedAt === null &&
        shell.settledOverride !== "settled" &&
        !shell.group &&
        isListedThreadLineage(shell.lineage) &&
        !inTask.has(keyOf(shell)),
    )
    .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

/** Older ends are history: without a limit, the first start would report every one of them. */
const ENDED_SESSION_NOTICE_MS = 24 * 60 * 60 * 1000;

/**
 * The messages a task's manager is owed: one for each agent-started session whose latest run ended.
 * A run the user started is between the user and that session. The server takes each message as the
 * user's, which would end a snooze or answer a step that needs input, so they wait for both.
 */
export function endedSessions(
  task: Task,
  now: number,
): Array<{ readonly environmentId: EnvironmentId; readonly input: StartThreadTurnInput }> {
  const { manager } = task;
  if (
    manager.settledOverride === "settled" ||
    (manager.snoozedUntil != null && Date.parse(manager.snoozedUntil) > now) ||
    stepsAskedAt(manager, task.progress) !== null
  )
    return [];
  return task.members.flatMap((shell) => {
    const run = shell.latestRun;
    const completedAt = run?.completedAt ?? null;
    if (
      shell.source.createdBy !== "agent" ||
      // The server already reports work the manager delegated.
      !isListedThreadLineage(shell.lineage) ||
      shell.delegatedFrom?.threadId === manager.id ||
      run === null ||
      (run.status !== "completed" && run.status !== "failed") ||
      completedAt === null ||
      now - Date.parse(completedAt) > ENDED_SESSION_NOTICE_MS ||
      isThreadBusy(shell) ||
      shell.runtime?.status === "idle" ||
      (shell.latestUserAuthoredMessageAt != null &&
        run.requestedAt !== null &&
        shell.latestUserAuthoredMessageAt >= run.requestedAt)
    )
      return [];
    const key = `session-ended:${shell.environmentId}:${shell.id}:${run.runId}`;
    const where =
      shell.environmentId === manager.environmentId ? "" : ` environmentId ${shell.environmentId}`;
    return [
      {
        environmentId: manager.environmentId,
        input: {
          commandId: CommandId.make(key),
          threadId: manager.id,
          message: {
            messageId: MessageId.make(`message:${key}`),
            role: "user",
            // oxlint-disable-next-line t3code/no-untranslated-copy -- The agent reads this, not the user.
            text: `[T3 Code: sent by the task's session listener, not typed by the user.]\n\nThe session "${shell.title}" in your task ended: ${run.status}. Read it with t3_thread_read threadId ${shell.id}${where}. Update its step and continue the task. If you already have this result, end your turn.`,
            attachments: [],
          },
          runtimeMode: manager.runtimeMode,
          interactionMode: manager.interactionMode,
          dispatchMode: "queue",
        },
      },
    ];
  });
}

/** A finished worker the server no longer sends a shell for; the manager's record describes it. */
export type FinishedWorker = Pick<
  OrchestrationV2Subagent,
  "childThreadId" | "origin" | "remoteChild" | "title" | "prompt" | "status"
>;

/** A thread connected to a task, other than its manager. */
export interface TaskSession {
  readonly threadId: ThreadId;
  readonly title: string;
  /** Null for a finished worker known only from the manager's record. */
  readonly shell: EnvironmentThreadShell | null;
  readonly workerStatus: FinishedWorker["status"] | null;
  readonly kind: TaskSessionKind;
  /** Workers started by other workers sit deeper. */
  readonly depth: number;
}

const fromShell = (shell: EnvironmentThreadShell, kind: TaskSessionKind, depth = 0) => ({
  threadId: shell.id,
  title: shell.title,
  shell,
  workerStatus: null,
  kind,
  depth,
});

/**
 * Added sessions, then forks, then workers. `finishedWorkers` are the manager's own delegated
 * tasks; those still running already come in as shells.
 */
export function taskSessions(
  task: Task,
  finishedWorkers: ReadonlyArray<FinishedWorker> = [],
): TaskSession[] {
  const live = new Set(task.workers.map(({ shell }) => shell.id));
  const finished = finishedWorkers.flatMap((worker) =>
    worker.origin === "app_owned" &&
    worker.childThreadId !== null &&
    worker.remoteChild === undefined &&
    !live.has(worker.childThreadId)
      ? [
          {
            threadId: worker.childThreadId,
            title: worker.title ?? worker.prompt.split("\n")[0] ?? "",
            shell: null,
            workerStatus: worker.status,
            kind: "worker" as const,
            depth: 0,
          },
        ]
      : [],
  );
  return [
    ...task.members.map((shell) => fromShell(shell, "session")),
    ...task.forks.map((shell) => fromShell(shell, "fork")),
    ...task.workers.map(({ shell, depth }) => fromShell(shell, "worker", depth)),
    ...finished,
  ];
}

export function findTask(
  tasks: ReadonlyArray<Task>,
  environmentId: string,
  threadId: string,
): Task | undefined {
  return tasks.find(
    (task) => task.manager.environmentId === environmentId && task.manager.id === threadId,
  );
}

/** Fuzzy match on the task title and project name, best match first. */
export function filterTasks<T extends { readonly title: string }>(
  tasks: ReadonlyArray<T>,
  query: string,
  projectName: (task: T) => string,
): ReadonlyArray<T> {
  const needle = normalizeSearchQuery(query);
  if (needle === "") return tasks;
  const scored: Array<{ task: T; score: number }> = [];
  for (const task of tasks) {
    const score = scoreSubsequenceMatch(
      `${task.title} ${projectName(task)}`.toLowerCase(),
      needle,
      { ignorePosition: true },
    );
    if (score !== null) scored.push({ task, score });
  }
  return scored.sort((left, right) => left.score - right.score).map(({ task }) => task);
}
