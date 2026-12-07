// Which project new runs go into, chosen with "New run here" on a project page and cleared from the
// start pages. Remembered per browser, and per team on the live version.
import { store } from "./store";

let scope = "local";
const key = () => `aa.target.${scope}`;
const listeners = new Set<() => void>();

export const setTargetScope = (team: string) => {
  scope = team;
  for (const f of listeners) f();
};
export const getTarget = (): string | null => store.get(key());
export function setTarget(project: string | null) {
  store.set(key(), project);
  for (const f of listeners) f();
}
export function onTarget(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}
