import { useEffect, useState } from "react";
import { useRoot } from "../../app/AppProvider";
import { Icon } from "../../components/Icon";
import { Field, Notice, Select, Spinner } from "../../components/ui";
import { api, normalizeError } from "../../lib/api";
import type { TranslationSettings as TranslationConfig } from "../../lib/types";

const PROVIDERS = [
  { value: "index", label: "哔哩哔哩 Index-Translate" },
  { value: "baidu", label: "百度翻译 / MyMemory" },
];

export function TranslationSettings({ active }: { active: boolean }) {
  const { settings, updateSettings } = useRoot();
  const [config, setConfig] = useState<TranslationConfig | null>(null);
  const [savedBase, setSavedBase] = useState("");
  const [key, setKey] = useState("");
  const [baiduAppId, setBaiduAppId] = useState(settings.baiduTranslateAppId ?? "");
  const [baiduKey, setBaiduKey] = useState(settings.baiduTranslateKey ?? "");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => {
    if (!active) return;
    let canceled = false;
    setKey("");
    setFeedback(null);
    void api.translationSettings().then((data) => {
      if (canceled) return;
      setConfig(data);
      setSavedBase(data.baseUrl);
    }).catch((reason) => {
      if (!canceled) setFeedback({ text: normalizeError(reason).message, error: true });
    });
    return () => { canceled = true; };
  }, [active]);

  useEffect(() => {
    setBaiduAppId(settings.baiduTranslateAppId ?? "");
    setBaiduKey(settings.baiduTranslateKey ?? "");
  }, [settings.baiduTranslateAppId, settings.baiduTranslateKey]);

  const save = async (test: boolean) => {
    if (!config) return;
    setBusy(true);
    setFeedback(null);
    try {
      const { useIndex, baseUrl, model } = config;
      const next = await api.saveTranslationSettings({ useIndex, baseUrl, model }, useIndex ? key.trim() || undefined : undefined);
      setConfig(next);
      setSavedBase(next.baseUrl);
      setKey("");
      if (!useIndex) {
        await updateSettings({
          baiduTranslateAppId: baiduAppId.trim() || null,
          baiduTranslateKey: baiduKey.trim() || null,
        });
      }
      const result = test ? await api.testIndexTranslation() : null;
      setFeedback({ text: result ? `测试通过 · ${result.join(", ")}` : "翻译设置已保存" });
    } catch (reason) {
      setFeedback({ text: normalizeError(reason).message, error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="settings-card full">
      <h3><Icon name="sparkles" />提示词翻译</h3>
      {config ? <>
        <Field label="翻译服务">
          <Select ariaLabel="翻译服务" value={config.useIndex ? "index" : "baidu"} options={PROVIDERS}
            disabled={busy} onChange={(provider) => setConfig({ ...config, useIndex: provider === "index" })} />
        </Field>
        {config.useIndex ? (
          <div className="local-model-controls">
            <Field label="API 地址">
              <input className="input mono" aria-label="翻译 API 地址" value={config.baseUrl} disabled={busy}
                onChange={(event) => { setConfig({ ...config, baseUrl: event.target.value }); setKey(""); }} />
            </Field>
            <Field label="模型 ID">
              <input className="input mono" aria-label="翻译模型 ID" value={config.model} disabled={busy}
                onChange={(event) => setConfig({ ...config, model: event.target.value })} />
            </Field>
            <Field label="API 密钥">
              <input className="input mono" aria-label="翻译 API 密钥" type="password" value={key}
                disabled={busy} autoComplete="off"
                placeholder={config.hasKey && savedBase === config.baseUrl ? "已保存，留空沿用" : "输入中转站密钥"}
                onChange={(event) => setKey(event.target.value)} />
            </Field>
          </div>
        ) : (
          <div className="local-model-controls">
            <Field label="百度翻译 AppID">
              <input className="input mono" aria-label="百度翻译 AppID" value={baiduAppId} disabled={busy}
                onChange={(event) => setBaiduAppId(event.target.value)} />
            </Field>
            <Field label="百度翻译密钥">
              <input className="input mono" aria-label="百度翻译密钥" type="password" value={baiduKey} disabled={busy}
                onChange={(event) => setBaiduKey(event.target.value)} />
            </Field>
          </div>
        )}
        <div className="row-wrap">
          <button type="button" className="btn subtle sm" disabled={busy} onClick={() => void save(false)}>
            <Icon name="save" className="sm" />保存翻译设置
          </button>
          {config.useIndex ? (
            <button type="button" className="btn secondary sm" disabled={busy} onClick={() => void save(true)}>
              <Icon name="play" className="sm" />保存并测试
            </button>
          ) : null}
          {busy ? <Spinner /> : null}
        </div>
      </> : null}
      {feedback ? <Notice tone={feedback.error ? "danger" : "success"}>{feedback.text}</Notice> : null}
    </section>
  );
}
