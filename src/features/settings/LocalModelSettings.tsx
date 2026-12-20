import { useCallback, useEffect, useState } from "react";
import { useRoot } from "../../app/AppProvider";
import { Icon } from "../../components/Icon";
import { Badge, ConfirmDialog, Field, IconButton, Modal, Notice, Select, Spinner } from "../../components/ui";
import { api, normalizeError } from "../../lib/api";
import { S } from "../../lib/strings";
import type { AppInfo, ModelInfo } from "../../lib/types";
import { formatBytes } from "../../lib/utils";
import { ModelDownloadDialog } from "./ModelDownloadDialog";
import { SettingsDisclosure } from "./SettingsDisclosure";

export function LocalModelSettings({ active, projectSettings = false }: {
  active: boolean;
  projectSettings?: boolean;
}) {
  const { appInfo, modelRevision, notify, pingWorker, settings, updateSettings } = useRoot();
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [pythonList, setPythonList] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState("");
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [directory, setDirectory] = useState<{ path: string | null } | null>(null);
  const [confirmPython, setConfirmPython] = useState("");
  const [imageSlots, setImageSlots] = useState(settings.imageSlots);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [next, list] = await Promise.all([api.appInfo(), api.models()]);
      setInfo(next);
      setModels(list.filter((model) => model.kind !== "vlm"));
    } catch (reason) {
      setError(normalizeError(reason).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (active) void load();
  }, [active, load, modelRevision]);

  useEffect(() => {
    if (active) void api.discoverPython().then(setPythonList).catch(() => setPythonList([]));
  }, [active]);

  useEffect(() => setImageSlots(settings.imageSlots), [settings.imageSlots]);

  const runtime = info ?? appInfo;
  const python = runtime?.selectedPython ?? "";
  const bundled = runtime?.bundledPython ?? "";
  const paths = [...new Set([bundled, python, ...pythonList].filter(Boolean))];
  const pathOptions = paths.map((path) => ({
    value: path,
    label: path,
    hint: path === bundled ? "应用自带" : undefined,
  }));

  const run = async (label: string, action: () => Promise<void>) => {
    setBusy(label);
    setError("");
    try {
      await action();
    } catch (reason) {
      setError(normalizeError(reason).message);
    } finally {
      setBusy("");
    }
  };

  const selectPython = async (path: string) => {
    await api.selectPython(path === bundled ? null : path);
    setInfo(await api.appInfo());
  };

  const install = (path: string) => {
    setConfirmPython("");
    return run("正在安装打标环境…", async () => {
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const locale = zone === "Asia/Shanghai" || zone === "Asia/Urumqi" ? "zh-CN" : navigator.language;
      const source = await api.installPython(path, true, locale);
      notify({ tone: "success", message: `打标环境已就绪（${source}）` });
    });
  };

  const changeDirectory = (migrate: boolean) => {
    if (!directory) return;
    return run(migrate ? "正在迁移模型…" : "正在切换目录…", async () => {
      const retained = await api.changeModelsDir(directory.path, migrate);
      setDirectory(null);
      await load();
      notify(retained.length ? {
        tone: "warning",
        title: "目录已切换，以下原目录需要手动清理",
        message: retained.join("\n"),
      } : { tone: "success", message: migrate ? "模型目录已切换，迁移完成" : "模型目录已切换" });
    }).finally(() => setDirectory(null));
  };

  return (
    <section className={`settings-card ${projectSettings ? "full" : ""}`}>
      <div className="row-wrap local-model-header">
        <h3><Icon name="sparkles" />{S.settings.localModels}</h3>
        <div className="spacer" />
        <button type="button" className="btn secondary sm" disabled={!!busy} onClick={() => setDownloadOpen(true)}>
          <Icon name="download" className="sm" />下载模型
        </button>
        <IconButton icon="refresh" label="刷新本地模型" onClick={() => void load()} disabled={loading || !!busy} />
      </div>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <div className="local-model-controls">
        <Field label={S.settings.modelsDir} className="local-path-field">
          <div className="input-row">
            <div
              className="input mono local-path-display"
              role="textbox"
              aria-readonly="true"
              aria-label="模型存放目录"
              title={runtime?.modelsDir}
            >
              {runtime?.modelsDir || "—"}
            </div>
            <IconButton icon="folder-open" label="选择模型目录" disabled={!!busy || !runtime}
              onClick={() => void run("正在选择目录…", async () => {
                const path = await api.pickFolder("选择模型存放目录");
                if (path && path !== runtime?.modelsDir) setDirectory({ path });
              })} />
            <IconButton icon="external" label="打开模型目录" disabled={!!busy || !runtime}
              onClick={() => void run("正在打开目录…", api.openModelsDir)} />
          </div>
          {runtime && runtime.modelsDir !== runtime.defaultModelsDir ? (
            <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => setDirectory({ path: null })}>恢复默认目录</button>
          ) : null}
        </Field>
        <Field label={S.settings.pythonPath} className="local-path-field">
          <div className="input-row">
            <Select className="mono local-python-select" value={python} options={pathOptions} title={python}
              ariaLabel="Python 解释器路径" disabled={!!busy || !runtime}
              onChange={(path) => void run("正在切换 Python…", () => selectPython(path))} />
            <IconButton icon="folder-open" label="选择 Python 解释器" disabled={!!busy || !runtime}
              onClick={() => void run("正在选择 Python…", async () => {
                const path = await api.pickPython();
                if (path) await selectPython(path);
              })} />
          </div>
        </Field>
        {projectSettings ? (
          <Field label="图像处理并发">
            <div className="input-row">
              <input className="input number" type="number" min={1} max={8} value={imageSlots}
                aria-label="图像处理并发" onChange={(event) => setImageSlots(event.target.valueAsNumber || 1)} />
              <button type="button" className="btn subtle" onClick={() => void updateSettings({
                imageSlots: Math.min(8, Math.max(1, Math.round(imageSlots))),
              })}>保存并发</button>
            </div>
          </Field>
        ) : null}
      </div>
      <div className="row-wrap">
        <button type="button" className="btn secondary" disabled={!!busy || !python}
          onClick={() => setConfirmPython(python)}><Icon name="download" />安装打标环境</button>
        <button type="button" className="btn subtle" disabled={!!busy}
          onClick={() => void run("正在测试图像运行时…", async () => {
            const ok = await pingWorker();
            setInfo(await api.appInfo());
            notify({ tone: ok ? "success" : "danger", message: ok ? S.settings.workerOk : S.settings.workerFail });
          })}><Icon name="play" />测试图像运行时</button>
        {busy ? <span className="row small" role="status"><Spinner />{busy}</span> : null}
      </div>
      <SettingsDisclosure title="模型清单"
        detail={loading ? "正在刷新…" : `已安装 ${models.filter((model) => model.status === "available").length} / ${models.length}`}>
        {models.length ? (
          <div className="local-model-table-scroll" tabIndex={0} role="region" aria-label="本地模型清单">
            <table className="model-table local-model-table">
              <thead><tr>
                <th>{S.settings.modelName}</th>
                <th>{S.settings.modelVersion}</th>
                <th>{S.settings.modelSize}</th>
                <th>{S.settings.modelDevice}</th>
                <th>本地路径</th>
                <th>{S.settings.modelStatus}</th>
              </tr></thead>
              <tbody>
                {models.map((model) => (
                  <tr key={model.id}>
                    <td>{model.name}</td>
                    <td>{model.version}</td>
                    <td>{model.sizeBytes ? formatBytes(model.sizeBytes) : "—"}</td>
                    <td>{model.device}</td>
                    <td className="mono local-model-path" title={model.path}>{model.path || "—"}</td>
                    <td><Badge tone={model.status === "available" ? "success" : "warning"}>
                      {model.status === "available" ? S.settings.modelAvailable : S.settings.modelUnavailable}
                    </Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="hint">{loading ? "正在读取本地模型…" : "暂无本地模型"}</p>}
      </SettingsDisclosure>
      <ModelDownloadDialog open={active && downloadOpen} onClose={() => setDownloadOpen(false)} />
      <ConfirmDialog open={active && !!confirmPython}
        title={confirmPython === bundled ? "下载并安装打标依赖？" : "向外部 Python 安装依赖？"}
        body={<><span className="local-model-path mono">{confirmPython}</span><br />将在这个环境中下载并安装打标所需的库，包括 PyTorch。</>}
        confirmLabel="确认安装" onConfirm={() => void install(confirmPython)} onClose={() => setConfirmPython("")} />
      <Modal open={active && !!directory} title="迁移已下载的模型？"
        onClose={() => { if (!busy) setDirectory(null); }}
        footer={<>
          <button type="button" className="btn ghost" disabled={!!busy} onClick={() => setDirectory(null)}>取消</button>
          <button type="button" className="btn subtle" disabled={!!busy} onClick={() => void changeDirectory(false)}>仅切换目录</button>
          <button type="button" className="btn primary" disabled={!!busy} onClick={() => void changeDirectory(true)}>
            {busy ? <Spinner /> : null}迁移并切换
          </button>
        </>}>
        <div className="small muted">新模型目录</div>
        <div className="mono local-model-path">{directory?.path ?? runtime?.defaultModelsDir}</div>
      </Modal>
    </section>
  );
}
