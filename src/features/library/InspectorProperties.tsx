import { useEffect, useState, type ReactNode } from "react";
import { Segmented } from "../../components/ui";
import { api, normalizeError } from "../../lib/api";
import type { AssetDetail, ImageColorInfo } from "../../lib/types";
import { formatBytes, formatPercent } from "../../lib/utils";

function Property({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="inspector-property">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Histogram({ color }: { color: ImageColorInfo }) {
  const [view, setView] = useState<"luminance" | "rgb">("luminance");
  const series = view === "luminance"
    ? [{ key: "luminance", values: color.luminance }]
    : [
        { key: "red", values: color.red },
        { key: "green", values: color.green },
        { key: "blue", values: color.blue },
      ];
  const peak = Math.max(1, ...series.flatMap(({ values }) => values));

  return (
    <div className="inspector-histogram">
      <Segmented
        compact
        ariaLabel="色阶直方图通道"
        value={view}
        onChange={setView}
        options={[{ value: "luminance", label: "亮度" }, { value: "rgb", label: "RGB" }]}
      />
      <svg
        viewBox="0 0 256 70"
        preserveAspectRatio="none"
        role="img"
        aria-label={view === "luminance" ? "亮度直方图" : "红、绿、蓝通道直方图"}
      >
        <path className="histogram-grid" d="M.5 0V70 M64.5 0V70 M128.5 0V70 M192.5 0V70 M255.5 0V70 M0 69.5H256" />
        {series.map(({ key, values }) => (
          <path
            key={key}
            className={`histogram-series histogram-${key}`}
            d={values.map((count, index) => {
              const height = (count / peak) * 64;
              return count > 0 ? `M${index} 69v-${height}h1v${height}z` : "";
            }).join("")}
          />
        ))}
      </svg>
      <div className="inspector-histogram-axis" aria-hidden="true"><span>0</span><span>128</span><span>255</span></div>
      <small className="muted">{color.hasAlpha ? "原图采样 · 透明区域按白底统计" : "原图采样"}</small>
    </div>
  );
}

export function InspectorProperties({ detail, projectId }: { detail: AssetDetail; projectId: string }) {
  const { id, displayVersion } = detail.summary;
  const { missing, sourcePath } = detail;
  const [result, setResult] = useState<{ data: ImageColorInfo } | { error: string } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (missing) return;
    let cancelled = false;
    void api.assetColorInfo(id, projectId).then(
      (data) => { if (!cancelled) setResult({ data }); },
      (error) => { if (!cancelled) setResult({ error: normalizeError(error).message }); },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt, displayVersion, id, missing, projectId, sourcePath]);

  const color = result && "data" in result ? result.data : null;
  const error = result && "error" in result ? result.error : null;
  return (
    <section className="inspector-section" aria-labelledby="inspector-properties-title">
      <h4 className="group-title" id="inspector-properties-title">属性</h4>
      <dl className="inspector-properties">
        <Property label="文件格式">{detail.summary.format}</Property>
        <Property label="文件大小">{formatBytes(detail.filesize)}</Property>
        <Property label="原始尺寸">{detail.origWidth} × {detail.origHeight} px</Property>
        <Property label="计划输出">{detail.summary.outWidth} × {detail.summary.outHeight} px</Property>
        <Property label="裁去面积">{formatPercent(detail.summary.cropRatio)}</Property>
        <Property label="色彩模式">{color?.sourceMode ?? "—"}</Property>
        <Property label="色彩空间">{color ? color.colorSpace ?? "未标记" : "—"}</Property>
        <Property label="ICC 配置文件">
          {color ? (color.icc ? color.iccDescription || "已嵌入" : "未嵌入") : "—"}
        </Property>
        <Property label="透明通道">{(color?.hasAlpha ?? detail.hasAlpha) ? "有" : "无"}</Property>
        <div className="inspector-property inspector-property-chart">
          <dt>色阶分布</dt>
          <dd>
            {color ? <Histogram color={color} /> : (
              <div className="stack" aria-live="polite">
                <span className="muted" title={error || undefined}>
                  {missing ? "源文件失联" : error ? "无法读取颜色信息" : "正在分析颜色…"}
                </span>
                {error && !missing ? (
                  <button type="button" className="btn sm subtle" onClick={() => { setResult(null); setAttempt(attempt + 1); }}>
                    重试
                  </button>
                ) : null}
              </div>
            )}
          </dd>
        </div>
        {color ? (
          <>
            <Property label="平均亮度">{formatPercent(color.exposure)}</Property>
            <Property label="暗部 / 高光">{formatPercent(color.darkRatio)} / {formatPercent(color.brightRatio)}</Property>
            <Property label="对比度">{formatPercent(color.contrast)}</Property>
            <Property label="平均饱和度">{formatPercent(color.saturation)}</Property>
            <Property label="颜色丰富度">{color.colorfulness.toLocaleString("zh-CN", { maximumFractionDigits: 3 })}</Property>
          </>
        ) : null}
      </dl>
    </section>
  );
}
