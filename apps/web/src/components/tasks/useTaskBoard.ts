import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { executeAtomQuery, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  type ScopedThreadRef,
  type TaskBoard,
  type TaskBoardChange,
  TaskBoardError,
} from "@t3tools/contracts";
import { applyTaskBoardChange } from "@t3tools/shared/taskBoard";
import * as Schema from "effect/Schema";
import { msg, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { randomUUID } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";
import { boardFile, boardPath, boardSupport, readBoardFile } from "./taskBoardFile";
import { refreshTaskSpecs } from "./taskSpecs";

const isTaskBoardError = Schema.is(TaskBoardError);
const empty: TaskBoard = { revision: 0, steps: [], notes: [] };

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
  const fileAtom = supported === false && cwd ? boardFile(environmentId, cwd, threadId) : null;
  const file = useEnvironmentQuery(fileAtom, m);
  const board = supported
    ? query.data
    : file.data?.exists === false
      ? empty
      : file.data && readBoardFile(file.data);
  const readFailure = m(msg("Could not read this file."));
  const error = supported
    ? query.error
    : (file.error ?? (file.data && !board ? readFailure : null));
  const permitted = useAtomValue(serverEnvironment.updateTaskBoard.permissionAtom(environmentId));
  const writable = useAtomValue(projectEnvironment.writeFile.permissionAtom(environmentId));
  const canEdit =
    permitted && (supported === true || (!!fileAtom && writable && !file.data?.readOnly));
  const update = useAtomCommand(serverEnvironment.updateTaskBoard, { reportFailure: false });
  const write = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const [saving, setSaving] = useState(false);
  const mutate = async (change: TaskBoardChange) => {
    if (!board || !canEdit || saving) return false;
    setSaving(true);
    try {
      if (supported) {
        const result = await update({
          environmentId,
          input: { threadId, change, expectedRevision: board.revision },
        });
        if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      } else {
        if (!cwd || !fileAtom || !file.data) return false;
        const fresh = await executeAtomQuery(appAtomRegistry, fileAtom, {
          label: "Check task revision",
          reportFailure: false,
          refresh: true,
        });
        if (fresh._tag === "Failure") throw squashAtomCommandFailure(fresh);
        if (
          fresh.value.truncated ||
          fresh.value.readOnly ||
          fresh.value.exists !== file.data.exists ||
          fresh.value.contents !== file.data.contents
        ) {
          throw new Error(gt`Could not save the task`);
        }
        const updatedAt = new Date().toISOString();
        const next = applyTaskBoardChange(board, change, "user", randomUUID(), updatedAt);
        if (isTaskBoardError(next)) throw next;
        const contents = JSON.stringify({ ...next, updatedAt }, null, 2) + "\n";
        if (new TextEncoder().encode(contents).length > 1024 * 1024)
          throw new Error(m(msg("This file is too large to preview.")));
        const result = await write({
          environmentId,
          input: { cwd, relativePath: boardPath(threadId), contents },
        });
        if (result._tag === "Failure") throw squashAtomCommandFailure(result);
        file.refresh();
        if (file.data.exists === false) refreshTaskSpecs(environmentId, cwd);
      }
      return true;
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt`Could not save the task`,
        description: thrownErrorMessage(cause, m) ?? gt`An error occurred.`,
      });
      return false;
    } finally {
      setSaving(false);
    }
  };
  return { board, error, canEdit, saving, mutate };
}
