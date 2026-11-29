import { useEffect, useState } from "react";
import { api, normalizeError } from "../lib/api";
import type { JobInfo } from "../lib/types";
import { useRoot } from "./AppProvider";
import { clearAppTasks, isActiveTask, useAppTasks, type AppTask } from "../lib/tasks";
import { Badge, Dropdown, MenuItem, Modal, Notice, Progress, Spinner } from "../components/ui";
import { Icon } from "../components/Icon";
import { classNames, formatBytes, formatRelative } from "../lib/utils";
import { S } from "../lib/strings";

const statuses = {
  queued: ["排队中", "neutral"],
  running: ["进行中", "info"],
  paused: ["已暂停", "warning"],
  completed: ["已完成", "success"],
  completed_with_errors: ["部分失败", "warning"],
  failed: ["失败", "danger"],
  cancelled: ["已取消", "neutral"],
} as const;

export function TasksButton({ compact = false, bottom = false, projectTasks = [] }: {
  compact?: boolean;
  bottom?: boolean;
  projectTasks?: JobInfo[];
}) {
  const { jobsOpen, setJobsOpen, nativeTasks } = useRoot();
  const appTasks = useAppTasks();
  const nativeById = new Map([...projectTasks, ...nativeTasks].map((task) => [task.id, task]));
  const running = [...nativeById.values(), ...appTasks].filter((task) => task.status === "running" || task.status === "queued").length;
  const label = running ? `任务 · ${running} 项进行中` : "任务";
  const buttonClass = bottom ? "bottom-nav-item" : compact ? "btn icon task-button" : "btn subtle task-button";
  return (
    <button
      type="button"
      className={classNames(buttonClass, jobsOpen && "active")}
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={jobsOpen}
      title={label}
      onClick={() => setJobsOpen(true)}
    >
      <span className={bottom ? "bottom-nav-icon" : "task-icon"}>
        <Icon name="tasks" />
        {running > 0 && (bottom || compact) && <span className={bottom ? "bottom-nav-dot" : "task-dot running"} />}
      </span>
      {!compact && <span>任务{!bottom && running > 0 ? ` (${running})` : ""}</span>}
    </button>
  );
}

function jobErrors(job: JobInfo): { path: string; message: string }[] {
  const errors = Array.isArray(job.result?.errors) ? job.result.errors : [];
  if (errors.length) return errors
    .filter((item) => item && typeof item === "object")
    .map((item) => ({ path: item.path || item.itemId || "", message: item.message || "" }));
  return job.error ? [{ path: "", message: job.error.message || "任务失败" }] : [];
}

