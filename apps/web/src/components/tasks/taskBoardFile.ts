import {
  type EnvironmentId,
  IsoDateTime,
  type ProjectReadFileResult,
  TaskBoard,
  TaskBoardChange,
  TaskBoardError,
  type TaskBoardSummary,
  ThreadId,
} from "@t3tools/contracts";
import { applyTaskBoardChange } from "@t3tools/shared/taskBoard";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";

import { projectEnvironment } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { TASK_SPEC_ROOT } from "./tasks.logic";

export const boardSupport = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const config = get(serverEnvironment.configValueAtom(environmentId));
    return config === null ? null : config.taskBoards === true;
  }),
);

/**
 * The desktop shell supplies the server, so a custom frontend can run on a host without board
 * RPCs. There a task's board is two files, because the host cannot compare before it writes: the
 * agents' `steps.py` writes `steps`, and this app writes the user's changes to `edits`.
 */
type BoardFileKind = "steps" | "edits";
const suffixes = { steps: ".steps.json", edits: ".steps.edits.json" } as const;

export const boardPath = (threadId: ThreadId, kind: BoardFileKind) =>
  `${TASK_SPEC_ROOT}/${encodeURIComponent(threadId)}${suffixes[kind]}`;

const BOARD_PATH = /^\.t3\/specs\/([^/]+)\.steps(?:\.edits)?\.json$/;

/** The thread a board file belongs to, or null for any other path. */
export function boardManager(path: string): ThreadId | null {
  const match = BOARD_PATH.exec(path);
  if (match === null) return null;
  try {
    return ThreadId.make(decodeURIComponent(match[1]!));
  } catch {
    return null;
  }
}

export const boardFile = (
  environmentId: EnvironmentId,
  cwd: string,
  threadId: ThreadId,
  kind: BoardFileKind,
) =>
  projectEnvironment.readFile({
    environmentId,
    input: { cwd, relativePath: boardPath(threadId, kind), allowMissing: true },
  });

const watchedFile = Atom.family((key: string) => {
  const [environmentId, cwd, threadId, kind] = JSON.parse(key) as Parameters<typeof boardFile>;
  return boardFile(environmentId, cwd, threadId, kind).pipe(Atom.withRefresh("3 seconds"));
});

/** Reads the file again while it is on screen: agents write it, and the host sends no event. */
export const watchedBoardFile = (...file: Parameters<typeof boardFile>) =>
  watchedFile(JSON.stringify(file));

const isTaskBoardError = Schema.is(TaskBoardError);

const decodeSteps = Schema.decodeUnknownResult(
  Schema.fromJsonString(
    Schema.Struct({
      ...TaskBoard.fields,
      updatedAt: IsoDateTime,
      /** The user's edits `steps.py` already put into this file. */
      appliedEdits: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  ),
);

const TaskBoardEdit = Schema.Struct({
  id: Schema.String,
  createdAt: IsoDateTime,
  change: TaskBoardChange,
});
type TaskBoardEdit = typeof TaskBoardEdit.Type;

const decodeEdits = Schema.decodeUnknownResult(
  Schema.fromJsonString(Schema.Struct({ edits: Schema.Array(TaskBoardEdit) })),
);

export interface FileBoard {
  readonly board: TaskBoard;
  readonly updatedAt: string;
  /** The user's edits that are not in the steps file yet, oldest first. */
  readonly edits: ReadonlyArray<TaskBoardEdit>;
}

export class InvalidBoardFile {
  constructor(
    readonly path: string,
    readonly reason: string,
  ) {}
}

/** The agents' steps with the user's newer edits on top. */
export function readBoardFiles(
  stepsFile: ProjectReadFileResult,
  editsFile: ProjectReadFileResult,
): FileBoard | InvalidBoardFile {
  const steps = stepsFile.exists === false ? null : decodeSteps(stepsFile.contents);
  if (steps !== null && Result.isFailure(steps)) {
    return new InvalidBoardFile(stepsFile.relativePath, steps.failure.message);
  }
  const saved = editsFile.exists === false ? null : decodeEdits(editsFile.contents);
  if (saved !== null && Result.isFailure(saved)) {
    return new InvalidBoardFile(editsFile.relativePath, saved.failure.message);
  }
  const {
    revision,
    steps: list,
    notes,
    updatedAt,
    appliedEdits = [],
  } = steps?.success ?? {
    revision: 0,
    steps: [],
    notes: [],
    updatedAt: "",
  };
  const edits = (saved?.success.edits ?? []).filter((edit) => !appliedEdits.includes(edit.id));
  return edits.reduce<FileBoard>(
    (file, edit) => {
      const next = applyTaskBoardChange(file.board, edit.change, "user", edit.id, edit.createdAt);
      // The agent removed the step this edit is about.
      if (isTaskBoardError(next)) return file;
      return {
        edits,
        board: next,
        updatedAt: edit.createdAt > file.updatedAt ? edit.createdAt : file.updatedAt,
      };
    },
    { board: { revision, steps: list, notes }, updatedAt, edits },
  );
}

/** The edits file with one more change, or the reason the change cannot apply. */
export function addBoardEdit(
  file: FileBoard,
  change: TaskBoardChange,
  id: string,
  createdAt: string,
): string | TaskBoardError {
  const next = applyTaskBoardChange(file.board, change, "user", id, createdAt);
  if (isTaskBoardError(next)) return next;
  return `${JSON.stringify({ edits: [...file.edits, { id, createdAt, change }] }, null, 2)}\n`;
}

export function summarizeBoard(threadId: ThreadId, file: FileBoard): TaskBoardSummary {
  const count = (status: TaskBoard["steps"][number]["status"]) =>
    file.board.steps.filter((step) => step.status === status).length;
  return {
    threadId,
    updatedAt: file.updatedAt,
    total: file.board.steps.length,
    done: count("done"),
    inProgress: count("in_progress"),
    needsInput: count("needs_input"),
    waitingFor: count("waiting_for"),
  };
}
