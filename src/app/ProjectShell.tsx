import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useRoot } from "./AppProvider";
import { ProjectProvider, type LibraryView, type OpenWorkbenchOptions } from "./ProjectContext";
import type { AssetFilter, AssetSort, CollectionInfo, JobInfo } from "../lib/types";
import { api, normalizeError } from "../lib/api";
import { hasActiveWorkbenchTasks } from "../lib/tasks";
import { classNames, emptyFilter, filterUsesLevels } from "../lib/utils";
import { S } from "../lib/strings";
import { Icon, type IconName } from "../components/Icon";
import { Badge, ConfirmDialog, Dropdown, IconButton, MenuItem, MenuLabel } from "../components/ui";
import { WindowControls } from "../components/WindowControls";
import { CommandPalette, type PaletteCommand } from "./CommandPalette";
import { TasksButton } from "./JobsDrawer";
import { LibraryPage } from "../features/library/LibraryPage";
import { DatasetFilterBar, DatasetFilterProvider } from "../features/library/DatasetFilterBar";
import { WorkbenchPage } from "../features/editor/WorkbenchPage";
import { CropBoardPage } from "../features/editor/CropBoardPage";
import {
  readCropMode,
  writeCropMode,
  type CropMode,
} from "../features/editor/CropModeSwitch";
import { QualityPage } from "../features/quality/QualityPage";
import { ExportPage } from "../features/export/ExportPage";
import { SettingsPage } from "../features/settings/SettingsPage";
import { PromptLibraryPage } from "../features/prompts/PromptLibraryPage";

const NAV: { id: string; label: string; icon: IconName }[] = [
  { id: "library", label: S.nav.library, icon: "grid" },
  { id: "crop", label: S.nav.crop, icon: "crop" },
  { id: "tag", label: S.nav.tag, icon: "tag" },
  { id: "export", label: S.nav.export, icon: "export" },
];

const UTILITY_NAV = [
  { id: "quality", label: S.nav.quality, icon: "quality" },
  { id: "prompts", label: S.nav.prompts, icon: "library" },
  { id: "settings", label: S.nav.settings, icon: "settings" },
] as const;

const TERMINAL = new Set(["completed", "completed_with_errors", "failed", "cancelled"]);
const DATASET_PAGES = new Set(["library", "crop", "tag"]);

interface StoredSession {
  page?: string;
  workbenchId?: string | null;
  filter?: AssetFilter;
  sort?: AssetSort;
  view?: LibraryView;
}

function loadSession(projectId: string): StoredSession {
  try {
    const raw = localStorage.getItem(`yoyoku.session.${projectId}`);
    if (raw) return JSON.parse(raw) as StoredSession;
  } catch {
    // ignore
  }
  return {};
}

