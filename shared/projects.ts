// Projects: a team's folders for runs. A run is filed under at most one; deleting a project leaves
// its runs in place, unfiled (a run naming a project that no longer exists counts as unfiled).
export interface Project {
  id: string;
  name: string;
  by: string;
  created: number;
}

export const cleanName = (n: string) => n.replace(/\s+/g, " ").trim().slice(0, 60);
export const newProjectId = () => `p${Math.random().toString(36).slice(2, 9)}`;

/** The project a run is filed under, if it still exists. */
export const projectOf = (projects: Project[], id: string | undefined | null) => (id ? projects.find((p) => p.id === id) : undefined);

/** Runs grouped by project, in project order, with the unfiled ones last. */
export function groupByProject<T extends { project?: string }>(projects: Project[], runs: T[]): { project: Project | null; runs: T[] }[] {
  const groups = projects.map((p) => ({ project: p as Project | null, runs: runs.filter((r) => r.project === p.id) }));
  const unfiled = runs.filter((r) => !projectOf(projects, r.project));
  return [...groups, ...(unfiled.length ? [{ project: null, runs: unfiled }] : [])];
}

/** How a run reads in a list: the week or case first, so two runs of one brand tell apart. */
export function runLabel(title: string): string {
  const t = title.replace(/^Weekly cash run: /, "");
  const m = /^(.*)\s\(([^)]+)\)$/.exec(t);
  return m ? `${m[2]} · ${m[1]}` : t;
}
