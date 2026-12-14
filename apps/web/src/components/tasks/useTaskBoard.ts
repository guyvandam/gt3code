import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef, TaskBoardChange } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";

export function useTaskBoard({ environmentId, threadId }: ScopedThreadRef) {
  const gt = useGT();
  const m = useMessages();
  const query = useEnvironmentQuery(
    serverEnvironment.taskBoardLive({ environmentId, input: { threadId } }),
    m,
  );
  const canEdit = useAtomValue(serverEnvironment.updateTaskBoard.permissionAtom(environmentId));
  const update = useAtomCommand(serverEnvironment.updateTaskBoard, { reportFailure: false });
  const [saving, setSaving] = useState(false);
  const mutate = async (change: TaskBoardChange) => {
    if (!query.data || !canEdit || saving) return false;
    setSaving(true);
    const result = await update({
      environmentId,
      input: { threadId, change, expectedRevision: query.data.revision },
    });
    setSaving(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Could not save the task`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
      });
      return false;
    }
    return true;
  };
  return { board: query.data, error: query.error, canEdit, saving, mutate };
}
