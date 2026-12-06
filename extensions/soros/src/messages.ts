import type { Policy } from "./policy";
import type { Stretch } from "./tracking";

export type Msg =
  | { type: "send" }
  | { type: "status" }
  | { type: "focus"; activity: string; minutes: number; block: boolean }
  | { type: "stop" }
  | { type: "more"; limitId: number; minutes: number; reason: string }
  | { type: "configChanged" };

export interface Status {
  configured: boolean;
  enabled: boolean;
  blocking: boolean;
  server: string;
  policy: { data: Policy; fetchedAt: number } | null;
  last: { at: number; ok: boolean; sent?: number; error?: string; pending: number } | null;
  local: Stretch[];
}

export function ask<T>(msg: Msg): Promise<T> {
  return chrome.runtime.sendMessage(msg) as Promise<T>;
}
