import { invoke } from "@tauri-apps/api/core";
import { trackTask } from "./tasks";
import type {
  ApiErrorShape,
  AppInfo,
  AppSettings,
  AssetDetail,
  ImageColorInfo,
  AssetFilter,
  AssetPatch,
  AssetSort,
  AssetSummary,
  AssetPlanInfo,
  AssetsPage,
  BatchPreview,
  BatchRequest,
  BatchResult,
  CaptionPreviewResult,
  CaptionSaveResult,
  CaptionTagState,
  CollectionInfo,
  CropApplyStart,
  DedupeActionResult,
  DedupeRecycled,
  DedupeScan,
  DedupeSummary,
  MetricsBackfillResult,
  DuplicateGroupView,
  ExportConfig,
  ExportPreview,
  ExportRecordInfo,
  ExportStartResult,
  ImportResult,
  IssueRow,
  JobInfo,
  ModelInfo,
  ModelCatalogEntry,
  ModelDownloadResult,
  CachedTranslation,
  PromptLibraryEntry,
  PromptUpsertRequest,
  TranslateResult,
  TranslationSettings,
  ProjectInfo,
  ProjectUpdate,
  QualityIssues,
  QualityOverview,
  QualitySummary,
  RecentProject,
  RegexTestRequest,
  RegexTestResult,
  ScanPreview,
  ScanRequest,
  StorageStats,
  SuggestionResult,
  TaggerBatchInfo,
  TagBulkRequest,
  TagBulkResult,
  TagTotalsResult,
  TrainingEntry,
  TransformPreview,
  TransformPlan,
  TransformSaveResult,
  WorkerPing,
  VisionConfiguration,
  VisionConnection,
  VisionModel,
  VisionPreferences,
} from "./types";

export class ApiError extends Error {
  code: string;
  retryable: boolean;
  details: unknown;
  itemIds: string[];

  constructor(shape: ApiErrorShape) {
    super(shape.message || "操作失败");
    this.name = "ApiError";
    this.code = shape.code || "APP_ERROR";
    this.retryable = Boolean(shape.retryable);
    this.details = shape.details;
    this.itemIds = shape.itemIds || [];
  }
}

export function normalizeError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (typeof error === "string") {
    return new ApiError({ code: "APP_ERROR", message: error });
  }
  if (error && typeof error === "object") {
    const value = error as Record<string, unknown>;
    if (typeof value.message === "string") {
      return new ApiError({
        code: typeof value.code === "string" ? value.code : "APP_ERROR",
        message: value.message,
        retryable: Boolean(value.retryable),
        details: value.details,
        itemIds: Array.isArray(value.itemIds) ? (value.itemIds as string[]) : [],
      });
    }
  }
  return new ApiError({ code: "APP_ERROR", message: String(error ?? "操作失败") });
}

const trackedCommands: Record<string, { title: string; global?: boolean }> = {
  project_backup: { title: "备份项目" },
  project_restore: { title: "恢复项目备份", global: true },
  asset_relink_root: { title: "重新关联源文件" },
  import_scan: { title: "扫描导入来源" },
  batch_apply: { title: "应用批量编辑" },
  caption_tag_bulk: { title: "批量编辑标签" },
  quality_run: { title: "扫描质量问题" },
  dedupe_scan: { title: "扫描重复图片" },
  dedupe_recycle: { title: "回收重复图片" },
  dedupe_restore: { title: "恢复回收图片" },
  assets_recycle: { title: "回收图片" },
  export_preview: { title: "导出预检" },
  cache_clear: { title: "清理项目缓存" },
  prompt_library_import: { title: "导入提示词库" },
  translate_texts: { title: "翻译文本" },
  vlm_models_discover: { title: "获取视觉模型列表", global: true },
  vlm_model_verify: { title: "验证视觉模型", global: true },
  vlm_prompt_test: { title: "试运行视觉模型", global: true },
};

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const run = async () => {
    try {
      return await invoke<T>(command, args);
    } catch (error) {
      throw normalizeError(error);
    }
  };
  const tracked = trackedCommands[command];
  return tracked ? trackTask(command, tracked.title, run, { global: tracked.global }) : run();
}

