import { useSyncExternalStore } from "react";
interface Activity {
  key: number;
  title: string;
  reason: string;
  cancel?: () => void;
}
let snapshot: Activity[] = [];
let next = 0;
const listeners = new Set<() => void>();
function publish(value: Activity[]) {
  snapshot = value;
  listeners.forEach((cb) => cb());
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function useWorkload() {
  return useSyncExternalStore(subscribe, () => snapshot);
}
export function activities() {
  return snapshot;
}
export function activity(title: string, reason: string, cancel?: () => void) {
  const key = ++next;
  let finalized = false,
    stopping = false;
  const stop = cancel
    ? () => {
        if (finalized || stopping) return;
        stopping = true;
        publish(
          snapshot.map((a) =>
            a.key === key ? { key, title, reason: "Durdurma istendi" } : a,
          ),
        );
        cancel();
      }
    : undefined;
  publish([...snapshot, { key, title, reason, cancel: stop }]);
  return {
    update: (reason: string) =>
      !stopping &&
      !finalized &&
      publish(snapshot.map((a) => (a.key === key ? { ...a, reason } : a))),
    done: () => {
      if (!finalized) {
        finalized = true;
        publish(snapshot.filter((a) => a.key !== key));
      }
    },
  };
}
export async function track<T>(
  title: string,
  reason: string,
  run: () => Promise<T>,
  cancel?: () => void,
) {
  const entry = activity(title, reason, cancel);
  try {
    return await run();
  } finally {
    entry.done();
  }
}
