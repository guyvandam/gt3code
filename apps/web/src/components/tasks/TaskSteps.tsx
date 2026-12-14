import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentId,
  ScopedThreadRef,
  TaskBoard,
  TaskNote,
  TaskStep,
  TaskStepStatus,
  ThreadId,
} from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  BotIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleIcon,
  ClockFadingIcon,
  HourglassIcon,
  MessageSquareIcon,
  PlusIcon,
  StickyNoteIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { requestConfirmDialog } from "~/confirmDialog";
import { cn } from "~/lib/utils";
import { RelativeTimeLabel } from "../sidebar/SidebarThreadRow";
import { Button, InlineButton } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { useOpenTaskThread } from "./taskSpecs";
import type { useTaskBoard } from "./useTaskBoard";

const states = [
  {
    value: "needs_input",
    label: msg("Needs input"),
    icon: CircleAlertIcon,
    tone: "text-warning-foreground",
  },
  {
    value: "in_progress",
    label: msg("In progress"),
    icon: ClockFadingIcon,
    tone: "text-info-foreground",
  },
  {
    value: "waiting_for",
    label: msg("Waiting for"),
    icon: HourglassIcon,
    tone: "text-guest-foreground",
  },
  { value: "todo", label: msg("To do"), icon: CircleIcon, tone: "text-muted-foreground" },
  { value: "done", label: msg("Done"), icon: CircleCheckIcon, tone: "text-muted-foreground" },
] as const;

type Controls = Pick<ReturnType<typeof useTaskBoard>, "saving" | "canEdit" | "mutate"> & {
  readonly board: TaskBoard;
};

export interface StepSession {
  readonly id: ThreadId;
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly pending: string | null;
  readonly finished?: boolean;
}

