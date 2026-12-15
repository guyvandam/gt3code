import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useGT } from "gt-react";

import { isThreadBusy, taskSessions, type Task } from "../tasks/tasks.logic";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** Added sessions and forks; workers show with their own session, not as task rows. */
export const sidebarSessions = (task: Task): EnvironmentThreadShell[] =>
  taskSessions(task).flatMap((session) =>
    session.kind === "worker" || session.shell === null ? [] : [session.shell],
  );

/** A ring that fills as the task's sessions finish. */
export function TaskProgressRing(props: { readonly task: Task }) {
  const gt = useGT();
  const sessions = sidebarSessions(props.task);
  const progress = props.task.progress;
  const total = progress?.total || sessions.length;
  const done = progress?.total
    ? progress.done
    : sessions.filter((shell) => !isThreadBusy(shell)).length;
  const circumference = 2 * Math.PI * 5;
  return (
    <SharedTooltipTrigger
      render={<span className="flex shrink-0 items-center text-primary" />}
      label={
        progress?.total
          ? gt`${{ done }} of ${{ total }} done`
          : total === 0
            ? gt({ context: "sidebar task progress" })`No sessions yet`
            : gt({ context: "sidebar task progress" })`${{ done }} of ${{ total }} sessions done`
      }
    >
      <svg aria-hidden viewBox="0 0 14 14" className="size-3.5 -rotate-90">
        <circle
          cx="7"
          cy="7"
          r="5"
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.4}
          strokeWidth={2}
        />
        {/* A round cap draws a dot even at zero length. */}
        {done === 0 ? null : (
          <circle
            cx="7"
            cy="7"
            r="5"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeDasharray={`${(circumference * done) / total} ${circumference}`}
          />
        )}
      </svg>
    </SharedTooltipTrigger>
  );
}

/**
 * The tinted block with a start-edge rail that holds a task row and its sessions. It rings while a
 * dragged thread is over it, to show a drop adds the thread to the task.
 */
export const TASK_BLOCK_CLASS_NAME =
  "relative rounded-md bg-primary/6 before:pointer-events-none before:absolute before:z-20 before:inset-y-1 before:start-0 before:w-0.5 before:rounded-full before:bg-primary data-thread-move-over:bg-primary/12 data-thread-move-over:ring-1 data-thread-move-over:ring-inset data-thread-move-over:ring-primary/70";
