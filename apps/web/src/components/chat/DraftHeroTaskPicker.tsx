import type { ScopedProjectRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, ListTodoIcon } from "lucide-react";
import { useState } from "react";

import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useComposerDraftStore, type DraftId } from "~/composerDraftStore";
import { filterTasks, taskGroup, type Task } from "../tasks/tasks.logic";
import { TruncatedText } from "../tasks/TaskPresentation";
import { useAllTasks } from "../tasks/taskSpecs";
import { TaskDetail } from "../tasks/TaskDetail";
import {
  Dialog,
  DialogClose,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "../ui/dialog";
import { Button, InlineButton } from "../ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../ui/combobox";

/** The project's tasks; a task's sessions are the threads in its thread group. */
export function useProjectTasks(projectRef: ScopedProjectRef | null): ReadonlyArray<Task> {
  return useAllTasks().filter(
    (task) =>
      (task.spec !== null || task.progress !== undefined) &&
      task.manager.environmentId === projectRef?.environmentId &&
      task.manager.projectId === projectRef.projectId,
  );
}

/** Picks the task the sent thread joins: the draft moves to the task's group draft. */
export function DraftHeroTaskPicker(props: {
  readonly draftId: DraftId;
  readonly projectRef: ScopedProjectRef;
  readonly tasks: ReadonlyArray<Task>;
  readonly canJoin: boolean;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const openDraft = useNewThreadHandler();
  const [open, setOpen] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const groupId = useComposerDraftStore(
    (store) => store.getDraftSession(props.draftId)?.group?.id ?? null,
  );
  const tasks = props.tasks.map((task) => ({
    id: task.manager.id,
    title: task.manager.title,
    group: taskGroup(task.manager),
  }));
  if (tasks.length === 0) return null;

  const selected = props.canJoin ? tasks.find((task) => task.group.id === groupId) : undefined;
  const preview = props.tasks.find((task) => task.manager.id === previewId) ?? props.tasks[0]!;
  const items = tasks.map((task) => task.id);
  const titleOf = (id: string) => tasks.find((task) => task.id === id)?.title ?? id;
  const filteredItems = filterTasks(tasks, query, () => "").map((task) => task.id);
  const choose = (task: Task | null) => {
    setOpen(false);
    void (task
      ? openDraft(props.projectRef, { group: taskGroup(task.manager) })
      : openDraft(props.projectRef));
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) setPreviewId(selected?.id ?? tasks[0]?.id ?? null);
      }}
    >
      <DialogTrigger
        render={<InlineButton tone="muted" />}
        className="pointer-events-auto min-w-0 max-w-full"
      >
        <ListTodoIcon aria-hidden className="me-1 size-4 shrink-0" />
        <TruncatedText
          text={
            selected
              ? gt`In task ${{ name: selected.title }}`
              : props.canJoin
                ? gt`No task`
                : gt`Tasks`
          }
          render={<span dir="auto" className="min-w-0 truncate" />}
        />
        <ChevronDownIcon aria-hidden className="ms-1 size-3" />
      </DialogTrigger>
      <DialogPopup className="sm:max-w-3xl" showCloseButton={false}>
        <DialogTitle className="sr-only">
          <T>Task details</T>
        </DialogTitle>
        <div className="min-h-0 overflow-y-auto">
          {open && (
            <TaskDetail
              task={preview}
              titlePicker={
                items.length > 1 ? (
                  <Combobox
                    items={items}
                    filteredItems={filteredItems}
                    filter={null}
                    autoHighlight
                    itemToStringLabel={titleOf}
                    value={preview.manager.id}
                    onOpenChange={(shown) => {
                      if (!shown) setQuery("");
                    }}
                    onValueChange={(id) => {
                      if (id) setPreviewId(id);
                    }}
                  >
                    <ComboboxTrigger
                      render={<Button size="sm" variant="outline" />}
                      aria-label={gt`Task`}
                      className="max-w-full"
                    >
                      <ListTodoIcon aria-hidden />
                      <span className="truncate">{preview.manager.title}</span>
                      <ChevronDownIcon aria-hidden />
                    </ComboboxTrigger>
                    <ComboboxPopup align="start" className="w-72 overflow-hidden">
                      <ComboboxSearchInput
                        aria-label={gt`Search tasks`}
                        placeholder={gt`Search tasks...`}
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                      />
                      <ComboboxEmpty>
                        <T>No matching tasks.</T>
                      </ComboboxEmpty>
                      <ComboboxList scrollAreaClassName="max-h-64">
                        {(id: string) => (
                          <ComboboxItem key={id} value={id}>
                            <span className="truncate">{titleOf(id)}</span>
                          </ComboboxItem>
                        )}
                      </ComboboxList>
                    </ComboboxPopup>
                  </Combobox>
                ) : null
              }
            />
          )}
        </div>
        <DialogFooter>
          <DialogClose render={<Button variant="ghost-muted" />}>
            <T>Close</T>
          </DialogClose>
          {props.canJoin && (
            <>
              <Button variant="outline" onClick={() => choose(null)}>
                <T>No task</T>
              </Button>
              <Button
                onClick={() => choose(preview)}
                disabled={preview.manager.id === selected?.id}
              >
                <T>Assign this session</T>
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
