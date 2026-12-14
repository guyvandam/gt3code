import { applyTaskBoardChange } from "@t3tools/shared/taskBoard";
import {
  isListedThreadLineage,
  isProviderNativeSubagentThread,
  type OrchestrationV2ThreadShell,
  TaskBoard,
  type TaskBoardChange,
  TaskBoardError,
  type TaskBoardSummary,
  taskDraftGroupId,
  type TaskNote,
  type TaskStep,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";

export class TaskBoards extends Context.Service<
  TaskBoards,
  {
    readonly read: (threadId: ThreadId) => Effect.Effect<TaskBoard, TaskBoardError>;
    readonly sessions: (
      threadId: ThreadId,
    ) => Effect.Effect<ReadonlyArray<OrchestrationV2ThreadShell>, TaskBoardError>;
    readonly update: (
      threadId: ThreadId,
      change: TaskBoardChange,
      author: TaskNote["author"],
      expectedRevision: number,
    ) => Effect.Effect<TaskBoard, TaskBoardError>;
    readonly subscribe: (threadId: ThreadId) => Stream.Stream<TaskBoard, TaskBoardError>;
    readonly subscribeList: () => Stream.Stream<ReadonlyArray<TaskBoardSummary>, TaskBoardError>;
  }
>()("t3/tasks/TaskBoards") {}

const isTaskBoardError = Schema.is(TaskBoardError);
const empty: TaskBoard = { revision: 0, steps: [], notes: [] };
const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(TaskBoard));
const encode = Schema.encodeEffect(Schema.fromJsonString(TaskBoard));

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const random = yield* SecureRandom.SecureRandom;
  const changes = yield* PubSub.sliding<void>(1);
  const manager = Effect.fn("TaskBoards.manager")(function* (threadId: ThreadId) {
    const shell = yield* threads
      .getThreadShell(threadId)
      .pipe(
        Effect.mapError(
          (cause) => new TaskBoardError({ cause, message: "Could not load the manager." }),
        ),
      );
    if (
      !shell ||
      shell.deletedAt !== null ||
      shell.archivedAt !== null ||
      !isListedThreadLineage(shell.lineage)
    ) {
      return yield* new TaskBoardError({
        message: "Select an active top-level thread as the task manager.",
      });
    }
    return shell;
  });
  const sessions = Effect.fn("TaskBoards.sessions")(function* (threadId: ThreadId) {
    const root = yield* manager(threadId);
    const found = new Map([[threadId, root]]);
    const groupIds = new Set([taskDraftGroupId(threadId)]);
    if (root.group) groupIds.add(root.group.id);
    for (const groupId of groupIds) {
      const snapshot = yield* threads
        .getShellSnapshot({ location: "active", groupId })
        .pipe(
          Effect.mapError(
            (cause) => new TaskBoardError({ cause, message: "Could not load grouped sessions." }),
          ),
        );
      for (const session of snapshot.threads) {
        if (session.group?.id === groupId && isListedThreadLineage(session.lineage))
          found.set(session.id, session);
      }
    }
    const family = yield* threads
      .getShellSnapshot({ location: "active", familyOf: threadId })
      .pipe(
        Effect.mapError(
          (cause) => new TaskBoardError({ cause, message: "Could not load task workers." }),
        ),
      );
    const children = new Map<ThreadId, OrchestrationV2ThreadShell[]>();
    for (const session of family.threads) {
      const parent =
        session.forkedFrom?.type === "run"
          ? session.forkedFrom.threadId
          : session.lineage.relationshipToParent === "subagent" &&
              !session.lineage.sideChat &&
              !isProviderNativeSubagentThread(session)
            ? session.lineage.parentThreadId
            : null;
      if (!parent) continue;
      const siblings = children.get(parent) ?? [];
      siblings.push(session);
      children.set(parent, siblings);
    }
    const queue = new Set([threadId]);
    for (const parent of queue)
      for (const child of children.get(parent) ?? []) {
        found.set(child.id, child);
        queue.add(child.id);
      }
    return [...found.values()];
  });
  const load = Effect.fn("TaskBoards.load")(function* (threadId: ThreadId) {
    const [row] = yield* sql<{
      board_json: string;
    }>`SELECT board_json FROM task_boards WHERE thread_id=${threadId}`;
    return row ? yield* decode(row.board_json) : empty;
  });
  const read = Effect.fn("TaskBoards.read")(function* (threadId: ThreadId) {
    yield* manager(threadId);
    return yield* load(threadId).pipe(
      Effect.mapError(
        (cause) => new TaskBoardError({ cause, message: "Could not read the task." }),
      ),
    );
  });
  const list = Effect.fn("TaskBoards.list")(function* () {
    return yield* sql<TaskBoardSummary>`
      SELECT b.thread_id AS threadId, b.updated_at AS updatedAt, b.total, b.done,
        b.needs_input AS needsInput, b.waiting_for AS waitingFor, b.in_progress AS inProgress
      FROM task_boards b JOIN orchestration_v2_projection_threads t ON b.thread_id=t.thread_id
      WHERE t.deleted_at IS NULL
    `.pipe(
      Effect.mapError(
        (cause) => new TaskBoardError({ cause, message: "Could not read task progress." }),
      ),
    );
  });
  const update = Effect.fn("TaskBoards.update")(function* (
    threadId: ThreadId,
    change: TaskBoardChange,
    author: TaskNote["author"],
    expectedRevision: number,
  ) {
    const requested =
      change.action === "add"
        ? (change.sessionIds ?? [])
        : change.action === "assign"
          ? [change.sessionId]
          : [];
    if (requested.length) {
      const available = new Set((yield* sessions(threadId)).map((s) => s.id));
      if (requested.some((s) => !available.has(s)))
        return yield* new TaskBoardError({ message: "The session must belong to this task." });
    } else yield* manager(threadId);
    const id = yield* random
      .uuidV4()
      .pipe(
        Effect.mapError(
          (cause) => new TaskBoardError({ cause, message: "Could not create a task entry." }),
        ),
      );
    const now = DateTime.formatIso(yield* DateTime.now);
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const board = yield* load(threadId);
          if (board.revision !== expectedRevision) {
            return yield* new TaskBoardError({
              message: "Another session updated the task. Check the latest changes and try again.",
            });
          }
          const next = applyTaskBoardChange(board, change, author, id, now);
          if (isTaskBoardError(next)) return yield* next;
          const json = yield* encode(next);
          if (json.length > 256_000)
            return yield* new TaskBoardError({
              message: "The task is full. Shorten the update or remove a step.",
            });
          const count = (status: TaskStep["status"]) =>
            next.steps.filter((s) => s.status === status).length;
          yield* sql`
            INSERT INTO task_boards(thread_id, board_json, updated_at, total, done, needs_input, waiting_for, in_progress)
            VALUES (${threadId}, ${json}, ${now}, ${next.steps.length}, ${count("done")},
              ${count("needs_input")}, ${count("waiting_for")}, ${count("in_progress")})
            ON CONFLICT(thread_id) DO UPDATE SET board_json=excluded.board_json, updated_at=excluded.updated_at,
              total=excluded.total, done=excluded.done, needs_input=excluded.needs_input,
              waiting_for=excluded.waiting_for, in_progress=excluded.in_progress
          `;
          return next;
        }),
      )
      .pipe(
        Effect.mapError((error) =>
          isTaskBoardError(error)
            ? error
            : new TaskBoardError({ cause: error, message: "Could not save the task." }),
        ),
        Effect.tap(() => PubSub.publish(changes, undefined)),
        Effect.uninterruptible,
      );
  });
  const subscribeTo = <A>(get: Effect.Effect<A, TaskBoardError>) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(changes);
        return Stream.concat(
          Stream.fromEffect(get),
          Stream.fromSubscription(subscription).pipe(Stream.mapEffect(() => get)),
        );
      }),
    );
  return TaskBoards.of({
    read,
    sessions,
    update,
    subscribeList: () => subscribeTo(list()),
    subscribe: (threadId) =>
      subscribeTo(read(threadId)).pipe(Stream.changesWith((a, b) => a.revision === b.revision)),
  });
});
export const layer = Layer.effect(TaskBoards, make);
