import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { AtomRegistry } from "effect/reactivity";

import { threadEnvironment } from "../../state/threads";
import { allTasksAtom } from "./taskSpecs";
import { endedSessions } from "./tasks.logic";

/**
 * Tells a task's manager when a session that an agent started ends. The server does that only for
 * a delegated task, or a launch that asked for it, and not for a session collected later. Every
 * open app sends the same command id, so the server takes the first and replays the rest.
 */
export function startTaskSessionListener(registry: AtomRegistry.AtomRegistry): () => void {
  const sent = new Set<string | undefined>();
  return registry.subscribe(
    allTasksAtom,
    (tasks) => {
      for (const message of tasks.flatMap((task) => endedSessions(task, Date.now()))) {
        if (sent.has(message.input.commandId)) continue;
        sent.add(message.input.commandId);
        void runAtomCommand(registry, threadEnvironment.startTurn, message, {
          reportFailure: false,
        });
      }
    },
    { immediate: true },
  );
}
