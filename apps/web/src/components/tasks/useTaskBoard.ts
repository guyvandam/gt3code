import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { executeAtomQuery, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ScopedThreadRef, TaskBoardChange, ThreadId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { randomUUID } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";
import {
  addBoardEdit,
  boardFile,
  boardPath,
  boardSupport,
  InvalidBoardFile,
  readBoardFiles,
  watchedBoardFile,
} from "./taskBoardFile";
import { refreshTaskSpecs } from "./taskSpecs";

/** The files as they are now, so a save keeps what was written since the last watched read. */
async function readLatestFiles(environmentId: EnvironmentId, cwd: string, threadId: ThreadId) {
  const read = async (kind: "steps" | "edits") => {
    const result = await executeAtomQuery(
      appAtomRegistry,
      boardFile(environmentId, cwd, threadId, kind),
      { label: "Read the task's latest steps", reportFailure: false, refresh: true },
    );
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    return result.value;
  };
  return readBoardFiles(...(await Promise.all([read("steps"), read("edits")])));
}

export function useTaskBoard(
  { environmentId, threadId }: ScopedThreadRef,
  cwd: string | undefined,
) {
  const gt = useGT();
  const m = useMessages();
  const supported = useAtomValue(boardSupport(environmentId));
  const query = useEnvironmentQuery(
    supported ? serverEnvironment.taskBoardLive({ environmentId, input: { threadId } }) : null,
    m,
  );
  const inFiles = supported === false && cwd !== undefined;
  const steps = useEnvironmentQuery(
    inFiles ? watchedBoardFile(environmentId, cwd, threadId, "steps") : null,
    m,
  );
  const edits = useEnvironmentQuery(
    inFiles ? watchedBoardFile(environmentId, cwd, threadId, "edits") : null,
    m,
  );
  const explain = (file: InvalidBoardFile) =>
    gt`The steps file is not valid. ${{ path: file.path }}: ${{ reason: file.reason }}`;
  const read = steps.data && edits.data ? readBoardFiles(steps.data, edits.data) : null;
  const invalid = read instanceof InvalidBoardFile ? read : null;
  const file = read instanceof InvalidBoardFile ? null : read;
  const board = inFiles ? (file?.board ?? null) : query.data;
  const error = inFiles
    ? (steps.error ?? edits.error ?? (invalid && explain(invalid)))
    : query.error;
  const permitted = useAtomValue(serverEnvironment.updateTaskBoard.permissionAtom(environmentId));
  const writable = useAtomValue(projectEnvironment.writeFile.permissionAtom(environmentId));
  const canEdit =
    permitted && (supported === true || (inFiles && writable && !edits.data?.readOnly));
  const update = useAtomCommand(serverEnvironment.updateTaskBoard, { reportFailure: false });
  const write = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const [saving, setSaving] = useState(false);

  const mutate = async (change: TaskBoardChange) => {
    if (!board || !canEdit || saving) return false;
    setSaving(true);
    const save = inFiles
      ? readLatestFiles(environmentId, cwd, threadId).then((latest) => {
          if (latest instanceof InvalidBoardFile) throw new Error(explain(latest));
          const contents = addBoardEdit(latest, change, randomUUID(), new Date().toISOString());
          if (typeof contents !== "string") throw contents;
          const relativePath = boardPath(threadId, "edits");
          return write({ environmentId, input: { cwd, relativePath, contents } });
        })
      : update({
          environmentId,
          input: { threadId, change, expectedRevision: board.revision },
        });
    const failure = await save.then(
      (result) => (result._tag === "Failure" ? { cause: squashAtomCommandFailure(result) } : null),
      (cause: unknown) => ({ cause }),
    );
    setSaving(false);
    if (failure !== null) {
      toastManager.add({
        type: "error",
        title: gt`Could not save the task`,
        description: thrownErrorMessage(failure.cause, m) ?? gt`An error occurred.`,
      });
      return false;
    }
    if (inFiles) {
      edits.refresh();
      if (edits.data?.exists === false) refreshTaskSpecs(environmentId, cwd);
    }
    return true;
  };
  const retry = () => {
    if (!inFiles) return query.refresh();
    steps.refresh();
    edits.refresh();
  };
  return { board, error, retry, canEdit, saving, mutate };
}
