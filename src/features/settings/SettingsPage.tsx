import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { api, normalizeError } from "../../lib/api";
import type { StorageStats } from "../../lib/types";
import { useProject } from "../../app/ProjectContext";
import { S } from "../../lib/strings";
import {
  classNames,
  copyText,
  formatBytes,
  formatNumber,
  prettyPath,
} from "../../lib/utils";
import { Icon } from "../../components/Icon";
import {
  ConfirmDialog,
  Field,
  Notice,
  Segmented,
  Select,
  Spinner,
  Toggle,
} from "../../components/ui";
import { RegexGuide } from "./RegexGuide";
import { VisionSettings } from "./VisionSettings";
import { LocalModelSettings } from "./LocalModelSettings";
import { TranslationSettings } from "./TranslationSettings";
import { SettingsDisclosure } from "./SettingsDisclosure";

export function SettingsPage({ active }: { active: boolean }) {
  const {
    project,
    settings,
    updateSettings,
    refreshProject,
    appInfo,
    notify,
  } = useProject();
  const projectNameId = useId();
  const triggerWordId = useId();
  const [projectName, setProjectName] = useState(project.name);
  const [model, setModel] = useState(project.model);
  const [triggerWord, setTriggerWord] = useState(project.triggerWord);
  const [triggerMode, setTriggerMode] = useState(project.triggerMode);
  const [defaultMode, setDefaultMode] = useState<"tags" | "nl" | "mixed">(project.defaultCaptionMode);
  const [savingProject, setSavingProject] = useState(false);
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [portable, setPortable] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupInfo, setBackupInfo] = useState<{ path: string; missing: string[] } | null>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restorePending, setRestorePending] = useState<{ zip: string; target: string } | null>(null);
  const [clearPending, setClearPending] = useState(false);
  const [modelPending, setModelPending] = useState<string | null>(null);

  useEffect(() => {
    setProjectName(project.name);
    setModel(project.model);
    setTriggerWord(project.triggerWord);
    setTriggerMode(project.triggerMode);
    setDefaultMode(project.defaultCaptionMode);
  }, [project]);

  const loadStats = useCallback(async () => {
    setStatsLoading(true);
    try {
      setStats(await api.storageStats());
    } catch {
      // ignore
    } finally {
      setStatsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (active) void loadStats();
  }, [active, loadStats]);

  const storageTotal = useMemo(() => {
    if (!stats) return 0;
    return (
      stats.originalsBytes +
      stats.cacheBytes +
      stats.stagingBytes +
      stats.exportsBytes +
      stats.databaseBytes
    );
  }, [stats]);

  const saveProject = async () => {
    setSavingProject(true);
    try {
      await api.updateProject({
        name: projectName.trim() || project.name,
        model,
        triggerWord,
        triggerMode,
        defaultCaptionMode: defaultMode,
        settings: {
          ...(model !== project.model
            ? { resolution: model === "sd15" ? [512, 512] : [1024, 1024] }
            : {}),
        },
      });
      await refreshProject();
      notify({ tone: "success", message: S.settings.projectSaved });
    } catch (error) {
      notify({ tone: "danger", title: S.errors.generic, message: normalizeError(error).message });
    } finally {
      setSavingProject(false);
    }
  };

  const clearCache = async () => {
    try {
      const next = await api.clearCache();
      setStats(next);
      setClearPending(false);
      notify({ tone: "success", message: S.settings.cacheCleared });
    } catch (error) {
      notify({ tone: "danger", message: normalizeError(error).message });
    }
  };

  const startBackup = async () => {
    const path = await api.saveZip(`${project.name.replace(/[\\/:*?"<>|]/g, "_")}-backup.zip`);
    if (!path) return;
    setBackupBusy(true);
    setBackupInfo(null);
    try {
      const result = await api.backupProject({ destPath: path, portable });
      setBackupInfo({ path: result.path, missing: result.missing });
      notify({
        tone: result.missing.length > 0 ? "warning" : "success",
        title: S.settings.backupDone,
        message: result.path,
      });
      await loadStats();
    } catch (error) {
      notify({ tone: "danger", title: "备份失败", message: normalizeError(error).message });
    } finally {
      setBackupBusy(false);
    }
  };

  const beginRestore = async () => {
    const zip = await api.pickZip("选择 Yoyoku 备份");
    if (!zip) return;
    const target = await api.pickFolder("选择恢复位置");
    if (!target) return;
    setRestorePending({ zip, target });
  };

  const restore = async () => {
    if (!restorePending) return;
    setRestoreBusy(true);
    try {
      const result = await api.restoreProject(restorePending.zip, restorePending.target);
      setRestorePending(null);
      notify({
        tone: "success",
        title: S.settings.restoreDone,
        message: result.restoredPath,
      });
    } catch (error) {
      notify({ tone: "danger", title: "恢复失败", message: normalizeError(error).message });
    } finally {
      setRestoreBusy(false);
    }
  };

  const diagnostic = async () => {
    const text = [
      `${S.app.name} ${appInfo?.version || ""}`,
      `项目：${project.id} / ${project.name}`,
      `根目录：${project.root}`,
      `模型：${project.model}`,
      `图片：${project.counts.total}`,
      `运行时：${appInfo?.workerPython || "—"}`,
      `运行时错误：${appInfo?.workerError || "无"}`,
      `数据目录：${appInfo?.dataDir || "—"}`,
    ].join("\n");
    const ok = await copyText(text);
    notify({ tone: ok ? "success" : "danger", message: ok ? S.settings.diagnosticCopied : S.errors.clipboard });
  };

  const bar = (label: string, bytes: number, color?: string) => (
    <div className="storage-row" key={label}>
      <div className="storage-top">
        <span>{label}</span>
        <span>{formatBytes(bytes)}</span>
      </div>
      <div className="storage-bar">
        <span
          style={{
            width: `${storageTotal > 0 ? Math.max(1, (bytes / storageTotal) * 100) : 0}%`,
            background: color,
          }}
        />
      </div>
    </div>
  );

  return (
    <div className="page">
      <div className="settings-page">
        <div className="settings-head">
          <h1 className="page-title">{S.settings.title}</h1>
        </div>

        <div className="settings-grid">
          <section className="settings-card full project-settings">
            <h3><Icon name="settings" />{S.settings.project}</h3>
            <div className="settings-fields">
              <Field label={S.settings.projectName} htmlFor={projectNameId}>
                <input id={projectNameId} className="input" value={projectName} onChange={(event) => setProjectName(event.target.value)} />
              </Field>
              <Field label={S.settings.baseModel}>
                <Select
                  value={model}
                  onChange={(next) => {
                    if (project.counts.total > 0 && next !== model) setModelPending(next);
                    else setModel(next);
                  }}
                  ariaLabel={S.settings.baseModel}
                  options={[
                    { value: "sdxl", label: "SDXL（1024 基准）" },
                    { value: "sd15", label: "SD 1.5（512 基准）" },
                    { value: "custom", label: "自定义" },
                  ]}
                />
              </Field>
              <Field label={S.settings.defaultCaptionMode}>
                <Segmented
                  value={defaultMode}
                  ariaLabel={S.settings.defaultCaptionMode}
                  onChange={(value) => setDefaultMode(value as "tags" | "nl" | "mixed")}
                  options={[
                    { value: "tags", label: S.settings.tags },
                    { value: "nl", label: S.settings.nl },
                    { value: "mixed", label: "短语 + 自然语言" },
                  ]}
                />
              </Field>
              <Field label={S.settings.triggerWord} htmlFor={triggerWordId}>
                <input id={triggerWordId} className="input" value={triggerWord} onChange={(event) => setTriggerWord(event.target.value)} />
              </Field>
              <Field label={S.settings.triggerMode}>
                <Select
                  value={triggerMode}
                  onChange={setTriggerMode}
                  ariaLabel={S.settings.triggerMode}
                  options={[
                    { value: "first", label: S.settings.triggerFirst },
                    { value: "prefix", label: S.settings.triggerPrefix },
                    { value: "manual", label: S.settings.triggerManual },
                  ]}
                />
              </Field>
            </div>
            <div className="row-wrap settings-save-row">
              <button type="button" className="btn primary" onClick={() => void saveProject()} disabled={savingProject}>
                {savingProject ? <Spinner /> : <Icon name="save" />}
                {S.settings.saveProject}
              </button>
            </div>
          </section>

          <LocalModelSettings active={active} projectSettings />
          <VisionSettings active={active} />
          <TranslationSettings active={active} />

          <section className="settings-card">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h3><Icon name="hard-drive" />{S.settings.storage}</h3>
              <button type="button" className="btn ghost icon" title="刷新存储统计" aria-label="刷新存储统计"
                onClick={() => void loadStats()} disabled={statsLoading}>
                {statsLoading ? <Spinner /> : <Icon name="refresh" className="sm" />}
              </button>
            </div>
            {stats ? (
              <>
                <div className="path-block">{prettyPath(stats.projectRoot)}</div>
                <div className="storage-bars">
                  {bar(S.settings.originals, stats.originalsBytes)}
                  {bar(S.settings.cache, stats.cacheBytes, "var(--warning)")}
                  {bar(S.settings.exports, stats.exportsBytes, "var(--success)")}
                  {bar(S.settings.staging, stats.stagingBytes, "var(--danger)")}
                  {bar(S.settings.database, stats.databaseBytes, "var(--muted)")}
                </div>
                <div className="meta-grid">
                  <div className="meta-item">
                    <div className="k">{S.settings.assets}</div>
                    <div className="v">{formatNumber(stats.assets)}</div>
                  </div>
                  <div className="meta-item">
                    <div className="k">{S.settings.cacheFiles}</div>
                    <div className="v">{formatNumber(stats.cacheFiles)}</div>
                  </div>
                  <div className="meta-item">
                    <div className="k">{S.settings.thumbnails}</div>
                    <div className="v">{formatBytes(stats.thumbBytes)}</div>
                  </div>
                  <div className="meta-item">
                    <div className="k">{S.settings.display}</div>
                    <div className="v">{formatBytes(stats.displayBytes)}</div>
                  </div>
                </div>
                <div className="row-wrap">
                  <button type="button" className="btn subtle" onClick={() => setClearPending(true)}>
                    <Icon name="broom" />
                    {S.settings.clearCache}
                  </button>
                  <button type="button" className="btn ghost" onClick={() => void api.revealPath(prettyPath(stats.projectRoot))}>
                    <Icon name="folder-open" />
                    {S.settings.openProjectDir}
                  </button>
                </div>
              </>
            ) : (
              <div className="loading-line"><Spinner /> 正在统计存储占用…</div>
            )}
          </section>

          <section className="settings-card">
            <h3><Icon name="database" />{S.settings.backup}</h3>
            <p className="hint">{S.settings.backupBody}</p>
            <Toggle checked={portable} onChange={setPortable} label={S.settings.portable} />
            <div className="row-wrap">
              <button type="button" className="btn primary" onClick={() => void startBackup()} disabled={backupBusy}>
                {backupBusy ? <Spinner /> : <Icon name="archive" />}
                {backupBusy ? S.settings.backingUp : S.settings.backupNow}
              </button>
              <button type="button" className="btn subtle" onClick={() => void beginRestore()} disabled={restoreBusy}>
                {restoreBusy ? <Spinner /> : <Icon name="restore" />}
                {restoreBusy ? S.settings.restoring : S.settings.restore}
              </button>
            </div>
            {backupInfo ? (
              <div className="well">
                <div className="small" style={{ fontWeight: 600 }}>{S.settings.backupDone}</div>
                <div className="path-block" style={{ marginTop: 6 }}>{prettyPath(backupInfo.path)}</div>
                {backupInfo.missing.length > 0 ? (
                  <Notice tone="warning" key="missing">
                    {S.settings.backupMissing}：{backupInfo.missing.slice(0, 8).join("；")}
                    {backupInfo.missing.length > 8 ? ` 等 ${backupInfo.missing.length} 项` : ""}
                  </Notice>
                ) : null}
              </div>
            ) : null}
            <hr className="divider" />
            <div className="group-title">{S.settings.appInfo}</div>
            <div className="info-row">
              <span className="k">{S.settings.version}</span>
              <span className="v mono">{appInfo?.version || "—"}</span>
            </div>
            <div className="info-row">
              <span className="k">{S.settings.dataDir}</span>
              <span className="v mono tiny">{appInfo?.dataDir || "—"}</span>
            </div>
            <div className="row-wrap">
              <button type="button" className="btn ghost sm" onClick={() => void api.workerLogs()}>
                <Icon name="file" className="sm" />
                {S.settings.openLogs}
              </button>
              <button type="button" className="btn ghost sm" onClick={() => void diagnostic()}>
                <Icon name="copy" className="sm" />
                {S.settings.diagnosticReport}
              </button>
            </div>
          </section>

          <section className="settings-card full">
            <h3><Icon name="sun" />{S.settings.appearance}</h3>
            <div className="theme-cards">
              {(
                [
                  ["system", S.settings.themeSystem, "system"],
                  ["light", S.settings.themeLight, "light"],
                  ["dark", S.settings.themeDark, "dark"],
                ] as const
              ).map(([value, label, swatch]) => (
                <button
                  key={value}
                  type="button"
                  className={classNames("theme-card", settings.theme === value && "active")}
                  onClick={() => void updateSettings({ theme: value })}
                >
                  <span className={`theme-swatch ${swatch}`}>
                    <span className="swatch-page" />
                    <span className="swatch-panel" />
                  </span>
                  <span>{label}</span>
                </button>
              ))}
            </div>
            <div className="settings-row">
              <div className="settings-label">{S.settings.density}</div>
              <div className="settings-control">
                <Segmented
                  value={settings.density}
                  onChange={(value) => void updateSettings({ density: value as "comfortable" | "compact" })}
                  options={[
                    { value: "comfortable", label: S.settings.comfortable },
                    { value: "compact", label: S.settings.compact },
                  ]}
                  compact
                />
              </div>
            </div>
            <div className="settings-row">
              <div className="settings-label">
                {S.settings.reduceTransparency}
                <small>{S.settings.reduceTransparencyHint}</small>
              </div>
              <div className="settings-control" style={{ maxWidth: 90 }}>
                <Toggle
                  checked={settings.reduceTransparency}
                  onChange={(value) => void updateSettings({ reduceTransparency: value })}
                  label=""
                  ariaLabel={S.settings.reduceTransparency}
                />
              </div>
            </div>
            <div className="settings-row">
              <div className="settings-label">
                {S.settings.reduceMotion}
                <small>{S.settings.reduceMotionHint}</small>
              </div>
              <div className="settings-control" style={{ maxWidth: 90 }}>
                <Toggle
                  checked={settings.reduceMotion}
                  onChange={(value) => void updateSettings({ reduceMotion: value })}
                  label=""
                  ariaLabel={S.settings.reduceMotion}
                />
              </div>
            </div>
            <div className="settings-row">
              <div className="settings-label">
                {S.settings.smoothZoom}
                <small>{S.settings.smoothZoomHint}</small>
              </div>
              <div className="settings-control" style={{ maxWidth: 90 }}>
                <Toggle
                  checked={settings.smoothZoom}
                  onChange={(value) => void updateSettings({ smoothZoom: value })}
                  label=""
                  ariaLabel={S.settings.smoothZoom}
                />
              </div>
            </div>
            <div className="settings-row">
              <div className="settings-label">{S.settings.highContrast}</div>
              <div className="settings-control" style={{ maxWidth: 90 }}>
                <Toggle
                  checked={settings.highContrast}
                  onChange={(value) => void updateSettings({ highContrast: value })}
                  label=""
                  ariaLabel={S.settings.highContrast}
                />
              </div>
            </div>
            <div className="settings-row">
              <div className="settings-label">{S.settings.largeText}</div>
              <div className="settings-control" style={{ maxWidth: 90 }}>
                <Toggle
                  checked={settings.largeText}
                  onChange={(value) => void updateSettings({ largeText: value })}
                  label=""
                  ariaLabel={S.settings.largeText}
                />
              </div>
            </div>
            <div className="settings-fields">
              <Field label={S.settings.gridCard}>
                <div className="settings-range">
                  <input
                    type="range"
                    aria-label={S.settings.gridCard}
                    aria-valuetext={`${settings.gridCardMin} 像素`}
                    min={112}
                    max={168}
                    step={4}
                    value={settings.gridCardMin}
                    onChange={(event) => void updateSettings({ gridCardMin: Number(event.target.value) })}
                  />
                  <span className="settings-range-value" aria-hidden="true">{settings.gridCardMin} px</span>
                </div>
              </Field>
              <Field label={S.settings.inspectorWidth}>
                <div className="settings-range">
                  <input
                    type="range"
                    aria-label={S.settings.inspectorWidth}
                    aria-valuetext={`${settings.inspectorWidth} 像素`}
                    min={280}
                    max={420}
                    step={8}
                    value={settings.inspectorWidth}
                    onChange={(event) => void updateSettings({ inspectorWidth: Number(event.target.value) })}
                  />
                  <span className="settings-range-value" aria-hidden="true">{settings.inspectorWidth} px</span>
                </div>
              </Field>
            </div>
          </section>

          <section className="settings-card full settings-reference" aria-label="参考">
            <SettingsDisclosure title={S.settings.shortcuts} icon="keyboard">
            <div className="shortcut-list">
              {[
                [S.settings.shortcutOpen, ["Ctrl", "O"]],
                [S.settings.shortcutImport, ["Ctrl", "I"]],
                [S.settings.shortcutSearch, ["Ctrl", "F"]],
                [S.settings.shortcutSelectAll, ["Ctrl", "A"]],
                [S.settings.shortcutUndo, ["Ctrl", "Z"]],
                [S.settings.shortcutRedo, ["Ctrl", "Shift", "Z"]],
                [S.settings.shortcutPalette, ["Ctrl", "K"]],
                [S.settings.shortcutPass, ["Enter"]],
                [S.settings.shortcutSave, ["Ctrl", "S"]],
              ].map(([label, keys]) => (
                <div className="shortcut-row" key={label as string}>
                  <span>{label}</span>
                  <span className="shortcut-keys">
                    {(keys as string[]).map((key) => (
                      <span className="kbd" key={key}>{key}</span>
                    ))}
                  </span>
                </div>
              ))}
            </div>
            </SettingsDisclosure>
            <RegexGuide />
          </section>
        </div>
      </div>


      <ConfirmDialog
        open={clearPending}
        title={S.settings.clearCacheTitle}
        body={S.settings.clearCacheBody}
        confirmLabel={S.settings.clearCache}
        danger
        onClose={() => setClearPending(false)}
        onConfirm={() => void clearCache()}
      />

      <ConfirmDialog
        open={restorePending !== null}
        title={S.settings.restore}
        body={`将把备份解包到「${restorePending?.target || ""}」，然后切换到恢复出的项目。当前项目仍保留在磁盘上。`}
        confirmLabel={S.settings.restore}
        busy={restoreBusy}
        onClose={() => setRestorePending(null)}
        onConfirm={() => void restore()}
      />

      <ConfirmDialog
        open={modelPending !== null}
        title="更改基础模型？"
        body={`项目中有 ${formatNumber(project.counts.total)} 张图片。更改模型只影响默认分辨率与新建配方，不会自动重算既有裁剪；已有图片继续按各自记录解析。`}
        confirmLabel="更改模型"
        onClose={() => setModelPending(null)}
        onConfirm={() => {
          if (modelPending) setModel(modelPending);
          setModelPending(null);
        }}
      />
    </div>
  );
}