export function JobsDrawer() {
  const { project, recents, nativeTasks, jobsOpen, setJobsOpen, reloadNativeTasks, notify, startModelDownload } = useRoot();
  const appTasks = useAppTasks();
  const [busy, setBusy] = useState(false);
  const [detailFor, setDetailFor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const projectId = project?.id;

  useEffect(() => {
    if (!jobsOpen) {
      setDetailFor(null);
      setActionError(null);
      return;
    }
    let disposed = false;
    setLoading(true);
    setLoadError(null);
    void reloadNativeTasks().catch((error) => {
      if (!disposed) setLoadError(normalizeError(error).message);
    }).finally(() => {
      if (!disposed) setLoading(false);
    });
    return () => { disposed = true; };
  }, [jobsOpen, projectId, reloadNativeTasks]);

  if (!jobsOpen) return null;

  const jobs = [...nativeTasks, ...appTasks].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const activeJobs = jobs.filter(isActiveTask);
  const finishedJobs = jobs.filter((job) => !isActiveTask(job));
  const canClearGlobal = finishedJobs.some((job) => job.projectId === null);
  const canClearProject = !!projectId && finishedJobs.some((job) => job.projectId === projectId);

  const runAction = async (action: () => Promise<unknown>) => {
    setActionError(null);
    setBusy(true);
    try {
      await action();
      await reloadNativeTasks();
    } catch (error) {
      setActionError(normalizeError(error).message);
    } finally {
      setBusy(false);
    }
  };

  const clearHistory = (id: string | null) => runAction(async () => {
    const nativeCount = id ? await api.clearFinishedJobs(id) : 0;
    const count = nativeCount + clearAppTasks(id);
    if (count) notify({ message: `已清理 ${count} 条任务记录` });
  });

  const renderJob = (job: JobInfo) => {
    const errors = jobErrors(job);
    const isActive = isActiveTask(job);
    const percent = job.total > 0 ? job.done / job.total : job.progress;
    const projectName = (job as AppTask).projectName ?? recents.find((recent) => recent.id === job.projectId)?.name;
    const model = (job as AppTask).model;
    const isNative = !("projectName" in job);
    const isCurrent = isNative && projectId && job.projectId === projectId;
    const interrupted = job.error?.code === "WORKER_INTERRUPTED";
    const canRetry = (job.status === "failed" || job.status === "completed_with_errors" ||
      (job.kind === "metrics" && job.status === "cancelled")) &&
      ((isCurrent && (job.kind === "import" || job.kind === "metrics" || (job.kind === "export" && !interrupted))) || model);
    const canManage = isCurrent && isActive;
    const exportRecord = isCurrent && job.kind === "export" ? job.result?.recordId : null;
    const details = errors.length > 0 || job.result?.conflicts?.length || job.result?.duplicates?.length || job.result?.scanSkipped;
    const downloaded = job.result?.downloadedBytes;
    const bytes = job.result?.totalBytes;
    const [label, tone] = interrupted ? ["已中断", "warning"] as const : statuses[job.status];
    return (
      <div className="job-item" key={job.id}>
        <div className="job-top">
          <div className="job-main grow">
            <div className="job-title">{job.title}</div>
            <div className="job-meta">
              {projectName && <span>{projectName}</span>}
              <time dateTime={job.updatedAt} title={new Date(job.updatedAt).toLocaleString()}>{formatRelative(job.updatedAt)}</time>
              {job.total > 0 && <span>{job.done}/{job.total}</span>}
              {typeof downloaded === "number" && <span>{formatBytes(downloaded)}{isActive && bytes > 0 ? ` / ${formatBytes(bytes)}` : ""}</span>}
              {job.failed > 0 && <span className="job-failed">失败 {job.failed}</span>}
            </div>
          </div>
          <Badge tone={tone}>{label}</Badge>
        </div>
        {isActive && (
          <>
            {!interrupted && <Progress value={job.total > 0 || percent > 0 ? percent : undefined} danger={job.failed > 0} label={job.title} />}
            {!interrupted && job.phase && job.phase !== job.title && <p className="job-meta">{job.phase}</p>}
          </>
        )}
        {canManage || canRetry || exportRecord || details ? (
          <div className="job-actions">
            {canManage && job.status === "running" && (
              <button type="button" className="btn subtle" disabled={busy} onClick={() => void runAction(() => api.pauseJob(job.id))}>暂停</button>
            )}
            {canManage && job.status === "paused" && (
              <button type="button" className="btn secondary" disabled={busy} onClick={() => void runAction(() => api.resumeJob(job.id))}>
                {interrupted ? "重新导入" : "继续"}
              </button>
            )}
            {canManage && (
              <button type="button" className="btn subtle" disabled={busy} onClick={() => void runAction(() => api.cancelJob(job.id))}>取消</button>
            )}
            {canRetry && (
              <button type="button" className="btn secondary" disabled={busy} onClick={() => {
                if (model) startModelDownload(model.id, model.name);
                else void runAction(() => job.kind === "import" ? api.retryImport(job.id) : api.retryFailed(job.id));
              }}>
                重试
              </button>
            )}
            {exportRecord && (
              <button type="button" className="btn subtle" disabled={busy} onClick={() => void runAction(() => api.openExportOutput(exportRecord))}>打开导出目录</button>
            )}
            {details ? (
              <button type="button" className="btn subtle" aria-expanded={detailFor === job.id} onClick={() => setDetailFor(detailFor === job.id ? null : job.id)}>
                {detailFor === job.id ? "收起详情" : "查看详情"}
              </button>
            ) : null}
          </div>
        ) : null}
        {detailFor === job.id ? (
          <div className="stack" style={{ gap: 6, marginTop: 8 }}>
            {job.kind === "import" && job.result ? (
              <div className="job-error" style={{ background: "var(--surface-subtle)", color: "var(--muted)" }}>
                成功 {Number(job.result.success || 0)} · 跳过 {Number(job.result.skipped || 0)} · 失败{" "}
                {Number(job.result.failed || 0)}
                {job.result.scanSkipped
                  ? ` · 扫描阶段跳过 ${Number(job.result.scanSkipped.errors || 0) + Number(job.result.scanSkipped.animated || 0) + Number(job.result.scanSkipped.unsupported || 0) + Number(job.result.scanSkipped.oversized || 0)} 项`
                  : ""}
              </div>
            ) : null}
            {Array.isArray(job.result?.conflicts) && job.result.conflicts.length > 0 ? (
              <div className="stack" style={{ gap: 3 }}>
                <span className="tiny" style={{ fontWeight: 600 }}>标注冲突（{job.result.conflicts.length}）</span>
                {job.result.conflicts.slice(0, 20).map((conflict: string, index: number) => (
                  <div className="job-error" key={index}>{conflict}</div>
                ))}
              </div>
            ) : null}
            {Array.isArray(job.result?.duplicates) && job.result.duplicates.length > 0 ? (
              <div className="stack" style={{ gap: 3 }}>
                <span className="tiny" style={{ fontWeight: 600 }}>跳过的精确重复（{job.result.duplicates.length}）</span>
                {job.result.duplicates.slice(0, 20).map((duplicate: string, index: number) => (
                  <div className="tiny" style={{ color: "var(--faint)" }} key={index}>{duplicate}</div>
                ))}
              </div>
            ) : null}
            {errors.slice(0, 20).map((error, index) => (
              <div className="job-error" key={index}>
                {error.path ? <div className="mono" style={{ fontSize: 10 }}>{error.path}</div> : null}
                {error.message}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <Modal open={jobsOpen} onClose={() => setJobsOpen(false)} title={S.jobs.title} className="tasks-modal">
      {(actionError || loadError) && <div role="alert"><Notice tone="danger">{actionError || loadError}</Notice></div>}
      {loading && !jobs.length && <div role="status" className="tasks-empty"><Spinner /> 正在读取任务</div>}
      {!loading && !loadError && !jobs.length && <p className="tasks-empty">暂无任务记录</p>}
      {activeJobs.length > 0 && (
        <section className="task-group" aria-label="进行中的任务">
          <h3>进行中</h3>
          {activeJobs.map(renderJob)}
        </section>
      )}
      {finishedJobs.length > 0 && (
        <section className="task-group" aria-label="历史记录">
          <div className="task-group-head">
            <h3>历史记录</h3>
            {(canClearGlobal || canClearProject) && (
              <Dropdown align="end" width={208} renderTrigger={(toggle, open) => (
                <button className="btn subtle" type="button" disabled={busy} aria-haspopup="menu" aria-expanded={open} onClick={toggle}>
                  清理记录 <Icon name="chevron-down" className="sm" />
                </button>
              )}>
                {(close) => (
                  <>
                    {canClearProject && projectId && <MenuItem onClick={() => { close(); void clearHistory(projectId); }}>清理当前项目记录</MenuItem>}
                    {canClearGlobal && <MenuItem onClick={() => { close(); void clearHistory(null); }}>清理应用任务记录</MenuItem>}
                  </>
                )}
              </Dropdown>
            )}
          </div>
          {finishedJobs.map(renderJob)}
        </section>
      )}
    </Modal>
  );
}