export function ProjectShell() {
  const root = useRoot();
  const project = root.project!;
  const { settings, updateSettings, appInfo, refreshProject, closeProject, notify, adoptProject, jobsOpen, setJobsOpen } = root;

  const stored = useRef<StoredSession>(loadSession(project.id)).current;
  const storedPage = stored.page === "workbench" ? "crop" : stored.page;
  const initialPage =
    storedPage && ["library", "crop", "tag", "quality", "export", "settings", "prompts"].includes(storedPage)
      ? storedPage
      : "library";
  const [page, setPage] = useState<string>(initialPage);
  const initialCropMode = useRef<CropMode>(readCropMode()).current;
  const [cropMode, setCropModeState] = useState<CropMode>(initialCropMode);
  // 单图裁剪页沿用原工作台；首次进入后再挂载，切回瀑布流时保持挂载以便草稿落盘。
  const [cropWorkbenchReady, setCropWorkbenchReady] = useState(initialCropMode === "single");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem("yoyoku.sidebar-collapsed") === "1";
    } catch {
      return false;
    }
  });
  const [visited, setVisited] = useState<Set<string>>(() => new Set([initialPage]));
  const [selection, setSelectionState] = useState<string[]>([]);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<AssetFilter>(stored.filter || emptyFilter());
  const [sort, setSort] = useState<AssetSort>(stored.sort || { field: "import", direction: "asc" });
  const [view, setView] = useState<LibraryView>(stored.view || "grid");
  const [sequence, setSequenceState] = useState<string[]>(
    stored.workbenchId ? [stored.workbenchId] : [],
  );
  const [sequenceLabel, setSequenceLabel] = useState<string>(S.workbench.sequenceLibrary);
  const [workbenchId, setWorkbenchId] = useState<string | null>(stored.workbenchId || null);
  const workbenchIdRef = useRef(workbenchId);
  const openedAsset = useRef<{ id: string; filter: AssetFilter } | null>(null);
  const [sequenceScope, setSequenceScope] = useState<AssetFilter | null>(null);
  const [sequenceRefresh, setSequenceRefresh] = useState(0);
  const sequenceQuery = useMemo(() => ({ filter, sort }), [filter, sort]);
  const [sequenceResult, setSequenceResult] = useState<{ query: typeof sequenceQuery; error: string | null } | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [librarySignal, setLibrarySignal] = useState(0);
  const [collections, setCollections] = useState<CollectionInfo[]>([]);
  const [jobs, setJobs] = useState<JobInfo[]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [importSignal, setImportSignal] = useState(0);
  const [searchSignal, setSearchSignal] = useState(0);
  const [closeConfirm, setCloseConfirm] = useState<"workbench" | "background" | null>(null);

  const selectionSet = useMemo(() => new Set(selection), [selection]);
  const runningJobs = jobs.filter((job) => ["running", "queued", "paused"].includes(job.status));
  useEffect(() => {
    try {
      localStorage.setItem("yoyoku.sidebar-collapsed", sidebarCollapsed ? "1" : "0");
    } catch {
      // ignore
    }
  }, [sidebarCollapsed]);

  const navigate = useCallback((next: string) => {
    if (next !== "crop") setSequenceScope(null);
    if (next !== "crop" && next !== "tag") openedAsset.current = null;
    setPage(next);
    setVisited((current) => {
      if (current.has(next)) return current;
      const updated = new Set(current);
      updated.add(next);
      return updated;
    });
  }, []);

  const setCropMode = useCallback((next: CropMode) => {
    setCropModeState(next);
    writeCropMode(next);
    if (next === "single") setCropWorkbenchReady(true);
  }, []);

  const setSelection = useCallback((ids: string[]) => {
    setSelectionState(Array.from(new Set(ids)));
  }, []);

  const toggleSelected = useCallback((id: string) => {
    setSelectionState((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  }, []);

  const clearSelection = useCallback(() => setSelectionState([]), []);

  const refreshSequence = useCallback(() => {
    setSequenceScope(null);
    setSequenceResult((current) => current?.error ? null : current);
    setSequenceRefresh((value) => value + 1);
  }, []);

  const openWorkbench = useCallback(
    (id: string, options?: OpenWorkbenchOptions) => {
      if (options?.singleCrop || options?.destination) openedAsset.current = { id, filter };
      if (options?.singleCrop) setCropMode("single");
      if (options?.sequence && options.sequence.length > 0) {
        const ids = new Set(options.sequence);
        setSequenceState(ids.has(id) ? [...ids] : [id, ...ids]);
        setSequenceLabel(options.label || S.workbench.sequenceLibrary);
        setSequenceScope(filter);
        setSequenceResult(null);
      }
      workbenchIdRef.current = id;
      setWorkbenchId(id);
      setFocusedId(id);
      navigate(options?.destination ?? (page === "tag" && !options?.singleCrop ? "tag" : "crop"));
    },
    [filter, navigate, page, setCropMode],
  );

  const workbenchActive = page === "tag" || (page === "crop" && cropMode === "single");
  const hasScopedSequence = page === "crop" && sequenceScope === filter;
  const currentSequenceResult = sequenceResult?.query === sequenceQuery ? sequenceResult : null;
  const sequencePending = workbenchActive && !hasScopedSequence && !currentSequenceResult;
  const sequenceError = workbenchActive && !hasScopedSequence ? currentSequenceResult?.error ?? null : null;
  useEffect(() => {
    if (!workbenchActive || hasScopedSequence) return;
    let cancelled = false;
    setSequenceScope(null);
    const { filter, sort } = sequenceQuery;
    api
      .assetIds(filter, undefined, sort)
      .then((results) => {
        if (cancelled) return;
        const opened = openedAsset.current;
        const ids = opened?.filter === filter && !results.includes(opened.id)
          ? [opened.id, ...results]
          : results;
        const current = workbenchIdRef.current;
        const next = current && ids.includes(current) ? current : ids[0] ?? null;
        setSequenceState((previous) =>
          previous.length === ids.length && previous.every((id, index) => id === ids[index]) ? previous : ids,
        );
        setSequenceLabel(S.workbench.sequenceLibrary);
        setSequenceResult({ query: sequenceQuery, error: null });
        if (next !== current) {
          workbenchIdRef.current = next;
          setWorkbenchId(next);
          setFocusedId(next);
        }
      })
      .catch((error) => {
        if (!cancelled) setSequenceResult({ query: sequenceQuery, error: normalizeError(error).message });
      });
    return () => {
      cancelled = true;
    };
  }, [workbenchActive, hasScopedSequence, sequenceQuery, refreshToken, librarySignal, sequenceRefresh]);

  const bumpRefresh = useCallback(() => {
    setRefreshToken((value) => value + 1);
    void refreshProject();
  }, [refreshProject]);

  const reloadCollections = useCallback(async () => {
    try {
      setCollections(await api.listCollections());
    } catch {
      // ignore
    }
  }, []);

  const reloadJobs = useCallback(async () => {
    try {
      setJobs(await api.jobs());
    } catch {
      // ignore
    }
  }, []);

  const requestImport = useCallback(() => {
    navigate("library");
    setImportSignal((value) => value + 1);
  }, [navigate]);

  useEffect(() => {
    if (!filterUsesLevels(filter.expression)) return;
    let active = true;
    void api.backfillMetrics(project.id).then(async (result) => {
      if (!active || !result.jobId) return;
      const latest = await api.jobs();
      if (!active) return;
      setJobs(latest);
      if (latest.some((job) => job.id === result.jobId && TERMINAL.has(job.status))) bumpRefresh();
    }).catch((error) => {
      if (active) notify({ tone: "danger", title: "无法分析图片色阶", message: normalizeError(error).message });
    });
    return () => { active = false; };
  }, [filter.expression, project.id, bumpRefresh, notify]);

  const requestSearch = useCallback(() => {
    if (!DATASET_PAGES.has(page)) navigate("library");
    setSearchSignal((value) => value + 1);
  }, [navigate, page]);

  const navigateToLibrary = useCallback(
    (patch?: Partial<AssetFilter>) => {
      if (patch) setFilter((current) => ({
        ...current,
        ...(patch.query !== undefined ? { regexSearch: null, searchTarget: null, searchCaseSensitive: false } : {}),
        ...patch,
      }));
      navigate("library");
    },
    [navigate],
  );

  useEffect(() => {
    void reloadCollections();
    void reloadJobs();
  }, [reloadCollections, reloadJobs]);

  useEffect(() => {
    try {
      localStorage.setItem(
        `yoyoku.session.${project.id}`,
        JSON.stringify({ page, workbenchId, filter, sort, view } satisfies StoredSession),
      );
    } catch {
      // ignore
    }
  }, [project.id, page, workbenchId, filter, sort, view]);

  // Jobs + asset change events
  const refreshTimer = useRef<number | undefined>(undefined);
  const statusRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    let disposed = false;
    const unlisteners: UnlistenFn[] = [];

    const scheduleRefresh = () => {
      if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
      refreshTimer.current = window.setTimeout(() => {
        bumpRefresh();
        void reloadCollections();
        void reloadJobs();
      }, 380);
    };

    const onTerminal = async (job: JobInfo) => {
      bumpRefresh();
      await reloadCollections();
      if (job.status === "cancelled" && (job.kind === "import" || job.kind === "export")) {
        if (job.error?.code === "WORKER_INTERRUPTED") return;
        notify({ message: job.kind === "import" ? "导入已取消" : "导出已取消", actionLabel: "查看任务", onAction: () => setJobsOpen(true) });
        return;
      }
      if (job.kind === "import") {
        const result = job.result || {};
        const success = Number(result.success || 0);
        const skipped = Number(result.skipped || 0);
        const failed = Number(result.failed || 0);
        if (job.status === "failed") {
          notify({
            tone: "danger",
            title: "导入失败",
            message: job.error?.message || "导入失败",
            actionLabel: "查看任务",
            onAction: () => setJobsOpen(true),
          });
        } else {
          notify({
            tone: failed > 0 ? "warning" : "success",
            title: failed > 0 ? "导入部分失败" : S.jobs.importSuccess,
            message: S.jobs.importSummary(success, skipped, failed),
            actionLabel: "查看任务",
            onAction: () => setJobsOpen(true),
          });
        }
      } else if (job.kind === "export") {
        if (job.status === "failed") {
          notify({
            tone: "danger",
            title: "导出失败",
            message: job.error?.message || "导出失败",
          });
        } else {
          const partial = job.status === "completed_with_errors";
          const path = String(job.result?.outputPath || "");
          const total = Number(job.result?.counts?.total || job.total || 0);
          notify({
            tone: partial ? "warning" : "success",
            title: partial ? "导出部分失败" : S.jobs.exportSuccess,
            message: path || S.jobs.exportSummary(total),
          });
        }
      } else if (job.kind === "crop") {
        const success = Number(job.result?.success || 0);
        const failed = Number(job.result?.failed || 0);
        if (job.status === "cancelled") {
          notify({
            tone: "warning",
            title: "裁剪已取消",
            message: `已完成 ${success} 张${failed > 0 ? `，失败 ${failed} 张` : ""}`,
          });
        } else if (job.status === "failed") {
          notify({
            tone: "danger",
            title: "裁剪失败",
            message: job.error?.message || "裁剪任务失败",
          });
        } else {
          notify({
            tone: failed > 0 ? "warning" : "success",
            title: "裁剪完成",
            message: failed > 0 ? `成功 ${success} 张，失败 ${failed} 张` : `已裁剪 ${success} 张图片`,
            actionLabel: failed > 0 ? "查看任务" : undefined,
            onAction: failed > 0 ? () => setJobsOpen(true) : undefined,
          });
        }
      }
    };

    const setup = async () => {
      try {
        const initial = await api.jobs();
        if (disposed) return;
        setJobs(initial);
        statusRef.current = new Map(initial.map((job) => [job.id, job.status]));
      } catch {
        // ignore
      }
      const jobUnlisten = await listen<JobInfo>("job:update", (event) => {
        const job = event.payload;
        if (disposed || job.projectId !== project.id) return;
        setJobs((current) => {
          const next = current.filter((item) => item.id !== job.id);
          return [job, ...next].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
        });
        const previous = statusRef.current.get(job.id);
        statusRef.current.set(job.id, job.status);
        if (previous && previous !== job.status && TERMINAL.has(job.status) && !TERMINAL.has(previous)) {
          void onTerminal(job);
        } else if (!previous && job.kind === "metrics" && TERMINAL.has(job.status)) {
          bumpRefresh();
        }
      });
      if (disposed) { jobUnlisten(); return; }
      unlisteners.push(jobUnlisten);
      const assetsUnlisten = await listen<{ projectId: string }>("assets:changed", ({ payload }) => {
        if (!disposed && payload.projectId === project.id) scheduleRefresh();
      });
      if (disposed) { assetsUnlisten(); return; }
      unlisteners.push(assetsUnlisten);
      // 导入批次提交只推入图库的增量刷新渠道，避免每个批次重算项目总计与去重。
      const importCommitUnlisten = await listen<{ projectId: string }>(
        "assets:import-committed",
        (event) => {
          if (event.payload?.projectId !== project.id) return;
          setLibrarySignal((value) => value + 1);
        },
      );
      if (disposed) importCommitUnlisten();
      else unlisteners.push(importCommitUnlisten);
    };
    void setup().catch(() => undefined);

    return () => {
      disposed = true;
      if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
      unlisteners.forEach((unlisten) => unlisten());
    };
  }, [project.id, bumpRefresh, reloadCollections, reloadJobs, notify, setJobsOpen]);

  const undo = useCallback(async () => {
    try {
      const result = await api.undo();
      if (result) {
        bumpRefresh();
        window.dispatchEvent(new CustomEvent("yoyoku:undo-applied"));
        notify({
          title: S.common.undo,
          message: result.label,
          actionLabel: S.common.redo,
          onAction: () => void redoRef.current?.(),
        });
      } else {
        notify({ message: "没有可撤销的操作" });
      }
    } catch (error) {
      notify({ tone: "danger", title: S.errors.generic, message: normalizeError(error).message });
    }
  }, [bumpRefresh, notify]);

  const redo = useCallback(async () => {
    try {
      const result = await api.redo();
      if (result) {
        bumpRefresh();
        window.dispatchEvent(new CustomEvent("yoyoku:undo-applied"));
        notify({
          title: S.common.redo,
          message: result.label,
          actionLabel: S.common.undo,
          onAction: () => void undoRef.current?.(),
        });
      } else {
        notify({ message: "没有可重做的操作" });
      }
    } catch (error) {
      notify({ tone: "danger", title: S.errors.generic, message: normalizeError(error).message });
    }
  }, [bumpRefresh, notify]);

  const undoRef = useRef(undo);
  const redoRef = useRef(redo);
  undoRef.current = undo;
  redoRef.current = redo;

  // Keyboard dispatch
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (jobsOpen || event.defaultPrevented) return;
      if (event.isComposing || event.keyCode === 229) return;
      const target = event.target as HTMLElement | null;
      const editable =
        !!target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      const mod = event.ctrlKey || event.metaKey;
      if (!mod && event.key === "Escape") {
        if (paletteOpen) {
          setPaletteOpen(false);
          event.preventDefault();
        }
        return;
      }
      if (!mod) return;
      const key = event.key.toLowerCase();
      if (key === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if (key === "f") {
        event.preventDefault();
        requestSearch();
        return;
      }
      if (key === "o") {
        event.preventDefault();
        void openOtherProject();
        return;
      }
      if (key === "i" && !editable) {
        event.preventDefault();
        requestImport();
        return;
      }
      if (key === "s") {
        event.preventDefault();
        window.dispatchEvent(new CustomEvent("yoyoku:save"));
        return;
      }
      if (key === "z" && !editable) {
        event.preventDefault();
        if (event.shiftKey) void redo();
        else void undo();
        return;
      }
      if (key === "y" && !editable) {
        event.preventDefault();
        void redo();
        return;
      }
      if (key === "a" && !editable && page === "library") {
        event.preventDefault();
        void api
          .assetIds(filter)
          .then((ids) => setSelection(ids))
          .catch((error) =>
            notify({ tone: "danger", title: S.errors.generic, message: normalizeError(error).message }),
          );
        return;
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [jobsOpen, paletteOpen, page, filter, notify, requestImport, requestSearch, redo, undo]);

  const runQuality = useCallback(async () => {
    notify({ message: S.quality.rescanning });
    try {
      const result = await api.runQuality();
      bumpRefresh();
      notify({
        tone: "success",
        title: S.quality.title,
        message: S.quality.scanSummary(result.summary.blocking, result.summary.suggestions),
      });
    } catch (error) {
      notify({ tone: "danger", title: S.quality.scanFailed, message: normalizeError(error).message });
    }
  }, [bumpRefresh, notify]);

  const commands = useMemo<PaletteCommand[]>(
    () => [
      { id: "nav-library", label: S.palette.goLibrary, icon: "import", run: () => navigate("library") },
      { id: "nav-crop", label: S.palette.goCrop, icon: "crop", run: () => navigate("crop") },
      { id: "nav-tag", label: S.palette.goTag, icon: "tag", run: () => navigate("tag") },
      { id: "nav-quality", label: S.palette.goQuality, icon: "quality", run: () => navigate("quality") },
      { id: "nav-prompts", label: S.nav.prompts, icon: "library", run: () => navigate("prompts") },
      { id: "nav-export", label: S.palette.goExport, icon: "export", run: () => navigate("export") },
      { id: "nav-settings", label: S.palette.goSettings, icon: "settings", run: () => navigate("settings") },
      { id: "import", label: S.palette.import, icon: "import", hint: "Ctrl+I", run: requestImport },
      { id: "quality-run", label: S.palette.rescan, icon: "refresh", run: runQuality },
      { id: "undo", label: S.palette.undo, icon: "undo", hint: "Ctrl+Z", run: undo },
      { id: "redo", label: S.palette.redo, icon: "redo", hint: "Ctrl+Shift+Z", run: redo },
      {
        id: "theme",
        label: S.palette.toggleTheme,
        icon: "sun",
        run: () => {
          const next = (document.documentElement.dataset.theme === "dark" ? "light" : "dark") as
            | "light"
            | "dark";
          void updateSettings({ theme: next });
        },
      },
      {
        id: "inspector",
        label: S.palette.toggleInspector,
        icon: "panel-right",
        run: () => {
        window.dispatchEvent(new CustomEvent("yoyoku:toggle-inspector"));
      },
      },
      {
        id: "tasks",
        label: S.palette.tasks,
        icon: "tasks",
        run: () => setJobsOpen(true),
      },
      {
        id: "project-folder",
        label: S.settings.openProjectDir,
        icon: "folder-open",
        run: () => void api.revealProject().catch(() => undefined),
      },
      {
        id: "close-project",
        label: S.palette.closeProject,
        icon: "back",
        run: () => requestClose(),
      },
    ],
    [navigate, requestImport, runQuality, undo, redo, updateSettings, setJobsOpen],
  );

  const flushAndClose = useCallback(() => {
    window.dispatchEvent(new CustomEvent("yoyoku:save"));
    window.setTimeout(() => {
      void closeProject();
    }, 220);
  }, [closeProject]);

  const requestClose = useCallback(() => {
    if (hasActiveWorkbenchTasks(project.id)) {
      setCloseConfirm("workbench");
    } else if (runningJobs.length > 0) {
      setCloseConfirm("background");
    } else {
      flushAndClose();
    }
  }, [project.id, runningJobs.length, flushAndClose]);

  const openOtherProject = useCallback(async () => {
    const path = await api.pickFolder("打开项目");
    if (!path) return;
    try {
      const info = await api.openProject(path);
      adoptProject(info);
    } catch (error) {
      notify({ tone: "danger", title: S.projects.openErrorTitle, message: normalizeError(error).message });
    }
  }, [adoptProject, notify]);

  const projectModel = project.model === "sd15" ? "SD 1.5" : project.model === "sdxl" ? "SDXL" : project.model;

  const contextValue = useMemo(
    () => ({
      project,
      appInfo,
      settings,
      updateSettings,
      refreshProject,
      closeProject,
      page,
      navigate,
      selection,
      selectionSet,
      setSelection,
      toggleSelected,
      clearSelection,
      focusedId,
      setFocusedId,
      filter,
      setFilter,
      sort,
      setSort,
      view,
      setView,
      sequence,
      sequenceLabel,
      sequencePending,
      sequenceError,
      refreshSequence,
      workbenchId,
      openWorkbench,
      refreshToken,
      bumpRefresh,
      collections,
      reloadCollections,
      jobs,
      reloadJobs,
      setJobsOpen,
      paletteOpen,
      setPaletteOpen,
      importSignal,
      requestImport,
      searchSignal,
      requestSearch,
      navigateToLibrary,
      librarySignal,
      notify,
    }),
    [
      project,
      appInfo,
      settings,
      updateSettings,
      refreshProject,
      closeProject,
      page,
      navigate,
      selection,
      selectionSet,
      setSelection,
      toggleSelected,
      clearSelection,
      focusedId,
      filter,
      sort,
      view,
      librarySignal,
      sequence,
      sequenceLabel,
      sequencePending,
      sequenceError,
      refreshSequence,
      workbenchId,
      openWorkbench,
      refreshToken,
      bumpRefresh,
      collections,
      reloadCollections,
      jobs,
      reloadJobs,
      paletteOpen,
      importSignal,
      requestImport,
      searchSignal,
      requestSearch,
      navigateToLibrary,
      notify,
    ],
  );

  return (
    <ProjectProvider value={contextValue}>
      <div className={classNames("app-shell", sidebarCollapsed && "sidebar-collapsed")}>
        <header className="topbar" data-tauri-drag-region>
          <div className="topbar-left" data-tauri-drag-region="deep">
            <IconButton icon="back" label={S.nav.back} onClick={requestClose} />
            <div className="brand" aria-label={S.app.name}>
              <span className="brand-word">Yoyoku</span>
            </div>
            <span className="topbar-sep" />
            <Dropdown
              width={260}
              align="start"
              renderTrigger={(toggle, open) => (
                <button type="button" className="project-chip" onClick={toggle} aria-haspopup="menu" aria-expanded={open}>
                  <Icon name="layers" className="sm" />
                  <span className="name">{project.name}</span>
                  <Badge tone="info">{projectModel}</Badge>
                  <Icon name="chevron-down" className="sm" />
                </button>
              )}
            >
              {(close) => (
                <>
                  <MenuLabel>{project.name}</MenuLabel>
                  <div className="hint project-menu-path">
                    {project.root}
                  </div>
                  {project.triggerWord ? (
                    <dl className="project-menu-trigger">
                      <dt className="sidebar-trigger-label">{S.settings.triggerWord}</dt>
                      <dd className="sidebar-trigger-value">{project.triggerWord}</dd>
                    </dl>
                  ) : null}
                  <MenuItem
                    icon="folder-open"
                    onClick={() => {
                      close();
                      void api.revealProject().catch((error) =>
                        notify({ tone: "danger", title: S.errors.generic, message: normalizeError(error).message }),
                      );
                    }}
                  >
                    {S.settings.openProjectDir}
                  </MenuItem>
                </>
              )}
            </Dropdown>
          </div>
          <div className="topbar-actions">
            {!appInfo?.workerReady && appInfo?.workerError ? (
              <span className="badge danger" title={appInfo.workerError}>
                <Icon name="alert" className="sm" />
                运行时
              </span>
            ) : null}
            <TasksButton compact projectTasks={jobs} />
            <Dropdown
              className="topbar-more"
              width={220}
              align="end"
              renderTrigger={(toggle, open) => (
                <button
                  type="button"
                  className={classNames("btn icon", UTILITY_NAV.some((item) => page === item.id) && "active")}
                  aria-label="更多"
                  aria-haspopup="menu"
                  aria-expanded={open}
                  title="更多"
                  onClick={toggle}
                >
                  <Icon name="more" />
                </button>
              )}
            >
              {(close) => (
                <>
                  <MenuLabel>更多</MenuLabel>
                  {UTILITY_NAV.map((item) => (
                    <MenuItem key={item.id} icon={item.icon} active={page === item.id} onClick={() => {
                      close();
                      navigate(item.id);
                    }}>
                      {item.label}
                    </MenuItem>
                  ))}
                </>
              )}
            </Dropdown>
            <span className="topbar-controls-sep" />
            <WindowControls />
          </div>
        </header>

        <div className="app-body">
          <aside className="sidebar" aria-label="主导航">
            <div className="sidebar-head">
              <button
                type="button"
                className="sidebar-toggle"
                onClick={() => setSidebarCollapsed((value) => !value)}
                title={sidebarCollapsed ? "展开侧栏" : "收起侧栏"}
                aria-label={sidebarCollapsed ? "展开侧栏" : "收起侧栏"}
              >
                <Icon name={sidebarCollapsed ? "chevron-right" : "chevron-left"} className="sm" />
              </button>
            </div>
            <nav className="sidebar-nav">
              {NAV.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-item ${page === item.id ? "active" : ""}`}
                  onClick={() => navigate(item.id)}
                  aria-current={page === item.id ? "page" : undefined}
                  aria-label={item.label}
                  title={item.label}
                >
                  <Icon name={item.icon} />
                  <span className="nav-label">{item.label}</span>
                  {item.id === "library" && project.counts.valid > 0 ? (
                    <span className="count nav-badge">{project.counts.valid}</span>
                  ) : null}
                </button>
              ))}
              <div className="nav-utility-sep" />
              {UTILITY_NAV.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={classNames("nav-item nav-utility", page === item.id && "active")}
                  onClick={() => navigate(item.id)}
                  aria-current={page === item.id ? "page" : undefined}
                  aria-label={item.label}
                  title={item.label}
                >
                  <Icon name={item.icon} />
                  <span className="nav-label">{item.label}</span>
                </button>
              ))}
            </nav>
            {project.triggerWord && (
              <dl className="sidebar-foot">
                <dt className="sidebar-trigger-label">{S.settings.triggerWord}</dt>
                <dd className="sidebar-trigger-value">{project.triggerWord}</dd>
              </dl>
            )}
          </aside>

          <DatasetFilterProvider active={DATASET_PAGES.has(page)}>
            <main className="main-area">
              {page === "tag" ? <DatasetFilterBar className="tag-dataset-filter-bar" /> : null}
              <div className="page-stack">
                <div className="page-host" hidden={page !== "library"}>
                  <LibraryPage active={page === "library"} />
                </div>
                <div className="page-host" hidden={page !== "crop" || cropMode !== "masonry"}>
                  {visited.has("crop") ? (
                    <CropBoardPage
                      active={page === "crop" && cropMode === "masonry"}
                      mode={cropMode}
                      onModeChange={setCropMode}
                    />
                  ) : null}
                </div>
                <div className="page-host" hidden={page !== "crop" || cropMode !== "single"}>
                  {visited.has("crop") && cropWorkbenchReady ? (
                    <WorkbenchPage
                      active={page === "crop" && cropMode === "single"}
                      workspace="crop"
                      cropMode={cropMode}
                      onCropModeChange={setCropMode}
                    />
                  ) : null}
                </div>
                <div className="page-host" hidden={page !== "tag"}>
                  {visited.has("tag") ? <WorkbenchPage active={page === "tag"} workspace="tag" /> : null}
                </div>
                <div className="page-host" hidden={page !== "quality"}>
                  {visited.has("quality") ? <QualityPage active={page === "quality"} /> : null}
                </div>
                <div className="page-host" hidden={page !== "prompts"}>
                  {visited.has("prompts") ? (
                    <PromptLibraryPage active={page === "prompts"} />
                  ) : null}
                </div>
                <div className="page-host" hidden={page !== "export"}>
                  {visited.has("export") ? <ExportPage active={page === "export"} /> : null}
                </div>
                <div className="page-host" hidden={page !== "settings"}>
                  {visited.has("settings") ? <SettingsPage active={page === "settings"} /> : null}
                </div>
              </div>
            </main>
          </DatasetFilterProvider>
        </div>

        <nav className="bottom-nav" aria-label="底部导航">
          {NAV.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`bottom-nav-item ${page === item.id ? "active" : ""}`}
              onClick={() => navigate(item.id)}
              aria-current={page === item.id ? "page" : undefined}
            >
              <Icon name={item.icon} />
              <span>{item.label}</span>
            </button>
          ))}
          <TasksButton bottom projectTasks={jobs} />
        </nav>

        <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />
        <ConfirmDialog
          open={closeConfirm !== null}
          title={S.common.closeProject}
          body={
            <p>{closeConfirm === "workbench"
              ? "返回项目列表会中断当前工作台的 AI 打标或联动裁剪。已保存的结果会保留。"
              : "项目任务会继续在后台运行。返回项目列表后，可在「任务」中查看进度。"}</p>
          }
          confirmLabel={S.common.closeProject}
          onClose={() => setCloseConfirm(null)}
          onConfirm={flushAndClose}
        />
      </div>
    </ProjectProvider>
  );
}
