import { useEffect, useId, useState } from "react";
import { useRoot } from "../../app/AppProvider";
import { Icon } from "../../components/Icon";
import { Badge, Modal, Notice, Spinner } from "../../components/ui";
import { api, normalizeError } from "../../lib/api";
import { useAppTasks } from "../../lib/tasks";
import type { ModelCatalogEntry } from "../../lib/types";
import { classNames } from "../../lib/utils";

export function ModelDownloadDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { startModelDownload } = useRoot();
  const tasks = useAppTasks();
  const group = useId();
  const [catalog, setCatalog] = useState<ModelCatalogEntry[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const running = new Set(tasks.filter((task) => task.model && task.status === "running").map((task) => task.model?.id));
  const selected = catalog.find((entry) => entry.id === selectedId && !running.has(entry.id));

  useEffect(() => {
    if (!open) return;
    let disposed = false;
    setLoading(true);
    setError("");
    setCatalog([]);
    setSelectedId("");
    void api.modelCatalog().then((entries) => {
      if (disposed) return;
      setCatalog(entries);
      setSelectedId(entries.find((entry) => !entry.installed)?.id ?? entries[0]?.id ?? "");
    }).catch((reason) => {
      if (!disposed) setError(normalizeError(reason).message);
    }).finally(() => {
      if (!disposed) setLoading(false);
    });
    return () => { disposed = true; };
  }, [open]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="下载本地模型"
      footer={(
        <>
          <button type="button" className="btn subtle" onClick={onClose}>取消</button>
          <button type="button" className="btn primary" disabled={!selected || loading || !!error} onClick={() => {
            if (!selected) return;
            startModelDownload(selected.id, selected.name);
            onClose();
          }}>
            <Icon name="download" />
            {selected?.installed ? "检查并补全文件" : "开始下载"}
          </button>
        </>
      )}
    >
      {loading && <div className="loading-line" role="status"><Spinner /> 正在读取模型列表</div>}
      {error && <Notice tone="danger">{error}</Notice>}
      {!loading && !error && !catalog.length && <p className="hint">暂无可下载的模型</p>}
      <div className="model-download-list" role="group" aria-label="可下载的模型">
        {catalog.map((entry) => (
          <label key={entry.id} className={classNames("model-download-row", selected?.id === entry.id && "selected")}>
            <input type="radio" name={group} checked={selected?.id === entry.id} disabled={running.has(entry.id)} onChange={() => setSelectedId(entry.id)} />
            <span className="grow">
              <span className="model-download-name">
                {entry.name}
                {running.has(entry.id) ? <Badge tone="info">下载中</Badge> : entry.installed && <Badge tone="success">已安装</Badge>}
              </span>
              <span className="model-download-meta">
                {entry.id.startsWith("microsoft--") ? "自然语言描述" : "标签建议"} · {entry.approxSize}
              </span>
            </span>
          </label>
        ))}
      </div>
    </Modal>
  );
}
