// All changes to the stored model go through the background worker as a list
// of named operations, so the panel and the worker never overwrite each
// other's writes (each context only has its own write queue).

import * as M from "./model";
import type { State } from "./model";

export const OPS = {
  createGroup: M.createGroup,
  renameGroup: M.renameGroup,
  cycleGroupColor: M.cycleGroupColor,
  setGroupColor: M.setGroupColor,
  toggleCollapsed: M.toggleCollapsed,
  moveGroup: M.moveGroup,
  deleteGroup: M.deleteGroup,
  assignTab: M.assignTab,
  renameTab: M.renameTab,
  saveGroup: M.saveGroup,
  deleteSaved: M.deleteSaved,
  setCompact: M.setCompact,
  forgetTab: M.forgetTab,
  noteUrl: M.noteUrl,
  tabChangedWindow: M.tabChangedWindow,
  reconcile: M.reconcile,
  pruneClosed: M.pruneClosed,
} as const;

type Ops = typeof OPS;
type Rest<F> = F extends (s: State, ...args: infer A) => State ? A : never;
export type Op = { [K in keyof Ops]: [K, ...Rest<Ops[K]>] }[keyof Ops];

export function applyOps(state: State, ops: Op[]): State {
  let s = state;
  for (const [name, ...args] of ops) {
    const fn = OPS[name] as (s: State, ...a: unknown[]) => State;
    if (!fn) throw new Error(`unknown op ${String(name)}`);
    s = fn(s, ...args);
  }
  return s;
}

export const MUTATE = "strata.sidebar.mutate";
export interface MutateMessage {
  type: typeof MUTATE;
  ops: Op[];
}
