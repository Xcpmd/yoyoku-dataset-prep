import { useSyncExternalStore } from "react";
import type { JobInfo } from "./types";

export interface AppTask extends JobInfo {
  projectName: string | null;
  model?: { id: string; name: string };
}

type TaskUpdate = Partial<Pick<JobInfo, "status" | "total" | "done" | "failed" | "phase" | "progress" | "error" | "result">>;
const storageKey = "yoyoku.task-history.v1";
let project: { id: string; name: string } | null = null;
let tasks: AppTask[] = loadHistory();
const listeners = new Set<() => void>();

export function isActiveTask(job: JobInfo): boolean {
  return job.status === "running" || job.status === "queued" || job.status === "paused";
}

function loadHistory(): AppTask[] {
  try {
    const saved: AppTask[] = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    return saved.map((task) => isActiveTask(task) ? {
      ...task,
      status: "failed",
      phase: null,
      error: { code: "INTERRUPTED", message: "应用退出前，任务未能完成。" },
    } : task);
  } catch {
    return [];
  }
}

function setTasks(next: AppTask[], persist: boolean) {
  tasks = next;
  if (persist) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(tasks));
    } catch {
      // Keep the current session usable if local storage is unavailable.
    }
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useAppTasks(): AppTask[] {
  return useSyncExternalStore(subscribe, () => tasks);
}

export function setTaskProject(next: typeof project) {
  project = next;
}

export function currentTaskProjectId(): string | null {
  return project?.id ?? null;
}

export function hasActiveWorkbenchTasks(projectId: string): boolean {
  return tasks.some((task) => task.projectId === projectId && isActiveTask(task) &&
    (task.kind === "ai-tag" || task.kind === "crop-batch"));
}

export function clearAppTasks(projectId: string | null): number {
  const next = tasks.filter((task) => isActiveTask(task) || task.projectId !== projectId);
  const removed = tasks.length - next.length;
  if (removed) setTasks(next, true);
  return removed;
}

export function startTask(kind: string, title: string, options: {
  global?: boolean;
  total?: number;
  model?: AppTask["model"];
} = {}) {
  const now = new Date().toISOString();
  const task: AppTask = {
    id: globalThis.crypto.randomUUID(),
    kind,
    title,
    projectId: options.global ? null : project?.id ?? null,
    projectName: options.global ? null : project?.name ?? null,
    model: options.model,
    status: "running",
    total: options.total ?? 0,
    done: 0,
    failed: 0,
    progress: 0,
    phase: null,
    error: null,
    result: null,
    createdAt: now,
    updatedAt: now,
  };
  setTasks([task, ...tasks], true);
  const update = (patch: TaskUpdate, persist = true) => {
    setTasks(tasks.map((entry) => entry.id === task.id && isActiveTask(entry)
      ? { ...entry, ...patch, updatedAt: new Date().toISOString() }
      : entry), persist);
  };
  return {
    update,
    complete: (patch: TaskUpdate = {}) => update({ status: "completed", progress: 1, phase: null, ...patch }),
    fail: (error: unknown) => update({
      status: "failed", phase: null,
      error: { code: "TASK_FAILED", message: error instanceof Error ? error.message : String(error) },
    }),
  };
}

export async function trackTask<T>(
  kind: string,
  title: string,
  run: () => Promise<T>,
  options?: { global?: boolean },
): Promise<T> {
  const task = startTask(kind, title, options);
  let result: T;
  try {
    result = await run();
  } catch (error) {
    task.fail(error);
    throw error;
  }
  task.complete();
  return result;
}
