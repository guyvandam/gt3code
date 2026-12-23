import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { deriveThreadTitleSeed } from "@t3tools/client-runtime/operations";
import { scheduledTaskDefaultModel } from "@t3tools/client-runtime/scheduled-task-model";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import {
  clampManagedRuntimeMode,
  CommandId,
  type ModelSelection,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { T, useGT, useMessages } from "gt-react";
import { Maximize2Icon, Minimize2Icon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { cn, newThreadId, randomUUID } from "../../lib/utils";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useProjects } from "../../state/entities";
import { useEnvironment, useEnvironments } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useManagedPolicy } from "../../state/managedPolicy";
import { orchestrationCommandDispatch } from "../../state/orchestration";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { taskSpecPath } from "./tasks.logic";
import { refreshTaskSpecs } from "./taskSpecs";

function Field(props: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={props.htmlFor}>{props.label}</Label>
      {props.children}
    </div>
  );
}

const projectKey = (project: EnvironmentProject) => `${project.environmentId}:${project.id}`;

interface FormProps {
  readonly saving: boolean;
  readonly onSavingChange: (saving: boolean) => void;
  readonly maximized: boolean;
  readonly onToggleMaximized: () => void;
  readonly onClose: () => void;
  /** The new thread and its spec file, relative to the project root. */
  readonly onCreated: (task: ScopedThreadRef, specPath: string) => void;
}