function TaskSelect<Value extends string>(props: {
  readonly label: string;
  readonly value: Value;
  readonly options: ReadonlyArray<{ value: Value; label: string }>;
  readonly disabled?: boolean;
  readonly onChange: (value: Value) => void;
}) {
  return (
    <Select<Value>
      value={props.value}
      disabled={props.disabled}
      onValueChange={(next) => {
        if (next !== null) props.onChange(next);
      }}
    >
      <SelectTrigger size="compact" aria-label={props.label}>
        <SelectValue>{props.options.find((item) => item.value === props.value)?.label}</SelectValue>
      </SelectTrigger>
      <SelectPopup alignItemWithTrigger={false}>
        {props.options.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            <span dir="auto" className="block max-w-72 truncate">
              {item.label}
            </span>
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export function SessionStepPicker({
  controls,
  session,
}: {
  readonly controls: Controls;
  readonly session: StepSession;
}) {
  const gt = useGT();
  const steps = controls.board.steps;
  const assigned = steps.find((step) => step.sessionIds.includes(session.id));
  if (steps.length === 0) return null;
  return (
    <div className="w-48 max-w-full">
      <TaskSelect
        label={gt`Step for ${{ title: session.title }}`}
        value={assigned?.id ?? ""}
        disabled={!controls.canEdit || controls.saving}
        options={[
          { value: "", label: gt`No step` },
          ...steps.map((step) => ({ value: step.id, label: step.title })),
        ]}
        onChange={(id) => {
          if (id) void controls.mutate({ action: "assign", sessionId: session.id, stepId: id });
          else if (assigned)
            void controls.mutate({
              action: "unassign",
              sessionId: session.id,
              stepId: assigned.id,
            });
        }}
      />
    </div>
  );
}

function SessionPicker({
  sessions,
  controls,
  value,
  onChange,
}: {
  readonly sessions: ReadonlyArray<StepSession>;
  readonly controls: Controls;
  readonly value: ThreadId | "";
  readonly onChange: (id: ThreadId | "") => void;
}) {
  const gt = useGT();
  return (
    <TaskSelect<ThreadId | "">
      label={gt`Assign session`}
      value={value}
      disabled={controls.saving}
      options={[
        { value: "", label: gt`No session` },
        ...sessions
          .filter((session) => !session.finished)
          .map((session) => {
            const from = controls.board.steps.find((step) => step.sessionIds.includes(session.id));
            return {
              value: session.id,
              label: from
                ? gt`${{ name: session.title }} · Move from ${{ step: from.title }}`
                : session.title,
            };
          }),
      ]}
      onChange={onChange}
    />
  );
}

function StepForm({
  step,
  controls,
  sessions,
  onClose,
}: {
  readonly step?: TaskStep;
  readonly controls: Controls;
  readonly sessions: ReadonlyArray<StepSession>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [original] = useState(step);
  const changed =
    step?.title !== original?.title ||
    step?.detail !== original?.detail ||
    step?.status !== original?.status;
  const [title, setTitle] = useState(step?.title ?? "");
  const [status, setStatus] = useState<TaskStepStatus>(step?.status ?? "todo");
  const [detail, setDetail] = useState(step?.detail ?? "");
  const [sessionId, setSessionId] = useState<ThreadId | "">("");
  const requiresDetail = status === "needs_input" || status === "waiting_for";
  const submit = async () => {
    if (changed) return;
    const fields = { title: title.trim(), status, detail: detail.trim() };
    const saved = await controls.mutate(
      step
        ? { action: "update", stepId: step.id, ...fields }
        : { action: "add", ...fields, sessionIds: sessionId ? [sessionId] : [] },
    );
    if (saved) onClose();
  };
  const remove = async () => {
    if (!step) return;
    const message = gt`Remove step “${{ title: step.title }}”? This cannot be undone.`;
    if (
      (await requestConfirmDialog(message, { variant: "destructive" })) ??
      window.confirm(message)
    ) {
      await controls.mutate({ action: "remove", stepId: step.id });
    }
  };
  return (
    <form
      className="grid min-w-0 gap-3 text-xs"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="grid min-w-0 gap-2 @[480px]:grid-cols-[1fr_10rem]">
        <label className="grid min-w-0 gap-1">
          <T>Step name</T>
          <Input
            dir="auto"
            size="sm"
            value={title}
            required
            maxLength={160}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <div className="grid gap-1">
          <T>Status</T>
          <TaskSelect<TaskStepStatus>
            label={gt`Status`}
            value={status}
            options={states.map(({ value, label }) => ({ value, label: m(label) }))}
            onChange={setStatus}
          />
        </div>
      </div>
      <label className="grid min-w-0 gap-1">
        {status === "needs_input"
          ? gt`What input is needed?`
          : status === "waiting_for"
            ? gt`What must happen first?`
            : gt`Manager update`}
        <Textarea
          size="sm"
          rows={2}
          dir="auto"
          value={detail}
          maxLength={500}
          required={requiresDetail}
          onChange={(event) => setDetail(event.target.value)}
        />
      </label>
      {!step && (
        <div className="grid min-w-0 gap-1">
          <T>Assign session</T>
          <SessionPicker
            controls={controls}
            sessions={sessions}
            value={sessionId}
            onChange={setSessionId}
          />
        </div>
      )}
      {changed && !controls.saving && (
        <p role="alert" className="text-warning-foreground">
          <T>This step changed. Cancel and reopen the editor to see the update.</T>
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {step && (
          <div className="me-auto">
            <Button
              variant="ghost-destructive"
              size="compact"
              disabled={controls.saving || changed}
              onClick={() => void remove()}
            >
              <T>Remove step</T>
            </Button>
          </div>
        )}
        <Button variant="ghost-muted" size="compact" disabled={controls.saving} onClick={onClose}>
          <T>Cancel</T>
        </Button>
        <Button
          size="compact"
          type="submit"
          disabled={
            controls.saving ||
            changed ||
            !title.trim() ||
            (requiresDetail && !detail.trim()) ||
            (!!sessionId &&
              !sessions.some((session) => session.id === sessionId && !session.finished))
          }
        >
          {step ? gt`Save` : gt`Add step`}
        </Button>
      </div>
    </form>
  );
}

function NoteForm({
  controls,
  stepId,
  onAdded,
}: {
  readonly controls: Controls;
  readonly stepId?: string;
  readonly onAdded?: () => void;
}) {
  const gt = useGT();
  const [text, setText] = useState("");
  const [kind, setKind] = useState<TaskNote["kind"]>("comment");
  const submit = async () => {
    if (await controls.mutate({ action: kind, ...(stepId ? { stepId } : {}), text: text.trim() })) {
      setText("");
      onAdded?.();
    }
  };
  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Textarea
        dir="auto"
        size="sm"
        rows={2}
        value={text}
        required
        maxLength={4000}
        disabled={controls.saving}
        aria-label={gt`Task comment or note`}
        placeholder={gt`Write a comment or note…`}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="w-36">
          <TaskSelect<TaskNote["kind"]>
            label={gt`Entry type`}
            value={kind}
            onChange={setKind}
            options={[
              { value: "comment", label: gt`Comment` },
              { value: "note", label: gt`Note` },
            ]}
          />
        </div>
        <Button type="submit" size="compact" disabled={controls.saving || !text.trim()}>
          <T>Add</T>
        </Button>
      </div>
    </form>
  );
}

function Note({
  note,
  stepTitle,
}: {
  readonly note: TaskNote;
  readonly stepTitle?: string | undefined;
}) {
  const gt = useGT();
  return (
    <article className="grid min-w-0 gap-1 py-2">
      <div className="flex min-w-0 items-center gap-2 text-muted-foreground text-xs">
        <span>{note.author === "user" ? gt`You` : gt`Agent`}</span>
        <span>{note.kind === "comment" ? gt`Comment` : gt`Note`}</span>
        <RelativeTimeLabel timestamp={note.createdAt} />
        {stepTitle && (
          <span dir="auto" className="truncate">
            {stepTitle}
          </span>
        )}
      </div>
      <p dir="auto" className="select-text whitespace-pre-wrap text-sm wrap-anywhere">
        {note.text}
      </p>
    </article>
  );
}

export function TaskNotes({ controls }: { readonly controls: Controls }) {
  const titles = new Map(controls.board.steps.map((step) => [step.id, step.title]));
  return (
    <div className="grid gap-3">
      <h3 className="font-medium text-sm">
        <T>Comments and notes</T>
      </h3>
      {controls.canEdit && <NoteForm controls={controls} />}
      <div className="divide-y">
        {controls.board.notes.toReversed().map((note) => (
          <Note
            key={note.id}
            note={note}
            stepTitle={note.stepId ? titles.get(note.stepId) : undefined}
          />
        ))}
      </div>
    </div>
  );
}

interface StepProps {
  readonly managerRef: ScopedThreadRef;
  readonly controls: Controls;
  readonly sessions: ReadonlyArray<StepSession>;
}

function StepDetail({
  managerRef,
  controls,
  sessions,
  step,
  assigned,
}: StepProps & {
  readonly step: TaskStep;
  readonly assigned: ReadonlyArray<StepSession>;
}) {
  const gt = useGT();
  const openThread = useOpenTaskThread();
  const [editor, setEditor] = useState<"status" | "assign" | "note" | null>(null);
  const [selected, setSelected] = useState<ThreadId | "">("");
  const { saving, canEdit, mutate } = controls;
  const pending = assigned.filter((session) => session.pending !== null);
  const available = sessions.filter(
    (session) => !session.finished && !step.sessionIds.includes(session.id),
  );
  const close = () => {
    setEditor(null);
    setSelected("");
  };
  const assign = async () => {
    if (selected && (await mutate({ action: "assign", stepId: step.id, sessionId: selected })))
      close();
  };
  // The quote goes below a draft that is already there, so the reply is typed right under it.
  const replyToManager = () => {
    const { getComposerDraft, setPrompt } = useComposerDraftStore.getState();
    const quote = [step.title, ...step.detail.split("\n")].map((line) => `> ${line}`).join("\n");
    const draft = getComposerDraft(managerRef)?.prompt ?? "";
    if (!draft.includes(quote)) {
      setPrompt(managerRef, `${draft.trim() ? `${draft.trimEnd()}\n\n` : ""}${quote}\n\n`);
    }
    openThread(managerRef);
  };
  return (
    <div className="my-1 ms-2 grid gap-3 rounded-e-lg border-s-2 bg-foreground/4 p-3 text-xs @[590px]:ms-6">
      <p dir="auto" className="select-text font-medium wrap-anywhere">
        {step.title}
      </p>
      {editor === "status" && canEdit ? (
        <StepForm step={step} controls={controls} sessions={sessions} onClose={close} />
      ) : (
        <div className="grid gap-1.5">
          <div className="flex items-center justify-between gap-2 text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <BotIcon aria-hidden className="size-4" />
              <T>Manager update</T>
            </span>
            {canEdit && editor === null && (
              <InlineButton onClick={() => setEditor("status")}>
                <T>Edit status</T>
              </InlineButton>
            )}
          </div>
          {step.detail && (
            <p dir="auto" className="select-text whitespace-pre-wrap text-sm wrap-anywhere">
              {step.detail}
            </p>
          )}
        </div>
      )}
      {pending.map((session) => (
        <div key={session.id} className="flex min-w-0 items-center gap-2">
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
      {step.status === "needs_input" && pending.length === 0 && (
        <div>
          <Button size="compact" variant="warning-outline" onClick={replyToManager}>
            <T>Reply to the manager</T>
            <ArrowUpRightIcon />
          </Button>
        </div>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {assigned.map((session) => (
          <div
            key={session.id}
            className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-md border bg-card px-1"
          >
            <button
              type="button"
              disabled={!sessions.some((item) => item.id === session.id)}
              className="flex min-w-0 cursor-pointer items-center gap-1.5 px-1 py-1 enabled:hover:underline disabled:cursor-default"
              onClick={() => openThread(scopeThreadRef(session.environmentId, session.id))}
            >
              <MessageSquareIcon aria-hidden className="size-3.5 shrink-0" />
              <span dir="auto" className="truncate">
                {session.title}
              </span>
            </button>
            {canEdit && (
              <Button
                size="icon-micro"
                variant="ghost-muted"
                disabled={saving}
                aria-label={gt`Unassign ${{ title: session.title }}`}
                onClick={() =>
                  void mutate({ action: "unassign", stepId: step.id, sessionId: session.id })
                }
              >
                <XIcon />
              </Button>
            )}
          </div>
        ))}
        {canEdit && available.length > 0 && editor === null && (
          <Button size="compact" variant="outline" onClick={() => setEditor("assign")}>
            <PlusIcon />
            <T>Assign session</T>
          </Button>
        )}
      </div>
      {canEdit && editor === "assign" && (
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          <div className="min-w-0 flex-1 basis-40">
            <SessionPicker
              controls={controls}
              sessions={available}
              value={selected}
              onChange={setSelected}
            />
          </div>
          <Button size="compact" variant="ghost-muted" disabled={saving} onClick={close}>
            <T>Cancel</T>
          </Button>
          <Button
            size="compact"
            disabled={saving || !available.some((session) => session.id === selected)}
            onClick={() => void assign()}
          >
            <T>Assign</T>
          </Button>
        </div>
      )}
      {controls.board.notes
        .filter((note) => note.stepId === step.id)
        .map((note) => (
          <Note key={note.id} note={note} />
        ))}
      {canEdit && editor === "note" && (
        <NoteForm controls={controls} stepId={step.id} onAdded={close} />
      )}
      {canEdit && (editor === null || editor === "note") && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="ghost-muted"
            size="compact"
            onClick={() => (editor === "note" ? close() : setEditor("note"))}
          >
            <StickyNoteIcon />
            {editor === "note" ? gt`Cancel` : gt`Add comment or note`}
          </Button>
          <Button
            variant="outline"
            size="compact"
            disabled={
              saving ||
              editor !== null ||
              (step.status !== "done" && (pending.length > 0 || step.status === "needs_input"))
            }
            onClick={() =>
              void mutate({
                action: "update",
                stepId: step.id,
                status: step.status === "done" ? "in_progress" : "done",
              })
            }
          >
            {step.status === "done" ? gt`Reopen step` : gt`Mark done`}
          </Button>
        </div>
      )}
    </div>
  );
}

export function TaskSteps(
  props: StepProps & {
    readonly adding: boolean;
    readonly onClose: () => void;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [folded, setFolded] = useState<ReadonlyArray<TaskStepStatus>>([]);
  const { controls, sessions } = props;
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const rows = controls.board.steps.map((step) => {
    const assigned = step.sessionIds.map(
      (id) =>
        byId.get(id) ?? {
          id,
          environmentId: props.managerRef.environmentId,
          title: gt`Unavailable session`,
          pending: null,
        },
    );
    const request = assigned.find((session) => session.pending !== null);
    const status = request && step.status !== "done" ? "needs_input" : step.status;
    return {
      step,
      assigned,
      status,
      update:
        step.status === "needs_input" || step.status === "done"
          ? step.detail
          : (request?.pending ?? step.detail),
    };
  });
  return (
    <>
      {props.adding && controls.canEdit && (
        <div className="grid gap-3 py-3">
          <h3 className="font-medium text-sm">
            <T>Add step</T>
          </h3>
          <StepForm controls={controls} sessions={sessions} onClose={props.onClose} />
        </div>
      )}
      {!props.adding && rows.length === 0 && (
        <p className="py-6 text-center text-muted-foreground text-sm">
          <T>No steps yet</T>
        </p>
      )}
      {states.flatMap(({ value, label, tone, icon: Icon }) => {
        const group = rows.filter((row) => row.status === value);
        if (group.length === 0) return [];
        const collapsed = folded.includes(value);
        return [
          <h3 key={`group-${value}`} className="pt-2">
            <button
              type="button"
              aria-expanded={!collapsed}
              className={cn(
                "flex h-6 w-full cursor-pointer items-center gap-1.5 rounded-sm text-xs font-semibold after:ms-1 after:h-px after:flex-1 after:bg-border",
                tone,
              )}
              onClick={() =>
                setFolded(
                  collapsed ? folded.filter((state) => state !== value) : [...folded, value],
                )
              }
            >
              <ChevronRightIcon
                aria-hidden
                className={cn(
                  "size-3.5 text-muted-foreground",
                  collapsed ? "rtl:rotate-180" : "rotate-90",
                )}
              />
              {m(label)}
              <span className="font-normal text-muted-foreground tabular-nums">{group.length}</span>
            </button>
          </h3>,
          ...(collapsed
            ? []
            : group.map(({ step, assigned, update }) => {
                const open = expanded === step.id;
                return (
                  <div key={`step-${step.id}`}>
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => setExpanded(open ? null : step.id)}
                      className={cn(
                        "grid min-h-8 w-full cursor-pointer grid-cols-[15px_minmax(0,1fr)_minmax(0,.58fr)_12px] items-center gap-x-2 rounded-md px-1 py-1 text-start text-sm hover:bg-foreground/5 aria-expanded:bg-foreground/5 @[590px]:grid-cols-[16px_minmax(0,1.12fr)_minmax(0,1.18fr)_minmax(0,.78fr)_12px]",
                        value === "done" && "text-muted-foreground",
                      )}
                    >
                      <Icon aria-hidden className={cn("size-4", tone)} />
                      <span
                        dir="auto"
                        className={cn("truncate", value !== "done" && "font-medium")}
                      >
                        {step.title}
                      </span>
                      <span
                        className={cn(
                          "col-span-2 col-start-2 row-start-2 flex items-center gap-1 text-xs @[590px]:col-span-1 @[590px]:col-start-3 @[590px]:row-start-1",
                          value === "needs_input" ? tone : "text-muted-foreground",
                          value === "done" && "hidden @[590px]:flex",
                        )}
                      >
                        <span className="truncate" dir="auto">
                          {update}
                        </span>
                        {value === "needs_input" && (
                          <ArrowRightIcon
                            aria-hidden
                            className="size-3.5 shrink-0 rtl:rotate-180"
                          />
                        )}
                      </span>
                      <span className="col-start-3 row-start-1 flex min-w-0 items-center justify-end gap-1 text-muted-foreground text-xs @[590px]:col-start-4 @[590px]:justify-start">
                        <MessageSquareIcon
                          aria-hidden
                          className="hidden size-3.5 shrink-0 @[380px]:block"
                        />
                        <span dir="auto" className="truncate">
                          {assigned[0]?.title ?? gt`Unassigned`}
                        </span>
                        {assigned.length > 1 && (
                          <span className="rounded-sm bg-foreground/5 px-1 text-2xs tabular-nums">
                            +{assigned.length - 1}
                          </span>
                        )}
                      </span>
                      <ChevronRightIcon
                        aria-hidden
                        className={cn(
                          "col-start-4 row-start-1 size-3.5 text-muted-foreground @[590px]:col-start-5",
                          open ? "rotate-90" : "rtl:rotate-180",
                        )}
                      />
                    </button>
                    {open && <StepDetail {...props} step={step} assigned={assigned} />}
                  </div>
                );
              })),
        ];
      })}
    </>
  );
}
