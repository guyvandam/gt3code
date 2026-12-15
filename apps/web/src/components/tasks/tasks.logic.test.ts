import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  deriveTasks,
  parseTaskSpecPath,
  taskGroup,
  taskSessions,
  taskSpecPath,
  type FinishedWorker,
  type TaskSpec,
  askingThread,
  taskAskedAt,
  endedSessions,
  rogueSessions,
} from "./tasks.logic";

const environmentId = "env-1" as EnvironmentId;

function rootThread(id: string, updatedAt: string): EnvironmentThreadShell {
  const lineage = {
    rootThreadId: ThreadId.make(id),
    parentThreadId: null,
    relationshipToParent: null,
  };
  return {
    environmentId,
    id: ThreadId.make(id),
    title: id,
    archivedAt: null,
    lineage,
    source: { lineage, creationSource: "web", createdBy: "user" },
    updatedAt,
    runtime: null,
    latestRun: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
  } as unknown as EnvironmentThreadShell;
}

function specsFor(...paths: string[]): ReadonlyMap<string, TaskSpec> {
  return new Map(
    paths.map((path) => [
      threadKey({ environmentId, threadId: parseTaskSpecPath(path)! }),
      { path },
    ]),
  );
}

describe("task spec paths", () => {
  it("round-trips a task path and ignores other files", () => {
    const task = ThreadId.make("task");
    expect(parseTaskSpecPath(taskSpecPath(task))).toBe(task);
    expect(parseTaskSpecPath(".t3/specs/notes.txt")).toBeNull();
    expect(parseTaskSpecPath(".t3/specs/task/sub.md")).toBeNull();
    expect(parseTaskSpecPath("specs/task.md")).toBeNull();
  });
});

describe("deriveTasks", () => {
  it("shows a manager's first step without a spec or worker and keeps its task separate", () => {
    const manager = rootThread("manager", "2026-01-01T00:00:00.000Z");
    const other = { ...rootThread("second", manager.updatedAt), group: taskGroup(manager) };
    const progress = {
      threadId: other.id,
      updatedAt: "2026-01-02T00:00:00.000Z",
      total: 1,
      done: 0,
      inProgress: 0,
      waitingFor: 1,
      needsInput: 0,
    };
    const key = threadKey({ environmentId, threadId: other.id });
    const tasks = deriveTasks(
      [manager, other],
      specsFor(taskSpecPath(manager.id)),
      new Map([[key, progress]]),
    );
    expect(tasks.map((task) => task.manager.id)).toEqual(["second", "manager"]);
    expect(tasks[0]).toMatchObject({ active: true, progress, spec: null });
    expect(tasks[1]?.members).toEqual([]);
  });

  it("groups the threads in the task's thread group and keeps threads without a spec out", () => {
    const manager = rootThread("task", "2026-01-01T00:00:00.000Z");
    const member = {
      ...rootThread("member", "2026-01-02T00:00:00.000Z"),
      group: taskGroup(manager),
    } as EnvironmentThreadShell;
    const tasks = deriveTasks(
      [manager, member, rootThread("plain", "2026-01-03T00:00:00.000Z")],
      specsFor(".t3/specs/task.md"),
    );
    expect(tasks.map((task) => task.manager.id)).toEqual(["task"]);
    expect(tasks[0]!.members.map((shell) => shell.id)).toEqual(["member"]);
    expect(tasks[0]!.updatedAt).toBe("2026-01-02T00:00:00.000Z");
  });

  it("lists only the sessions the user added, never a shared group or subagents", () => {
    const shared = { id: "shared", name: "Shared" };
    const shell = (id: string, group: EnvironmentThreadShell["group"]) =>
      ({ ...rootThread(id, "2026-01-01T00:00:00.000Z"), group }) as EnvironmentThreadShell;
    const task = shell("task", shared);
    const otherTask = shell("other-task", shared);
    const subagent = (() => {
      const added = shell("subagent", taskGroup(task));
      const lineage = {
        ...added.lineage,
        parentThreadId: task.id,
        relationshipToParent: "subagent" as const,
      };
      return { ...added, lineage, source: { ...added.source, lineage } } as EnvironmentThreadShell;
    })();
    const tasks = deriveTasks(
      [
        task,
        otherTask,
        shell("in-shared-group", shared),
        shell("added", taskGroup(task)),
        shell("added-to-other", taskGroup(otherTask)),
        subagent,
      ],
      specsFor(".t3/specs/task.md", ".t3/specs/other-task.md"),
    );
    const membersOf = (id: string) =>
      tasks.find((found) => found.manager.id === id)!.members.map((member) => member.id);
    expect(membersOf("task")).toEqual(["added"]);
    expect(membersOf("other-task")).toEqual(["added-to-other"]);
  });

  it("connects forks, and forks of forks, to the task", () => {
    const forkOf = (id: string, sourceId: string) => ({
      ...rootThread(id, "2026-01-01T00:00:00.000Z"),
      forkedFrom: { type: "run", threadId: ThreadId.make(sourceId) },
    });
    const tasks = deriveTasks(
      [
        rootThread("task", "2026-01-01T00:00:00.000Z"),
        forkOf("fork", "task"),
        forkOf("fork-of-fork", "fork"),
        forkOf("other", "plain"),
      ] as unknown as EnvironmentThreadShell[],
      specsFor(".t3/specs/task.md"),
    );
    expect(tasks[0]!.forks.map((fork) => fork.id)).toEqual(["fork", "fork-of-fork"]);
  });

  it("adds finished workers from the manager's record once, after the live ones", () => {
    const [task] = deriveTasks(
      [rootThread("task", "2026-01-01T00:00:00.000Z")],
      specsFor(".t3/specs/task.md"),
    );
    const worker = (
      childThreadId: string,
      extra: Partial<FinishedWorker> = {},
    ): FinishedWorker => ({
      childThreadId: ThreadId.make(childThreadId),
      origin: "app_owned",
      title: childThreadId,
      prompt: "",
      status: "completed",
      ...extra,
    });
    const sessions = taskSessions(task!, [
      worker("done"),
      worker("native", { origin: "provider_native" }),
      worker("remote", { remoteChild: {} as FinishedWorker["remoteChild"] }),
    ]);
    expect(sessions.map((session) => [session.threadId, session.workerStatus])).toEqual([
      ["done", "completed"],
    ]);
  });
});

