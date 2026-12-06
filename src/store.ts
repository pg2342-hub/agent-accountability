// Small per-browser conveniences. Every read and write tolerates blocked storage.
export const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string | null): void {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      /* fine */
    }
  },
};

// Signed in, the name is the account's; otherwise each browser picks one.
let accountName: string | null = null;
export const setAccountName = (n: string | null) => {
  accountName = n;
};
export const myName = () => accountName || store.get("aa.name") || "Priya";
export const setMyName = (n: string) => store.set("aa.name", n.trim().slice(0, 40));

export function go(path: string) {
  location.hash = `#/${path}`;
}

// A bills CSV dropped on the start page, waiting for the week builder to pick it up.
let pendingCsv: string | null = null;
export const setPendingCsv = (t: string) => {
  pendingCsv = t;
};
export const takePendingCsv = () => {
  const t = pendingCsv;
  pendingCsv = null;
  return t;
};
