import type { ScopedProjectRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ListTodoIcon } from "lucide-react";
import { useState } from "react";

import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useComposerDraftStore, type DraftId } from "~/composerDraftStore";
import { filterTasks, taskGroup, type Task } from "../tasks/tasks.logic";
import { TruncatedText } from "../tasks/TaskPresentation";
import { useAllTasks } from "../tasks/taskSpecs";
import { InlineButton } from "../ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../ui/combobox";

const NO_TASK = "";

/** The project's tasks; a task's sessions are the threads in its thread group. */
export function useProjectTasks(projectRef: ScopedProjectRef | null): ReadonlyArray<Task> {
  return useAllTasks().filter(
    (task) =>
      task.spec !== null &&
      task.manager.environmentId === projectRef?.environmentId &&
      task.manager.projectId === projectRef.projectId,
  );
}

/** Picks the task the sent thread joins: the draft moves to the task's group draft. */
export function DraftHeroTaskPicker(props: {
  readonly draftId: DraftId;
  readonly projectRef: ScopedProjectRef;
  readonly tasks: ReadonlyArray<Task>;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const openDraft = useNewThreadHandler();
  const groupId = useComposerDraftStore(
    (store) => store.getDraftSession(props.draftId)?.group?.id ?? null,
  );
  const tasks = props.tasks.map((task) => ({
    id: task.manager.id,
    title: task.manager.title,
    group: taskGroup(task.manager),
  }));
  if (tasks.length === 0) return null;

  const selected = tasks.find((task) => task.group.id === groupId) ?? null;
  const items = [NO_TASK, ...tasks.map((task) => task.id)];
  const titleOf = (id: string) =>
    id === NO_TASK ? gt`No task` : (tasks.find((task) => task.id === id)?.title ?? id);
  const filteredItems =
    query.trim() === "" ? items : filterTasks(tasks, query, () => "").map((task) => task.id);

  return (
    <Combobox
      items={items}
      filteredItems={filteredItems}
      filter={null}
      autoHighlight
      itemToStringLabel={titleOf}
      value={selected?.id ?? NO_TASK}
      onOpenChange={(open) => {
        if (!open) setQuery("");
      }}
      onValueChange={(id) => {
        if (id === null || id === (selected?.id ?? NO_TASK)) return;
        const group = tasks.find((task) => task.id === id)?.group;
        void (group ? openDraft(props.projectRef, { group }) : openDraft(props.projectRef));
      }}
    >
      <ComboboxTrigger
        render={<InlineButton tone="muted" />}
        aria-label={gt`Task`}
        className="pointer-events-auto min-w-0 max-w-full"
      >
        <ListTodoIcon aria-hidden className="me-1 size-4 shrink-0" />
        <TruncatedText
          text={selected === null ? gt`Add to a task` : gt`In task ${{ name: selected.title }}`}
          render={<span dir="auto" className="min-w-0 truncate" />}
        />
      </ComboboxTrigger>
      <ComboboxPopup align="center" className="w-72 overflow-hidden">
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
              <TruncatedText
                text={titleOf(id)}
                render={<span dir="auto" className="min-w-0 flex-1 truncate" />}
              />
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}
