import {
  type EnvironmentId,
  type ProjectReadFileResult,
  TaskBoard,
  ThreadId,
  type TaskBoardSummary,
  IsoDateTime,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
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

// The desktop shell supplies the server. A custom frontend can run on a host without board RPCs.
const suffix = ".steps.json";
export const boardPath = (threadId: ThreadId) =>
  `${TASK_SPEC_ROOT}/${encodeURIComponent(threadId)}${suffix}`;

export function boardManager(path: string) {
  if (!path.startsWith(TASK_SPEC_ROOT + "/") || !path.endsWith(suffix)) return null;
  try {
    const id = ThreadId.make(
      decodeURIComponent(path.slice(TASK_SPEC_ROOT.length + 1, -suffix.length)),
    );
    return boardPath(id) === path ? id : null;
  } catch {
    return null;
  }
}

export const boardFile = (environmentId: EnvironmentId, cwd: string, threadId: ThreadId) =>
  projectEnvironment.readFile({
    environmentId,
    input: { cwd, relativePath: boardPath(threadId), allowMissing: true },
  });

const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      ...TaskBoard.fields,
      updatedAt: IsoDateTime,
    }),
  ),
);
export function readBoardFile(file: ProjectReadFileResult) {
  if (file.truncated || file.exists === false) return null;
  return Option.getOrNull(decode(file.contents));
}

export function summarizeBoardFile(
  threadId: ThreadId,
  file: ProjectReadFileResult,
): TaskBoardSummary | null {
  const board = readBoardFile(file);
  if (!board) return null;
  const count = (status: TaskBoard["steps"][number]["status"]) =>
    board.steps.filter((step) => step.status === status).length;
  return {
    threadId,
    updatedAt: board.updatedAt,
    total: board.steps.length,
    done: count("done"),
    inProgress: count("in_progress"),
    needsInput: count("needs_input"),
    waitingFor: count("waiting_for"),
  };
}
