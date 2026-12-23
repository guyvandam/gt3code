import { Tabs } from "@base-ui/react/tabs";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  threadRuntimeIsActive,
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { subagentDetailPreview } from "@t3tools/client-runtime/state/subagent-display";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowUpRightIcon,
  BookOpenIcon,
  BotIcon,
  ListTodoIcon,
  MessageSquareIcon,
  StickyNoteIcon,
  FileTextIcon,
  GitBranchIcon,
  MessageCircleQuestionIcon,
  PencilIcon,
  PlusIcon,
  RotateCwIcon,
  Link2OffIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useProject, useQuietThreadProjection, useThreadShell } from "../../state/entities";
import { useEnvironment } from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { ChildThreadApprovals } from "../chat/ChildThreadApprovals";
import { formatCompactPreview } from "../chat/ThreadSubagentsPanel";
import { FileMarkdownPreview } from "../files/FileMarkdownPreview";
import { useProjectFileQuery } from "../files/projectFilesQueryState";
import { RelativeTimeLabel, WorkingDuration } from "../sidebar/SidebarThreadRow";
import { ungrouped, useSetThreadGroups } from "../ThreadGroupDialog";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import {
  taskGroup,
  taskSpecPath,
  type Task,
  type TaskSession,
  type TaskSessionKind,
  type TaskWorker,
} from "./tasks.logic";
import { SessionStepPicker, TaskNotes, TaskSteps, type StepSession } from "./TaskSteps";
import { CollectSessions } from "./CollectSessions";
import { useTaskBoard } from "./useTaskBoard";
import { refreshTaskSpecs, useOpenTaskThread, useTaskSessions } from "./taskSpecs";
import {
  ForkTag,
  ManagerTag,
  SessionStatus,
  SpecInWorktreeReason,
  SessionTag,
  TaskStatus,
  TruncatedText,
  WorkerTag,
} from "./TaskPresentation";
import { resolveWorkingStartedAt } from "../Sidebar.logic";

const DEPTH_MARGIN = ["", "ms-6", "ms-12"] as const;

const SESSION_TAGS: Record<TaskSessionKind, ReactNode> = {
  fork: <ForkTag />,
  worker: <WorkerTag />,
  session: <SessionTag />,
};