describe("a task that asks for the user", () => {
  const at = (hour: number) => `2026-01-01T0${hour}:00:00.000Z`;
  const runtime = { status: "idle" };
  const asking = (
    managerFields: Partial<EnvironmentThreadShell>,
    needsInput: number,
    memberFields?: Partial<EnvironmentThreadShell>,
  ) => {
    const manager = { ...rootThread("task", at(1)), runtime, ...managerFields };
    const member = { ...rootThread("member", at(1)), group: taskGroup(manager), ...memberFields };
    const steps = {
      threadId: manager.id,
      updatedAt: at(3),
      total: 2,
      done: 0,
      inProgress: 1,
      waitingFor: 0,
      needsInput,
    };
    const shells = (memberFields ? [manager, member] : [manager]) as EnvironmentThreadShell[];
    const boards = new Map([[threadKey({ environmentId, threadId: manager.id }), steps]]);
    const task = deriveTasks(shells, new Map(), boards)[0]!;
    return askingThread(task.manager, taskAskedAt(task));
  };

  it("leaves Working while its workers run, until the user answers", () => {
    expect(isThreadWorking(asking({}, 0))).toBe(true);
    expect(isThreadWorking(asking({}, 1))).toBe(false);
    expect(isThreadWorking(asking({ latestUserMessageAt: at(2) }, 1))).toBe(false);
    expect(isThreadWorking(asking({ latestUserMessageAt: at(4) }, 1))).toBe(true);
  });

  it("comes up for a session listed under it", () => {
    const question = { hasPendingUserInput: true, pendingUserInputAt: at(2) };
    expect(isThreadWorking(asking({}, 0, question))).toBe(false);
    expect(isThreadWorking(asking({}, 0, { ...question, snoozedAt: at(3) }))).toBe(true);
  });

  it("wakes from a snooze only for a newer ask", () => {
    const snoozed = (snoozedAt: string) =>
      effectiveSnoozed(asking({ snoozedAt, snoozedUntil: at(9) }, 1), { now: at(5) });
    expect(snoozed(at(2))).toBe(false);
    expect(snoozed(at(4))).toBe(true);
  });
});

describe("sessions an agent started", () => {
  const now = Date.parse("2026-01-01T06:00:00.000Z");
  const ended = "2026-01-01T05:00:00.000Z";
  const started = (id: string, fields: object = {}) => {
    const shell = rootThread(id, ended);
    return {
      ...shell,
      source: { ...shell.source, createdBy: "agent" },
      latestRun: { runId: "run-1", status: "completed", requestedAt: ended, completedAt: ended },
      ...fields,
    } as EnvironmentThreadShell;
  };
  const manager = rootThread("task", ended);
  const specs = specsFor(".t3/specs/task.md");

  it("are never tasks, and can be collected while they are in no task", () => {
    const shells = [
      manager,
      rootThread("by-the-user", ended),
      started("loose"),
      started("with-spec", { updatedAt: "2026-01-01T04:00:00.000Z" }),
      started("settled", { settledOverride: "settled" }),
      started("joined", { group: taskGroup(manager) }),
    ];
    const tasks = deriveTasks(shells, specsFor(".t3/specs/task.md", ".t3/specs/with-spec.md"));
    expect(tasks.map((task) => task.manager.id)).toEqual(["task"]);
    expect(rogueSessions(shells, tasks).map((shell) => shell.id)).toEqual(["loose", "with-spec"]);
  });

  it("report their end to the manager, also from another machine", () => {
    const group = taskGroup(manager);
    const noticesFor = (fields: object) =>
      endedSessions(
        deriveTasks([manager, started("member", { group, ...fields })], specs)[0]!,
        now,
      );
    expect(noticesFor({ environmentId: "env-2" })[0]).toMatchObject({
      environmentId,
      input: { threadId: "task", commandId: "session-ended:env-2:member:run-1" },
    });
    expect(noticesFor({ runtime: { status: "running" } })).toEqual([]);
    expect(noticesFor({ latestUserAuthoredMessageAt: ended })).toEqual([]);
  });
});
