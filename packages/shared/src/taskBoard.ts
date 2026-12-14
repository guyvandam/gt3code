import {
  type TaskBoard,
  type TaskBoardChange,
  TaskBoardError,
  type TaskNote,
  type TaskStep,
} from "@t3tools/contracts";

export function applyTaskBoardChange(
  board: TaskBoard,
  change: TaskBoardChange,
  author: TaskNote["author"],
  id: string,
  createdAt: string,
): TaskBoard | TaskBoardError {
  const revision = board.revision + 1;
  const step =
    change.action === "add" ? undefined : board.steps.find((s) => s.id === change.stepId);
  if ("stepId" in change && change.stepId !== undefined && !step) {
    return new TaskBoardError({ message: "This step no longer exists." });
  }
  if (change.action === "comment" || change.action === "note") {
    const note = {
      id,
      kind: change.action,
      text: change.text,
      author,
      createdAt,
      ...(step ? { stepId: step.id } : {}),
    };
    return { ...board, revision, notes: [...board.notes, note] };
  }
  if (change.action === "remove") {
    return { ...board, revision, steps: board.steps.filter((s) => s.id !== change.stepId) };
  }
  let next: TaskStep;
  if (change.action === "add") {
    next = {
      id,
      title: change.title,
      status: change.status,
      detail: change.detail,
      sessionIds: [...new Set(change.sessionIds)],
    };
  } else if (step && change.action === "update") {
    next = {
      ...step,
      title: change.title ?? step.title,
      status: change.status ?? step.status,
      detail: change.detail ?? (change.status && change.status !== step.status ? "" : step.detail),
    };
  } else if (step && (change.action === "assign" || change.action === "unassign")) {
    const sessionIds = step.sessionIds.filter((s) => s !== change.sessionId);
    if (change.action === "assign") sessionIds.push(change.sessionId);
    next = { ...step, sessionIds };
  } else {
    return new TaskBoardError({ message: "This step no longer exists." });
  }
  if ((next.status === "needs_input" || next.status === "waiting_for") && !next.detail.trim()) {
    return new TaskBoardError({ message: "Include the question or the dependency in detail." });
  }
  if (next.sessionIds.length > 64)
    return new TaskBoardError({ message: "A step can have up to 64 sessions." });
  // Move a session in the same revision so the old and new steps never both own it.
  const claimed = new Set(next.sessionIds);
  const steps = board.steps.map((s) =>
    s.id === next.id ? next : { ...s, sessionIds: s.sessionIds.filter((sid) => !claimed.has(sid)) },
  );
  if (change.action === "add") steps.push(next);
  return { ...board, revision, steps };
}