export function NewTaskDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreated: (task: ScopedThreadRef, specPath: string) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [maximized, setMaximized] = useState(false);
  return (
    <Dialog
      open={props.open}
      // A stray click outside would lose the spec; Escape and Cancel still close it.
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!saving) props.onOpenChange(open);
      }}
    >
      <DialogPopup
        className={cn("sm:w-[max(60rem,85vw)] sm:max-w-full", maximized && "sm:h-full sm:w-full")}
      >
        {props.open ? (
          <NewTaskForm
            saving={saving}
            onSavingChange={setSaving}
            maximized={maximized}
            onToggleMaximized={() => setMaximized((value) => !value)}
            onClose={() => props.onOpenChange(false)}
            onCreated={props.onCreated}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

function NewTaskForm(props: FormProps) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const connectedIds = new Set(
    environments
      .filter((environment) => environment.connection.phase === "connected")
      .map((environment) => environment.environmentId),
  );
  // Pinned first; only projects on a connected environment can start a thread.
  const projects = useProjects()
    .filter((project) => project.archivedAt == null && connectedIds.has(project.environmentId))
    .sort((left, right) => Number(right.pinnedAt != null) - Number(left.pinnedAt != null));
  const [pickedProjectKey, setPickedProjectKey] = useState<string | null>(null);
  const project =
    projects.find((entry) => projectKey(entry) === pickedProjectKey) ?? projects[0] ?? null;
  const [title, setTitle] = useState("");
  const [spec, setSpec] = useState("");
  const multipleEnvironments = new Set(projects.map((entry) => entry.environmentId)).size > 1;

  const projectField = (
    <Field label={gt`Project`} htmlFor="new-task-project">
      <Select
        value={project === null ? null : projectKey(project)}
        onValueChange={setPickedProjectKey}
        disabled={project === null}
      >
        <SelectTrigger id="new-task-project" size="sm">
          <SelectValue>{project === null ? gt`No connected project` : project.title}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {projects.map((entry) => (
            <SelectItem key={projectKey(entry)} value={projectKey(entry)}>
              <span className="truncate">{entry.title}</span>
              {multipleEnvironments ? (
                <span className="ms-2 text-muted-foreground text-xs">
                  {environments.find((candidate) => candidate.environmentId === entry.environmentId)
                    ?.label ?? entry.environmentId}
                </span>
              ) : null}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </Field>
  );
  const fields = (modelField: ReactNode) => (
    <>
      <div className="grid min-w-0 gap-5 sm:grid-cols-2">
        {projectField}
        {modelField}
      </div>
      <Field label={gt`Title`} htmlFor="new-task-title">
        <Input
          id="new-task-title"
          dir="auto"
          value={title}
          placeholder={gt`Named from the spec when empty`}
          onChange={(event) => setTitle(event.target.value)}
        />
      </Field>
    </>
  );

  return project === null ? (
    <NewTaskFrame {...props} canCreate={false} onSubmit={() => undefined}>
      {fields(null)}
      <p className="text-muted-foreground text-sm">
        <T>Add a project on a connected environment to start a task.</T>
      </p>
    </NewTaskFrame>
  ) : (
    <NewTaskProjectForm
      key={projectKey(project)}
      {...props}
      project={project}
      title={title}
      spec={spec}
      onSpecChange={setSpec}
      fields={fields}
    />
  );
}

function NewTaskProjectForm(
  props: FormProps & {
    readonly project: EnvironmentProject;
    readonly title: string;
    readonly spec: string;
    readonly onSpecChange: (spec: string) => void;
    readonly fields: (modelField: ReactNode) => ReactNode;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const { project } = props;
  const environment = useEnvironment(project.environmentId);
  const settings = useEnvironmentSettings(project.environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(project.environmentId)) ??
    EMPTY_SERVER_PROVIDERS;
  const instanceEntries = providerInstanceEntriesFor(providers, settings, project.id);
  const managedPolicy = useManagedPolicy(project.environmentId);
  const [pickedModel, setPickedModel] = useState<ModelSelection | null>(null);
  const wantedModel = pickedModel;
  const modelSelection =
    wantedModel !== null &&
    instanceEntries.some((entry) => entry.instanceId === wantedModel.instanceId && entry.enabled)
      ? wantedModel
      : scheduledTaskDefaultModel({ settings, providers, managedPolicy }, project);
  const [failed, setFailed] = useState(false);
  const createThread = useOrchestrationCommand(orchestrationCommandDispatch, {
    reportFailure: false,
  });
  const writeFile = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  // One id per dialog, so Retry writes the same spec file again.
  const [threadId] = useState(newThreadId);
  const typedTitle = props.title.trim();
  const canCreate =
    !props.saving &&
    modelSelection !== null &&
    (typedTitle.length > 0 || props.spec.trim().length > 0);

  const submit = async () => {
    if (!canCreate || modelSelection === null) return;
    props.onSavingChange(true);
    setFailed(false);
    const specPath = taskSpecPath(threadId);
    const runtimeMode =
      clampManagedRuntimeMode(
        environment?.serverConfig?.managedPolicy,
        settings.defaultRuntimeMode,
      ) ?? settings.defaultRuntimeMode;
    // The file comes first: a thread without its spec file would not show as a task.
    const written = await writeFile({
      environmentId: project.environmentId,
      input: { cwd: project.workspaceRoot, relativePath: specPath, contents: props.spec },
    });
    const result =
      written._tag === "Failure"
        ? written
        : await createThread({
            environmentId: project.environmentId,
            input: {
              type: "thread.create",
              commandId: CommandId.make(randomUUID()),
              createdBy: "user",
              creationSource: "web",
              threadId,
              projectId: project.id,
              title: typedTitle || deriveThreadTitleSeed({ text: props.spec, attachments: [] }, m),
              modelSelection,
              runtimeMode,
              interactionMode: DEFAULT_INTERACTION_MODE,
              branch: null,
              worktreePath: null,
            },
          });
    props.onSavingChange(false);
    if (result._tag === "Failure") {
      setFailed(true);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not create the task`,
          description:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
        }),
      );
      return;
    }
    refreshTaskSpecs(project.environmentId, project.workspaceRoot);
    props.onClose();
    props.onCreated(scopeThreadRef(project.environmentId, threadId), specPath);
  };

  const shownInstanceId = modelSelection?.instanceId ?? instanceEntries[0]?.instanceId;
  const modelField = (
    <Field label={gt`Model`}>
      <div>
        {shownInstanceId === undefined ? (
          <p className="text-muted-foreground text-sm">
            <T>No model is available on this environment.</T>
          </p>
        ) : (
          <ProviderModelPicker
            environmentId={project.environmentId}
            workspaceCwd={project.workspaceRoot}
            disabled={props.saving}
            activeInstanceId={shownInstanceId}
            model={modelSelection?.model ?? ""}
            lockedProvider={null}
            instanceEntries={instanceEntries}
            modelOptionsByInstance={getCustomModelOptionsByInstance(
              settings,
              providers,
              shownInstanceId,
              modelSelection?.model ?? "",
            )}
            isComposerOwned={false}
            onInstanceModelChange={(instanceId, model) =>
              setPickedModel(createModelSelection(instanceId, model))
            }
          />
        )}
      </div>
    </Field>
  );

  return (
    <NewTaskFrame {...props} canCreate={canCreate} failed={failed} onSubmit={() => void submit()}>
      {props.fields(modelField)}
      <Field label={gt`Spec`} htmlFor="new-task-spec">
        <Textarea
          id="new-task-spec"
          dir="auto"
          rows={10}
          placeholder={gt`What to build, in markdown: goals, constraints, and how to know it is done.`}
          value={props.spec}
          onChange={(event) => props.onSpecChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
            if (event.nativeEvent.isComposing) return;
            event.preventDefault();
            void submit();
          }}
        />
      </Field>
    </NewTaskFrame>
  );
}

function NewTaskFrame(
  props: FormProps & {
    readonly canCreate: boolean;
    /** The last create failed; the submit button retries it with the current fields. */
    readonly failed?: boolean;
    readonly onSubmit: () => void;
    readonly children: ReactNode;
  },
) {
  const gt = useGT();
  const sizeLabel = props.maximized ? gt`Restore size` : gt`Maximize`;
  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        props.onSubmit();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          <T>New task</T>
        </DialogTitle>
        <DialogDescription>
          <T>The spec is saved as a file in .t3/specs and opens beside the thread.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <fieldset disabled={props.saving} className="min-w-0 space-y-5">
          {props.children}
        </fieldset>
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" size="sm" />}>
          <T>Cancel</T>
        </DialogClose>
        <Button type="submit" size="sm" disabled={!props.canCreate}>
          {props.saving ? <T>Creating…</T> : props.failed ? <T>Retry</T> : <T>Create task</T>}
        </Button>
      </DialogFooter>
      {/* After the fields in DOM order, so the dialog opens focused on the first field. */}
      <SharedTooltipTrigger
        render={
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="absolute end-11 top-2 max-sm:hidden"
            aria-label={sizeLabel}
            onClick={props.onToggleMaximized}
          />
        }
        label={sizeLabel}
      >
        {props.maximized ? <Minimize2Icon /> : <Maximize2Icon />}
      </SharedTooltipTrigger>
    </form>
  );
}
