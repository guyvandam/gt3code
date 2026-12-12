import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { msg, T } from "gt-react";

import { resolveThreadStatusPill, type ThreadStatusPill } from "../Sidebar.logic";
import { ThreadStatusLabel } from "../ThreadStatusIndicators";
import { Badge } from "../ui/badge";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import type { ReactElement } from "react";
import type { FinishedWorker, TaskSession } from "./tasks.logic";

const IDLE_PILL: ThreadStatusPill = {
  label: msg("Idle"),
  colorClass: "text-muted-foreground",
  dotClass: "bg-muted-foreground/50",
  pulse: false,
};

/** The sidebar's status, or Idle where the sidebar shows none. */
export function TaskStatus({
  shell,
  compact = false,
}: {
  readonly shell: EnvironmentThreadShell;
  readonly compact?: boolean;
}) {
  return (
    <ThreadStatusLabel
      status={resolveThreadStatusPill({ thread: shell }) ?? IDLE_PILL}
      compact={compact}
    />
  );
}

const WORKER_STATUS_PILLS: Record<FinishedWorker["status"], ThreadStatusPill> = {
  idle: IDLE_PILL,
  pending: {
    label: msg("Working"),
    colorClass: "text-sky-600 dark:text-sky-300/80",
    dotClass: "bg-sky-500 dark:bg-sky-300/80",
    pulse: false,
  },
  running: {
    label: msg("Working"),
    colorClass: "text-sky-600 dark:text-sky-300/80",
    dotClass: "bg-sky-500 dark:bg-sky-300/80",
    pulse: false,
  },
  waiting: { ...IDLE_PILL, label: msg("Waiting") },
  completed: {
    label: msg("Done"),
    colorClass: "text-emerald-600 dark:text-emerald-300/90",
    dotClass: "bg-emerald-500 dark:bg-emerald-300/90",
    pulse: false,
  },
  failed: {
    label: msg("Failed"),
    colorClass: "text-red-600 dark:text-red-300/90",
    dotClass: "bg-red-500 dark:bg-red-300/90",
    pulse: false,
  },
  cancelled: { ...IDLE_PILL, label: msg("Stopped") },
  interrupted: { ...IDLE_PILL, label: msg("Stopped") },
};

/** A session's status: from its shell, or from the manager's record of a finished worker. */
export function SessionStatus({
  session,
  compact = false,
}: {
  readonly session: TaskSession;
  readonly compact?: boolean;
}) {
  return session.shell !== null ? (
    <TaskStatus shell={session.shell} compact={compact} />
  ) : (
    <ThreadStatusLabel
      status={WORKER_STATUS_PILLS[session.workerStatus ?? "completed"]}
      compact={compact}
    />
  );
}

export function WorkerTag() {
  return (
    <Badge variant="info" size="sm">
      <T context="tag on a thread a manager thread started to do part of a task">worker</T>
    </Badge>
  );
}

export function ManagerTag() {
  return (
    <Badge variant="secondary" size="sm">
      <T context="tag on the thread that runs a task and starts its workers">manager</T>
    </Badge>
  );
}

export function ForkTag() {
  return (
    <Badge variant="secondary" size="sm">
      <T context="tag on a thread forked from a task's thread">fork</T>
    </Badge>
  );
}

export function SessionTag() {
  return (
    <Badge variant="outline" size="sm">
      <T context="tag on a thread added to a task from the task's page">session</T>
    </Badge>
  );
}

/** Why a thread in a worktree cannot open its spec: the side panel opens paths in its checkout. */
export function SpecInWorktreeReason() {
  return (
    <T>
      The spec is in the project folder. This thread runs in a worktree, so the side panel cannot
      open it.
    </T>
  );
}

/** One line of text cut at the end, with the whole text in a tooltip. */
export function TruncatedText(props: {
  readonly text: string;
  readonly render: ReactElement<{ className?: string }>;
}) {
  return (
    <SharedTooltipTrigger render={props.render} label={props.text}>
      {props.text}
    </SharedTooltipTrigger>
  );
}
