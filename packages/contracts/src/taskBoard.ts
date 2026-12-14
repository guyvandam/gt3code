import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  NonNegativeInt,
  ThreadId,
  TrimmedNonEmptyString,
  TrimmedString,
} from "./baseSchemas.ts";

export const TaskStepStatus = Schema.Literals([
  "todo",
  "in_progress",
  "needs_input",
  "waiting_for",
  "done",
]);
export type TaskStepStatus = typeof TaskStepStatus.Type;

const title = TrimmedNonEmptyString.check(Schema.isMaxLength(160));
const detail = TrimmedString.check(Schema.isMaxLength(500));
const text = TrimmedNonEmptyString.check(Schema.isMaxLength(4000));
const stepId = TrimmedNonEmptyString.check(Schema.isMaxLength(64));
const sessionIds = Schema.Array(ThreadId).check(Schema.isMaxLength(64));
const noteKind = Schema.Literals(["note", "comment"]);

export const TaskStep = Schema.Struct({
  id: stepId,
  title,
  status: TaskStepStatus,
  detail,
  sessionIds,
});
export type TaskStep = typeof TaskStep.Type;

export const TaskNote = Schema.Struct({
  id: stepId,
  stepId: Schema.optionalKey(stepId),
  kind: noteKind,
  text,
  author: Schema.Literals(["user", "agent"]),
  createdAt: IsoDateTime,
});
export type TaskNote = typeof TaskNote.Type;

export const TaskBoard = Schema.Struct({
  revision: NonNegativeInt,
  steps: Schema.Array(TaskStep),
  notes: Schema.Array(TaskNote),
});
export type TaskBoard = typeof TaskBoard.Type;

export const TaskBoardSummary = Schema.Struct({
  threadId: ThreadId,
  updatedAt: IsoDateTime,
  total: NonNegativeInt,
  done: NonNegativeInt,
  needsInput: NonNegativeInt,
  waitingFor: NonNegativeInt,
  inProgress: NonNegativeInt,
});
export type TaskBoardSummary = typeof TaskBoardSummary.Type;

export const TaskBoardChange = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("add"),
    title,
    status: TaskStepStatus,
    detail,
    sessionIds: Schema.optionalKey(sessionIds),
  }),
  Schema.Struct({
    action: Schema.Literal("update"),
    stepId,
    title: Schema.optionalKey(title),
    status: Schema.optionalKey(TaskStepStatus),
    detail: Schema.optionalKey(detail),
  }),
  Schema.Struct({ action: Schema.Literal("assign"), stepId, sessionId: ThreadId }),
  Schema.Struct({ action: Schema.Literal("unassign"), stepId, sessionId: ThreadId }),
  Schema.Struct({ action: Schema.Literal("note"), stepId: Schema.optionalKey(stepId), text }),
  Schema.Struct({ action: Schema.Literal("comment"), stepId: Schema.optionalKey(stepId), text }),
  Schema.Struct({ action: Schema.Literal("remove"), stepId }),
]);
export type TaskBoardChange = typeof TaskBoardChange.Type;

export class TaskBoardError extends Schema.TaggedError<TaskBoardError>()("TaskBoardError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

// A draft can join its manager before the manager starts a group of its own.
export const taskDraftGroupId = (managerId: ThreadId) =>
  `task-${managerId.replace(/[^a-zA-Z0-9_-]/g, "-")}`.slice(0, 64);
