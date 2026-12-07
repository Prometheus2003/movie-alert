import type { State } from "./api";

/** What every dashboard section gets from the shell. */
export interface Ctx {
  state: State;
  token: string;
  setToken: (t: string) => void;
  locked: boolean;
  now: number;
  refreshKey: number;
  refresh: () => void;
  toast: (msg: string, kind?: "ok" | "err") => void;
  openWatch: (watchId: number) => void;
  openMovie: (movieRowId: number) => void;
  go: (tab: TabId) => void;
}
export type TabId = "home" | "discover" | "watchlist" | "notifications" | "settings";
