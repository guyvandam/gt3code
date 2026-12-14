import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { T, useGT } from "gt-react";
import { ListPlusIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import {
  readEnvironmentThreadGroupsEnabled,
  useDelegatedUnderParent,
  useQuietThreadShells,
} from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { useSetThreadGroups } from "../ThreadGroupDialog";
import { Button } from "../ui/button";
import { CheckboxMark } from "../ui/checkbox";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../ui/combobox";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { TaskStatus, TruncatedText } from "./TaskPresentation";
import { useAllTasks } from "./taskSpecs";
import { filterTasks, rogueSessions, taskGroup } from "./tasks.logic";

const keyOf = (shell: EnvironmentThreadShell) =>
  threadKey(scopeThreadRef(shell.environmentId, shell.id));

/** Moves sessions that agents started outside every task into this one. */
export function CollectSessions(props: {
  readonly manager: EnvironmentThreadShell;
  /** Why sessions cannot join the task now, or null. */
  readonly disabledReason: ReactNode;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<ReadonlyArray<string>>([]);
  const [busy, setBusy] = useState(false);
  const setGroups = useSetThreadGroups();
  const { environments } = useEnvironments();
  const visible = filterVisibleThreadListThreads(useQuietThreadShells(), {
    delegatedUnderParent: useDelegatedUnderParent(),
  });
  const rogue = new Map(
    rogueSessions(visible, useAllTasks())
      .filter((shell) => readEnvironmentThreadGroupsEnabled(shell.environmentId))
      .map((shell) => [keyOf(shell), shell]),
  );
  const items = [...rogue.keys()];
  const titleOf = (key: string) => rogue.get(key)?.title ?? key;
  const shown = filterTasks(
    [...rogue].map(([key, shell]) => ({ key, title: shell.title })),
    query,
    () => "",
  ).map(({ key }) => key);
  const chosen = picked.filter((key) => rogue.has(key));
  const reason = props.disabledReason ?? (items.length === 0 ? gt`No loose sessions.` : null);

  const collect = async () => {
    if (busy || chosen.length === 0) return;
    setBusy(true);
    const group = taskGroup(props.manager);
    await setGroups(chosen.map((key) => ({ thread: rogue.get(key)!, group })));
    setBusy(false);
    setPicked([]);
    setOpen(false);
  };

  return (
    <Combobox
      multiple
      items={items}
      filteredItems={shown}
      filter={null}
      autoHighlight
      itemToStringLabel={titleOf}
      value={chosen}
      onValueChange={setPicked}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <SharedTooltipTrigger
        render={
          <ComboboxTrigger
            disabled={reason !== null}
            render={<Button size="sm" variant="outline" />}
          />
        }
        label={reason}
      >
        <ListPlusIcon aria-hidden />
        <T context="button, moves existing sessions into the task">Collect sessions</T>
      </SharedTooltipTrigger>
      <ComboboxPopup align="end" className="w-96">
        <ComboboxSearchInput
          placeholder={gt`Search sessions...`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <ComboboxEmpty>
          <T>No matching sessions.</T>
        </ComboboxEmpty>
        <ComboboxList scrollAreaClassName="max-h-64">
          {(key: string) => {
            const shell = rogue.get(key);
            if (shell === undefined) return null;
            return (
              <ComboboxItem key={key} value={key} selectedFill={false}>
                <CheckboxMark checked={chosen.includes(key)} />
                <TruncatedText
                  text={shell.title}
                  render={<span dir="auto" className="min-w-0 flex-1 truncate" />}
                />
                {environments.length > 1 && (
                  <span className="max-w-24 shrink-0 truncate text-muted-foreground text-xs">
                    {environments.find((item) => item.environmentId === shell.environmentId)?.label}
                  </span>
                )}
                <TaskStatus shell={shell} compact />
              </ComboboxItem>
            );
          }}
        </ComboboxList>
        <div className="border-t border-border/70 p-2">
          <Button
            size="sm"
            className="w-full"
            disabled={busy || chosen.length === 0}
            onClick={() => void collect()}
          >
            <T context="button, adds the checked sessions to the task">Add to task</T>
          </Button>
        </div>
      </ComboboxPopup>
    </Combobox>
  );
}
