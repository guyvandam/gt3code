import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type {
  EnvironmentId,
  ProjectListEntriesResult,
  ScopedThreadRef,
  TaskBoardSummary,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { boardSupport, boardFile, boardManager, summarizeBoardFile } from "./taskBoardFile";
import { useRightPanelStore } from "../../rightPanelStore";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentProjects, projectEnvironment } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { environmentThreadShells } from "../../state/threads";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useQuietThreadProjection } from "../../state/entities";
import {
  deriveTasks,
  parseTaskSpecPath,
  TASK_SPEC_ROOT,
  taskSessions,
  type Task,
  type TaskSession,
  type TaskSpec,
} from "./tasks.logic";

const listing = (environmentId: EnvironmentId, cwd: string, directoryPath: string) =>
  projectEnvironment.listEntries({ environmentId, input: { cwd, directoryPath } });

interface TaskSpecs {
  /** Keyed by `threadKey`. */
  readonly specs: ReadonlyMap<string, TaskSpec>;
  /** A listing has not answered yet. */
  readonly loading: boolean;
}

/** One project's spec files. */
const projectSpecsAtom = Atom.family((key: string) => {
  const [environmentId, cwd] = JSON.parse(key) as [EnvironmentId, string];
  return Atom.make((get) => {
    const boards = new Map<string, TaskBoardSummary>();
    const files = get(boardSupport(environmentId)) === false;
    const specs = new Map<string, TaskSpec>();
    let loading = false;
    // A project without `.t3/specs` answers with an error: it has no specs.
    const entriesOf = (result: AsyncResult.AsyncResult<ProjectListEntriesResult, unknown>) => {
      if (AsyncResult.isInitial(result)) loading = true;
      return AsyncResult.getOrElse(result, () => null)?.entries ?? [];
    };
    for (const entry of entriesOf(get(listing(environmentId, cwd, TASK_SPEC_ROOT)))) {
      const manager = files && entry.kind === "file" ? boardManager(entry.path) : null;
      if (manager) {
        const file = AsyncResult.getOrElse(get(boardFile(environmentId, cwd, manager)), () => null);
        const summary = file && summarizeBoardFile(manager, file);
        if (summary) boards.set(threadKey({ environmentId, threadId: manager }), summary);
      }
      const threadId = entry.kind === "file" ? parseTaskSpecPath(entry.path) : null;
      if (threadId !== null)
        specs.set(threadKey({ environmentId, threadId }), { path: entry.path });
    }
    return { specs, loading, boards };
  }).pipe(Atom.withLabel(`task-specs:${key}`));
});

const projectKey = (environmentId: EnvironmentId, cwd: string) =>
  JSON.stringify([environmentId, cwd]);

const allSpecsAtom = Atom.make((get) => {
  const boards = new Map<string, TaskBoardSummary>();
  const environments = new Set<EnvironmentId>();
  const specs = new Map<string, TaskSpec>();
  let loading = false;
  for (const project of get(environmentProjects.projectsAtom)) {
    if (project.archivedAt != null) continue;
    if (!environments.has(project.environmentId) && get(boardSupport(project.environmentId))) {
      const environmentId = project.environmentId;
      environments.add(environmentId);
      const result = get(serverEnvironment.taskBoardsLive({ environmentId, input: {} }));
      loading ||= AsyncResult.isInitial(result);
      for (const board of AsyncResult.getOrElse(result, () => [])) {
        boards.set(threadKey({ environmentId, threadId: board.threadId }), board);
      }
    }
    const projectSpecs = get(
      projectSpecsAtom(projectKey(project.environmentId, project.workspaceRoot)),
    );
    loading ||= projectSpecs.loading;
    for (const [thread, board] of projectSpecs.boards) boards.set(thread, board);
    for (const [thread, spec] of projectSpecs.specs) specs.set(thread, spec);
  }
  return { specs, loading, boards };
}).pipe(Atom.withLabel("task-specs:all"));

const EMPTY_SPECS_ATOM = Atom.make<TaskSpecs>({ specs: new Map(), loading: false });

/** Spec files of every unarchived project. */
export function useAllTaskSpecs(): TaskSpecs {
  return useAtomValue(allSpecsAtom);
}

/** Quiet shells hold still while threads stream, so this derives again only on real changes. */
const allTasksAtom = Atom.make((get) =>
  deriveTasks(
    get(environmentThreadShells.quietThreadShellsAtom),
    get(allSpecsAtom).specs,
    get(allSpecsAtom).boards,
  ),
).pipe(Atom.withLabel("tasks:all"));

export function useAllTasks(): ReadonlyArray<Task> {
  return useAtomValue(allTasksAtom);
}

/** The task a thread manages, or null. */
const taskAtom = Atom.family((key: string) =>
  Atom.make((get): Task | null => get(allTasksAtom).find((task) => task.key === key) ?? null).pipe(
    Atom.withLabel(`tasks:one:${key}`),
  ),
);

export function useTask(ref: ScopedThreadRef): Task | null {
  return useAtomValue(taskAtom(threadKey(ref)));
}

const NO_SESSIONS: ReadonlyArray<TaskSession> = [];

/**
 * Every session of a task. The server stops sending a worker's shell once it finishes, so
 * finished workers come from the manager's record of the tasks it delegated.
 */
export function useTaskSessions(task: Task | null): ReadonlyArray<TaskSession> {
  const projection = useQuietThreadProjection(
    task === null ? null : { environmentId: task.manager.environmentId, threadId: task.manager.id },
  );
  return task === null ? NO_SESSIONS : taskSessions(task, projection?.projection.subagents);
}

/** The thread's spec file in its project, or null. */
export function useThreadTaskSpec(
  ref: ScopedThreadRef,
  workspaceRoot: string | undefined,
): TaskSpec | null {
  const specs = useAtomValue(
    workspaceRoot === undefined
      ? EMPTY_SPECS_ATOM
      : projectSpecsAtom(projectKey(ref.environmentId, workspaceRoot)),
  );
  return specs.specs.get(threadKey(ref)) ?? null;
}

/** Reads the spec folder again after a new spec file. */
export function refreshTaskSpecs(environmentId: EnvironmentId, cwd: string): void {
  appAtomRegistry.refresh(listing(environmentId, cwd, TASK_SPEC_ROOT));
}

/** Opens the thread; with a spec path, the spec file opens in its right panel. */
export function useOpenTaskThread() {
  const navigate = useNavigate();
  return (ref: ScopedThreadRef, specPath?: string) => {
    if (specPath !== undefined) useRightPanelStore.getState().openFile(ref, specPath);
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  };
}