export const api = {
  appInfo: () => call<AppInfo>("app_info"),
  workerPing: () => call<WorkerPing>("worker_ping"),
  workerLogs: () => call<void>("worker_logs"),
  getSettings: () => call<AppSettings>("app_settings_get"),
  setSettings: (settings: AppSettings) => call<AppSettings>("app_settings_set", { settings }),
  recentProjects: () => call<RecentProject[]>("recent_projects"),
  removeRecent: (id: string) => call<void>("recent_remove", { id }),
  pinRecent: (id: string) => call<void>("recent_pin", { id }),

  pickFolder: (title?: string) => call<string | null>("dialog_pick_folder", { title }),
  pickPython: () => call<string | null>("dialog_pick_python"),
  discoverPython: () => call<string[]>("python_discover"),
  selectPython: (path: string | null) => call<void>("python_select", { path }),
  installPython: (python: string, confirmed: boolean, locale: string) =>
    call<string>("python_install", { python, confirmed, locale }),
  pickImages: (title?: string) => call<string[]>("dialog_pick_images", { title }),
  pickZip: (title?: string) => call<string | null>("dialog_pick_zip", { title }),
  saveZip: (defaultName?: string) => call<string | null>("dialog_save_zip", { defaultName }),

  createProject: (req: {
    name: string;
    parentDir: string;
    model: string;
    template: string;
    triggerWord: string;
    defaultCaptionMode: string;
  }) => call<ProjectInfo>("project_create", { req }),
  openProject: (path: string) => call<ProjectInfo>("project_open", { path }),
  openRecent: (id: string) => call<ProjectInfo>("project_open_recent", { id }),
  relocateProject: (id: string, path: string) => call<ProjectInfo>("project_relocate", { id, path }),
  closeProject: () => call<void>("project_close"),
  getProject: () => call<ProjectInfo>("project_get"),
  updateProject: (req: ProjectUpdate) => call<ProjectInfo>("project_update", { req }),
  revealProject: () => call<void>("project_reveal"),
  revealPath: (path: string) => call<void>("reveal_path", { path }),
  backupProject: (req: { destPath: string; portable: boolean }) =>
    call<{ path: string; portable: boolean; files: number; missing: string[]; bytes: number }>(
      "project_backup",
      { req },
    ),
  restoreProject: (zipPath: string, targetParent: string) =>
    call<{
      project: ProjectInfo;
      restoredPath: string;
      portable: boolean;
      warnings: string[];
    }>("project_restore", { zipPath, targetParent }),
  relinkRoot: (oldRoot: string, newRoot: string) =>
    call<{ relinked: number; missing: string[] }>("asset_relink_root", {
      req: { oldRoot, newRoot },
    }),

  scanImport: (req: ScanRequest) => call<ScanPreview>("import_scan", { req }),
  startImport: (
    scanId: string,
    collectionId?: string | null,
    mode?: "copy" | "reference",
    duplicatePolicy?: "skip" | "keep",
  ) =>
    call<ImportResult>("import_start", {
      scanId,
      collectionId: collectionId || null,
      mode: mode || null,
      duplicatePolicy: duplicatePolicy || null,
    }),
  retryImport: (jobId: string) => call<ImportResult>("import_retry", { jobId }),

  queryAssets: (
    filter: AssetFilter,
    sort: AssetSort,
    offset: number,
    limit: number,
    cursor?: string | null,
  ) =>
    call<AssetsPage>("assets_query", {
      req: { filter, sort, offset, limit, cursor: cursor || null },
    }),
  assetIds: (filter: AssetFilter, withinIds?: string[], sort?: AssetSort) =>
    call<string[]>("assets_ids", { filter, withinIds, sort }),
  validateAssetFilter: (filter: AssetFilter) => call<void>("assets_filter_validate", { filter }),
  testRegex: (req: RegexTestRequest) => call<RegexTestResult[]>("regex_test", { req }),
  getAsset: (id: string, projectId?: string) => call<AssetDetail>("asset_get", { id, projectId }),
  assetColorInfo: (id: string, projectId: string) => call<ImageColorInfo>("asset_color_info", { id, projectId }),
  assetSummaries: (ids: string[]) => call<AssetSummary[]>("assets_summaries", { ids }),
  assetTransformPlans: (ids: string[]) => call<AssetPlanInfo[]>("assets_transform_plans", { ids }),
  updateAsset: (id: string, patch: AssetPatch) =>
    call<{ asset: AssetSummary; historySeq: number; qualityStale: boolean }>("asset_update", {
      id,
      patch,
    }),
  assetReveal: (id: string, projectId: string) => call<void>("asset_reveal", { id, projectId }),

  batchPreview: (req: BatchRequest) => call<BatchPreview>("batch_preview", { req }),
  batchApply: (previewId: string) => call<BatchResult>("batch_apply", { previewId }),
  undo: (expectedSeq?: number, projectId?: string) =>
    call<{ label: string; seq: number; commandType: string; redoable: boolean; affectedIds: string[] } | null>(
      "undo", { expectedSeq, projectId },
    ),
  redo: () =>
    call<{ label: string; seq: number; commandType: string; redoable: boolean; affectedIds: string[] } | null>(
      "redo",
    ),

  listCollections: () => call<CollectionInfo[]>("collections_list"),
  createCollection: (req: {
    name: string;
    kind: "manual" | "query";
    query?: AssetFilter | null;
    sort?: AssetSort | null;
    targetWidth?: number | null;
    targetHeight?: number | null;
  }) => call<CollectionInfo>("collection_create", { req }),
  updateCollection: (req: {
    id: string;
    name?: string;
    query?: AssetFilter | null;
    sort?: AssetSort | null;
    targetWidth?: number | null;
    targetHeight?: number | null;
  }) => call<CollectionInfo>("collection_update", { req }),
  deleteCollection: (id: string) => call<void>("collection_delete", { id }),
  collectionIds: (id: string) => call<string[]>("collection_ids", { id }),

  transformPreview: (assetId: string, plan: TransformPlan, maxSide = 1600) =>
    call<TransformPreview>("transform_preview", { req: { assetId, plan, maxSide } }),
  transformSave: (assetId: string, plan: TransformPlan, expectedRevision: number, projectId?: string) =>
    call<TransformSaveResult>("transform_save", { req: { assetId, plan, expectedRevision }, projectId }),
  cropApplyBatch: (req: {
    assetIds: string[];
    width: number;
    height: number;
    collectionId?: string | null;
    title?: string;
  }) => call<CropApplyStart>("crop_apply_batch", { req }),
  saveDraft: (assetId: string, plan: TransformPlan) =>
    call<{ draftRevisionId: string | null; savedAt: string | null }>("transform_draft_save", {
      assetId,
      plan,
    }),
  clearDraft: (assetId: string) => call<void>("transform_draft_clear", { assetId }),

  saveCaption: (req: {
    assetId: string;
    mode: string;
    tags: string[];
    text: string;
    expectedRevision: number;
    source?: string;
  }, projectId?: string) => call<CaptionSaveResult>("caption_save", { req, projectId }),
  previewCaption: (req: {
    mode: string;
    tags: string[];
    text: string;
    triggerDisabled?: boolean;
  }) => call<CaptionPreviewResult>("caption_preview", { req }),
  captionTagStateGet: (assetId: string) =>
    call<CaptionTagState>("caption_tag_state_get", { assetId }),
  captionTagStateSet: (assetId: string, tagState: CaptionTagState) =>
    call<void>("caption_tag_state_set", { assetId, tagState }),
  captionTagTotals: (assetIds: string[]) =>
    call<TagTotalsResult>("caption_tag_totals", { assetIds }),
  captionTagBulk: (req: TagBulkRequest) =>
    call<TagBulkResult>("caption_tag_bulk", { req }),
  generateSuggestion: (req: {
    assetId: string;
    model?: string;
    models?: string[];
    threshold?: number;
    characterThreshold?: number;
  }, projectId?: string) => call<SuggestionResult>("suggestion_generate", { req, projectId }),
  taggerBatchBegin: (models: string[], projectId?: string) =>
    call<TaggerBatchInfo>("tagger_batch_begin", { req: { models }, projectId }),
  taggerBatchEnd: (projectId?: string) => call<void>("tagger_batch_end", { projectId }),

  runQuality: () =>
    call<{
      summary: QualitySummary;
      duplicateGroups: number;
      scanned: number;
      durationMs: number;
    }>("quality_run"),
  qualitySummary: () => call<QualitySummary>("quality_summary"),
  qualityIssues: (rule: string, includeIgnored = false, split?: "train" | "val" | null) =>
    call<QualityIssues>("quality_issues", { rule, includeIgnored, split: split || null }),
  ignoreIssue: (issueId: string, reason: string) =>
    call<void>("quality_ignore", { issueId, reason }),
  unignoreIssue: (issueId: string) => call<void>("quality_unignore", { issueId }),
  qualityDuplicates: () => call<DuplicateGroupView[]>("quality_duplicates"),
  duplicateAction: (req: {
    groupId: string;
    action: "keep" | "excludeOthers" | "notDuplicate" | "excludeSelected";
    assetIds?: string[];
    keptAssetId?: string | null;
  }) => call<number>("quality_duplicate_action", { req }),
  qualityOverview: () => call<QualityOverview>("quality_overview"),

  dedupeScan: (threshold?: number) =>
    call<DedupeScan>("dedupe_scan", { threshold: threshold ?? null }),
  dedupeSummary: (threshold?: number) =>
    call<DedupeSummary>("dedupe_summary", { threshold: threshold ?? null }),
  dedupeRecycled: () => call<DedupeRecycled[]>("dedupe_recycled"),
  dedupeRecycle: (assetIds: string[]) =>
    call<DedupeActionResult>("dedupe_recycle", { assetIds }),
  dedupeRestore: (assetIds: string[]) =>
    call<DedupeActionResult>("dedupe_restore", { assetIds }),
  recycleAssets: (assetIds: string[]) =>
    call<DedupeActionResult>("assets_recycle", { assetIds }),
  backfillMetrics: (projectId: string) =>
    call<MetricsBackfillResult>("assets_metrics_backfill", { projectId }),

  exportPreview: (config: ExportConfig) => call<ExportPreview>("export_preview", { config }),
  exportStart: (previewId: string) => call<ExportStartResult>("export_start", { previewId }),
  exportSnapshotConfig: (snapshotId: string) =>
    call<ExportConfig>("export_snapshot_config", { snapshotId }),
  exportRecords: () => call<ExportRecordInfo[]>("export_records"),
  exportRecord: (id: string) => call<ExportRecordInfo>("export_record", { id }),
  exportAbsoluteEntry: (recordId: string) =>
    call<TrainingEntry>("export_absolute_entry", { recordId }),
  openExportOutput: (recordId: string) => call<void>("export_open_output", { recordId }),

  jobs: () => call<JobInfo[]>("jobs_list"),
  recentJobs: () => call<JobInfo[]>("jobs_list_recent"),
  clearFinishedJobs: (projectId: string) => call<number>("jobs_clear_finished", { projectId }),
  pauseJob: (jobId: string) => call<void>("jobs_pause", { jobId }),
  resumeJob: (jobId: string) => call<ImportResult | null>("jobs_resume", { jobId }),
  cancelJob: (jobId: string) => call<void>("jobs_cancel", { jobId }),
  retryFailed: (jobId: string) => call<ImportResult | null>("jobs_retry_failed", { jobId }),

  translateTexts: (texts: string[], to: "zh" | "en") =>
    call<TranslateResult>("translate_texts", { req: { texts, to } }),
  translationSettings: () => call<TranslationSettings>("translation_settings_get"),
  saveTranslationSettings: (settings: Omit<TranslationSettings, "hasKey">, key?: string) =>
    call<TranslationSettings>("translation_settings_save", { settings, key }),
  testIndexTranslation: () => call<string[]>("translation_index_test"),

  promptLibraryList: () => call<PromptLibraryEntry[]>("prompt_library_list"),
  promptLibraryImport: (entries: PromptLibraryEntry[]) =>
    call<number>("prompt_library_import", { entries }),
  promptLibraryUpsert: (req: PromptUpsertRequest) =>
    call<PromptLibraryEntry>("prompt_library_upsert", { req }),
  promptLibraryDelete: (key: string) => call<void>("prompt_library_delete", { key }),
  translationCacheGet: (texts: string[], to: "zh" | "en") =>
    call<CachedTranslation[]>("translation_cache_get", { texts, to }),

  models: () => call<ModelInfo[]>("models_list"),
  visionConfiguration: () => call<VisionConfiguration>("vlm_configuration"),
  visionSavePreferences: (preferences: VisionPreferences) =>
    call<void>("vlm_preferences_save", { preferences }),
  visionSaveConnection: ({ hasKey: _hasKey, verifiedModels: _verifiedModels, ...connection }: VisionConnection, key?: string) =>
    call<VisionConnection>("vlm_connection_save", { connection, key: key ?? null }),
  visionRemoveConnection: (id: string) => call<void>("vlm_connection_remove", { id }),
  visionDiscover: (id: string) => call<VisionModel[]>("vlm_models_discover", { id }),
  visionVerify: (id: string, model: string) => call<VisionModel>("vlm_model_verify", { id, model }),
  visionTestPrompt: (id: string, model: string) => call<{ tags: string[]; caption: string }>("vlm_prompt_test", { id, model }),
  modelCatalog: () => call<ModelCatalogEntry[]>("models_catalog"),
  downloadModel: (modelId: string) => call<ModelDownloadResult>("model_download", { modelId }),
  openModelsDir: () => call<void>("models_open_dir"),
  changeModelsDir: (path: string | null, migrate: boolean) =>
    call<string[]>("models_change_dir", { path, migrate }),
  storageStats: () => call<StorageStats>("storage_stats"),
  clearCache: () => call<StorageStats>("cache_clear"),
};

export type { AssetSummary, IssueRow };