/** A session of a task, or its manager. */
function ThreadCard(props: {
  readonly worker: TaskWorker;
  readonly tag: ReactNode;
  readonly assignment: ReactNode;
  /** Set for a session the user added, which can leave the task. */
  readonly onRemove?: () => void;
}) {
  const gt = useGT();
  const openThread = useOpenTaskThread();
  const ref = scopeThreadRef(props.worker.shell.environmentId, props.worker.shell.id);
  // The live shell: preview and elapsed time move while the thread streams.
  const shell = useThreadShell(ref) ?? props.worker.shell;
  // The parent's task record carries the worker's progress and result.
  const parentThreadId = shell.lineage.parentThreadId;
  const task = useQuietThreadProjection(
    parentThreadId === null ? null : scopeThreadRef(shell.environmentId, parentThreadId),
  )?.projection.subagents.findLast((subagent) => subagent.childThreadId === shell.id);
  const preview = task === undefined ? null : formatCompactPreview(subagentDetailPreview(task));
  const running = threadRuntimeIsActive(shell.runtime);
  const checkout = shell.worktreePath ?? shell.branch;
  return (
    <article
      aria-label={shell.title}
      className={`rounded-xl border bg-card p-3 ${DEPTH_MARGIN[Math.min(props.worker.depth, DEPTH_MARGIN.length - 1)]}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <TaskStatus shell={shell} />
        {props.tag}
        <TruncatedText
          text={shell.title}
          render={<h4 dir="auto" className="min-w-0 flex-1 truncate font-medium text-sm" />}
        />
        {props.onRemove ? (
          <SharedTooltipTrigger
            render={
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={gt`Remove from task`}
                onClick={props.onRemove}
              />
            }
            label={gt`Remove from task`}
          >
            <Link2OffIcon aria-hidden />
          </SharedTooltipTrigger>
        ) : null}
        <Button size="sm" variant="outline" onClick={() => openThread(ref)}>
          <T>Open</T>
          <ArrowUpRightIcon />
        </Button>
      </div>
      <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs">
        {props.assignment}
        <span className="truncate font-mono">{shell.modelSelection.model}</span>
        {checkout ? (
          <span className="inline-flex min-w-0 items-center gap-1">
            <GitBranchIcon aria-hidden className="size-3 shrink-0" />
            <TruncatedText text={shell.branch ?? checkout} render={<span className="truncate" />} />
          </span>
        ) : null}
        <span className="whitespace-nowrap tabular-nums">
          {running ? (
            <WorkingDuration
              environmentId={shell.environmentId}
              startedAt={resolveWorkingStartedAt(shell)}
            />
          ) : (
            <RelativeTimeLabel timestamp={shell.updatedAt} />
          )}
        </span>
      </div>
      {preview ? (
        <p dir="auto" className="mt-2 line-clamp-2 select-text text-muted-foreground text-sm">
          {preview}
        </p>
      ) : null}
      {shell.hasPendingUserInput ? (
        <div className="mt-2 flex items-center gap-2 rounded-lg bg-info/8 px-3 py-2 text-info-foreground text-sm dark:bg-info/16">
          <MessageCircleQuestionIcon aria-hidden className="size-4 shrink-0" />
          <span className="flex-1">
            <T>This session is waiting for your answer.</T>
          </span>
          <Button
            size="sm"
            onClick={() => openThread(ref)}
            aria-label={gt`Answer ${{ title: shell.title }}`}
          >
            <T>Answer</T>
          </Button>
        </div>
      ) : null}
    </article>
  );
}

/** The task's spec, its wiki: shown here, edited in the manager's side panel. */
function TaskSpecSection(props: {
  readonly task: Task;
  readonly manager: EnvironmentThreadShell;
  readonly project: EnvironmentProject | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const openThread = useOpenTaskThread();
  const writeFile = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const [adding, setAdding] = useState(false);
  const { manager, project } = props;
  const managerRef = scopeThreadRef(manager.environmentId, manager.id);
  const specPath = props.task.spec?.path ?? null;
  const cwd = project?.workspaceRoot ?? "";
  const file = useProjectFileQuery(
    manager.environmentId,
    cwd,
    specPath,
    specPath !== null && project !== null,
  );
  const editReason =
    project === null ? (
      gt`The task's project is not available.`
    ) : manager.worktreePath !== null ? (
      <SpecInWorktreeReason />
    ) : null;

  const addSpec = async () => {
    if (project === null) return;
    setAdding(true);
    const path = taskSpecPath(manager.id);
    const written = await writeFile({
      environmentId: manager.environmentId,
      input: { cwd, relativePath: path, contents: `# ${manager.title}\n` },
    });
    setAdding(false);
    if (written._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Could not add the spec`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(written), m) ?? gt`An error occurred.`,
      });
      return;
    }
    refreshTaskSpecs(manager.environmentId, cwd);
    if (manager.worktreePath === null) openThread(managerRef, path);
  };

  return (
    <section aria-labelledby="task-spec-heading" className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h3 id="task-spec-heading" className="flex-1 font-medium text-sm">
          <T context="section title, the task's spec document">Spec</T>
        </h3>
        {specPath === null ? null : (
          <SharedTooltipTrigger
            render={
              <Button
                size="sm"
                variant="outline"
                disabled={editReason !== null}
                onClick={() => openThread(managerRef, specPath)}
              />
            }
            label={editReason ?? specPath}
          >
            <PencilIcon />
            <T context="button, opens the task's spec file to edit it">Edit</T>
          </SharedTooltipTrigger>
        )}
      </div>
      <div className="rounded-xl border bg-card">
        {specPath === null ? (
          <div className="flex items-center gap-3 p-4">
            <p className="flex-1 text-muted-foreground text-sm">
              <T>This task has no spec yet.</T>
            </p>
            <SharedTooltipTrigger
              render={
                <Button
                  size="sm"
                  variant="outline"
                  disabled={project === null || adding}
                  onClick={() => void addSpec()}
                />
              }
              label={project === null ? gt`The task's project is not available.` : null}
            >
              <FileTextIcon aria-hidden />
              <T>Add spec</T>
            </SharedTooltipTrigger>
          </div>
        ) : file.data !== null ? (
          <FileMarkdownPreview
            cwd={cwd}
            relativePath={specPath}
            text={file.data.contents}
            threadRef={managerRef}
            workspaceMutationId={null}
            className="px-5 py-4"
          />
        ) : file.isPending ? (
          <div role="status" className="flex items-center gap-2 p-4 text-muted-foreground text-sm">
            <Spinner aria-hidden />
            <T>Loading the spec…</T>
          </div>
        ) : (
          <div className="flex items-center gap-3 p-4">
            <p role="alert" className="flex-1 text-destructive-foreground text-sm">
              {file.error ?? gt`Could not read the spec.`}
            </p>
            <Button size="sm" variant="outline" onClick={file.refresh}>
              <RotateCwIcon />
              <T>Retry</T>
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

/** A finished worker the server no longer sends a shell for. */
function FinishedWorkerCard(props: {
  readonly environmentId: EnvironmentId;
  readonly session: TaskSession;
}) {
  const openThread = useOpenTaskThread();
  return (
    <article
      aria-label={props.session.title}
      className="flex min-w-0 items-center gap-2 rounded-xl border bg-card p-3"
    >
      <SessionStatus session={props.session} />
      <WorkerTag />
      <TruncatedText
        text={props.session.title}
        render={<h4 dir="auto" className="min-w-0 flex-1 truncate font-medium text-sm" />}
      />
      <Button
        size="sm"
        variant="outline"
        onClick={() => openThread(scopeThreadRef(props.environmentId, props.session.threadId))}
      >
        <T>Open</T>
        <ArrowUpRightIcon />
      </Button>
    </article>
  );
}

interface TaskDetailProps {
  readonly task: Task;
  readonly projectName?: string;
  readonly titlePicker?: ReactNode;
}

export function TaskDetail(props: TaskDetailProps) {
  return <TaskDetailBody key={props.task.key} {...props} />;
}

function TaskDetailBody(props: TaskDetailProps) {
  const gt = useGT();
  const openThread = useOpenTaskThread();
  const managerRef = scopeThreadRef(props.task.manager.environmentId, props.task.manager.id);
  const manager = useThreadShell(managerRef) ?? props.task.manager;
  const project = useProject(scopeProjectRef(manager.environmentId, manager.projectId));
  const openDraft = useNewThreadHandler();
  // With Thread groups off, the server starts the thread ungrouped, so it would not join the task.
  const groupsEnabled =
    useEnvironment(manager.environmentId)?.serverConfig?.settings.threadGroupsEnabled === true;
  const newSessionReason =
    project === null ? (
      gt`The task's project is not available.`
    ) : !groupsEnabled ? (
      <T>
        Turn on Thread groups in Settings → Labs. A task keeps the sessions you add to it in a
        thread group.
      </T>
    ) : null;
  const setGroups = useSetThreadGroups();
  const removeFromTask = (shell: EnvironmentThreadShell) => () =>
    void setGroups(ungrouped([shell]));
  const allSessions = useTaskSessions(props.task);
  const sessions = [...new Map(allSessions.map((session) => [session.threadId, session])).values()];
  const [tab, setTab] = useState("steps");
  const [adding, setAdding] = useState(false);
  const { board, saving, error, retry, canEdit, mutate } = useTaskBoard(
    managerRef,
    project?.workspaceRoot,
  );
  const controls = board && { board, canEdit, saving, mutate };
  const steps = board?.steps ?? [];
  const done = steps.filter((step) => step.status === "done").length;
  const pendingAction = (shell: EnvironmentThreadShell | null) =>
    shell?.hasPendingApprovals
      ? gt`Review approval`
      : shell?.hasPendingUserInput
        ? gt`Answer`
        : null;
  const choices: StepSession[] = [
    {
      id: manager.id,
      environmentId: manager.environmentId,
      title: gt`Manager`,
      pending: pendingAction(manager),
    },
    ...sessions.map((session) => ({
      id: session.threadId,
      environmentId: session.shell?.environmentId ?? manager.environmentId,
      title: session.title,
      pending: pendingAction(session.shell),
      finished: session.shell === null,
    })),
  ];
  const assignment = (shell: EnvironmentThreadShell) => {
    const session = choices.find((item) => item.id === shell.id);
    return controls && session ? <SessionStepPicker controls={controls} session={session} /> : null;
  };
  const tabs = [
    { value: "steps", label: gt`Steps`, icon: ListTodoIcon, count: board?.steps.length },
    { value: "sessions", label: gt`Sessions`, icon: MessageSquareIcon, count: sessions.length + 1 },
    { value: "spec", label: gt`Spec`, icon: BookOpenIcon },
    { value: "notes", label: gt`Notes`, icon: StickyNoteIcon, count: board?.notes.length },
  ];
  return (
    <div className="@container mx-auto flex w-full max-w-4xl flex-col gap-2 p-4 sm:p-6">
      <header className="flex min-w-0 items-center gap-2">
        {props.titlePicker ? (
          <div className="min-w-0 flex-1">{props.titlePicker}</div>
        ) : (
          <TruncatedText
            text={manager.title}
            render={
              <h2
                dir="auto"
                className="min-w-0 flex-1 truncate font-semibold text-base tracking-tight @[590px]:text-lg"
              />
            }
          />
        )}
        <Button
          size="compact"
          variant="ghost-muted"
          aria-label={gt`Open manager`}
          onClick={() => openThread(managerRef)}
        >
          <BotIcon />
          <span className="hidden @[380px]:inline">
            <T>Manager</T>
          </span>
          <ArrowUpRightIcon className="hidden @[590px]:block" />
        </Button>
        {canEdit && (
          <Button
            size="compact"
            disabled={!board || saving || (adding && tab === "steps")}
            onClick={() => {
              setTab("steps");
              setAdding(true);
            }}
          >
            <PlusIcon />
            <T>Add step</T>
          </Button>
        )}
      </header>
      <ChildThreadApprovals
        threadRef={managerRef}
        onOpenThread={(threadId, environmentId) =>
          openThread(scopeThreadRef(environmentId ?? manager.environmentId, threadId))
        }
      />
      {choices
        .filter(
          (session) =>
            session.pending &&
            !steps.some((step) => step.status !== "done" && step.sessionIds.includes(session.id)),
        )
        .map((session) => (
          <div
            key={session.id}
            className="flex min-w-0 items-center gap-2 rounded-md bg-warning-surface px-3 py-1.5 text-warning-foreground text-xs"
          >
            <MessageCircleQuestionIcon aria-hidden className="size-4 shrink-0" />
            <span dir="auto" className="flex-1 truncate">
              {session.title}
            </span>
            <Button
              size="compact"
              variant="warning-outline"
              onClick={() => openThread(scopeThreadRef(session.environmentId, session.id))}
            >
              {session.pending}
              <ArrowUpRightIcon />
            </Button>
          </div>
        ))}
      <Tabs.Root
        value={tab}
        onValueChange={(value) => {
          if (typeof value === "string") setTab(value);
        }}
      >
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 border-b">
          <Tabs.List
            aria-label={gt`Task details`}
            className="flex min-w-0 items-center gap-3 overflow-x-auto @[590px]:gap-5"
          >
            {tabs.map(({ value, label, icon: Icon, count }) => (
              <Tabs.Tab
                key={value}
                value={value}
                className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 border-b-2 border-transparent font-medium text-muted-foreground text-xs hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring data-active:border-foreground data-active:text-foreground"
              >
                <Icon aria-hidden className="hidden size-3.5 @[590px]:block" />
                {label}
                {count !== undefined && (
                  <span className="hidden rounded-sm bg-foreground/5 px-1 font-normal text-2xs text-muted-foreground tabular-nums @[590px]:inline">
                    {count}
                  </span>
                )}
              </Tabs.Tab>
            ))}
          </Tabs.List>
          {steps.length > 0 && (
            <div className="ms-auto flex items-center gap-2 py-1 text-muted-foreground text-xs tabular-nums">
              <span
                aria-hidden
                className="hidden h-1 w-16 gap-0.5 overflow-hidden rounded-sm @[590px]:flex"
              >
                {steps.length > 16 ? (
                  <span className="w-full bg-border">
                    <span
                      className="block h-full bg-muted-foreground"
                      style={{ width: `${(100 * done) / steps.length}%` }}
                    />
                  </span>
                ) : (
                  steps.map((step, index) => (
                    <span
                      key={step.id}
                      className={
                        index < done
                          ? "h-1 flex-1 rounded-sm bg-muted-foreground"
                          : "h-1 flex-1 rounded-sm bg-border"
                      }
                    />
                  ))
                )}
              </span>
              {gt`${{ done }} of ${{ total: steps.length }} done`}
            </div>
          )}
        </div>
        {error && (
          <div role="alert" className="mt-2 flex items-start gap-2 text-sm">
            <p className="min-w-0 flex-1 select-text whitespace-pre-wrap text-destructive-foreground wrap-anywhere">
              {error}
            </p>
            <Button size="compact" variant="outline" onClick={retry}>
              <T>Try again</T>
            </Button>
          </div>
        )}
        {!board && !error && (tab === "steps" || tab === "notes") && (
          <div role="status" className="flex items-center gap-2 py-4 text-muted-foreground text-sm">
            <Spinner aria-hidden />
            <T>Loading the task…</T>
          </div>
        )}
        <Tabs.Panel value="steps" keepMounted>
          {controls && (
            <TaskSteps
              controls={controls}
              sessions={choices}
              managerRef={managerRef}
              adding={adding}
              onClose={() => setAdding(false)}
            />
          )}
        </Tabs.Panel>
        <Tabs.Panel value="notes" keepMounted className="pt-4">
          {controls && <TaskNotes controls={controls} />}
        </Tabs.Panel>
        <Tabs.Panel value="spec" className="pt-4">
          <TaskSpecSection task={props.task} manager={manager} project={project} />
        </Tabs.Panel>
        <Tabs.Panel value="sessions" className="pt-4">
          <section aria-labelledby="task-sessions-heading" className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <h3 id="task-sessions-heading" className="flex-1 font-medium text-sm">
                <T context="section title, every thread of a task">Sessions</T>
              </h3>
              <CollectSessions
                manager={manager}
                disabledReason={groupsEnabled ? null : newSessionReason}
              />
              <SharedTooltipTrigger
                render={
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={newSessionReason !== null}
                    onClick={() =>
                      void openDraft(scopeProjectRef(manager.environmentId, manager.projectId), {
                        group: taskGroup(manager),
                      })
                    }
                  />
                }
                label={newSessionReason}
              >
                <PlusIcon />
                <T context="button, opens a new session that joins the task">New session</T>
              </SharedTooltipTrigger>
            </div>
            <ThreadCard
              worker={{ shell: manager, depth: 0 }}
              tag={<ManagerTag />}
              assignment={assignment(manager)}
            />
            {sessions.map((session) =>
              session.shell === null ? (
                <FinishedWorkerCard
                  key={session.threadId}
                  environmentId={manager.environmentId}
                  session={session}
                />
              ) : (
                <ThreadCard
                  key={session.threadId}
                  worker={{ shell: session.shell, depth: session.depth }}
                  tag={SESSION_TAGS[session.kind]}
                  assignment={assignment(session.shell)}
                  {...(session.kind === "session"
                    ? { onRemove: removeFromTask(session.shell) }
                    : {})}
                />
              ),
            )}
          </section>
          {props.projectName && (
            <p className="mt-2 truncate text-muted-foreground text-xs">{props.projectName}</p>
          )}
        </Tabs.Panel>
      </Tabs.Root>
    </div>
  );
}
