import { useId, useRef, useState, type FormEvent } from "react";
import { Icon } from "../../components/Icon";
import { Field, IconButton, Segmented, Spinner, Toggle } from "../../components/ui";
import { api, normalizeError } from "../../lib/api";
import type { RegexTestResult } from "../../lib/types";
import type { RegexSample } from "./regexSyntax";

const MAX_TARGETS = 16;

function CaptureText({ text, truncated }: { text: string | null; truncated?: boolean }) {
  return text === null ? <span className="muted">未捕获</span> :
    text === "" ? <span className="muted">空字符串</span> :
      <code>{text}{truncated ? "…" : ""}</code>;
}

function TestResult({ result }: { result?: RegexTestResult }) {
  if (!result) return null;
  if (result.kind === "error") return <p className="error-text">{result.message}</p>;
  if (result.kind === "replace") {
    return (
      <>
        <span className="label">{result.count ? `替换 ${result.count} 处` : "未匹配，保留原文"}</span>
        <CaptureText text={result.output} />
      </>
    );
  }
  if (!result.matches.length) return <span className="label">未匹配</span>;
  return (
    <>
      <span className="label">{result.moreMatches ? "显示前 20 处匹配" : `匹配 ${result.matches.length} 处`}</span>
      <ol className="regex-matches">
        {result.matches.map(([whole, ...groups], index) => (
          <li key={index}>
            <CaptureText {...whole} />
            {groups.length ? (
              <dl>
                {groups.map(({ name, text, truncated }, group) => (
                  <div key={group}>
                    <dt>{name ?? `组 ${group + 1}`}</dt>
                    <dd><CaptureText text={text} truncated={truncated} /></dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </li>
        ))}
      </ol>
      {result.moreGroups ? <span className="label">每处只显示前 12 个捕获组</span> : null}
    </>
  );
}

export function RegexTester({ sample }: { sample?: RegexSample }) {
  const id = useId();
  const nextId = useRef(1);
  const [pattern, setPattern] = useState(sample?.pattern ?? "");
  const [mode, setMode] = useState<"match" | "replace">(sample?.replacement === undefined ? "match" : "replace");
  const [ignoreCase, setIgnoreCase] = useState(false);
  const [replacement, setReplacement] = useState(sample?.replacement ?? "");
  const [targets, setTargets] = useState([{ id: 0, text: sample?.target ?? "" }]);
  const [results, setResults] = useState<RegexTestResult[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const clearResult = () => {
    setError("");
    setResults(null);
  };

  const run = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !pattern) return;
    setBusy(true);
    clearResult();
    try {
      setResults(await api.testRegex({
        pattern,
        ignoreCase,
        targets: targets.map(({ text }) => text),
        replacement: mode === "replace" ? replacement : undefined,
      }));
    } catch (cause) {
      setError(normalizeError(cause).message);
    } finally {
      setBusy(false);
    }
  };

  const focusTarget = (targetId: number) => {
    requestAnimationFrame(() => document.getElementById(`${id}-target-${targetId}`)?.focus());
  };

  return (
    <section className="regex-tester" aria-labelledby={`${id}-title`}>
      <h4 id={`${id}-title`}>正则试验器</h4>
      <form onSubmit={(event) => void run(event)} onChange={clearResult}>
        <fieldset disabled={busy}>
          <div className="row-wrap regex-tester-options">
            <Segmented
              ariaLabel="试验模式"
              value={mode}
              onChange={(value) => { setMode(value); clearResult(); }}
              options={[{ value: "match", label: "匹配" }, { value: "replace", label: "替换" }]}
              compact
            />
            <Toggle
              checked={ignoreCase}
              onChange={(value) => { setIgnoreCase(value); clearResult(); }}
              label="忽略大小写"
            />
          </div>
          <Field label="正则表达式" htmlFor={`${id}-pattern`}>
            <textarea
              id={`${id}-pattern`}
              className="textarea mono"
              data-regex-pattern
              rows={2}
              spellCheck={false}
              placeholder={String.raw`\bcat\b`}
              value={pattern}
              onChange={(event) => setPattern(event.target.value)}
            />
          </Field>
          {mode === "replace" ? (
            <Field label="替换为" htmlFor={`${id}-replace`}>
              <textarea
                id={`${id}-replace`}
                className="textarea mono"
                rows={1}
                spellCheck={false}
                placeholder="留空则删除匹配内容"
                value={replacement}
                onChange={(event) => setReplacement(event.target.value)}
              />
            </Field>
          ) : null}
          <div className="regex-targets">
            {targets.map((target, index) => (
              <div className="regex-target" key={target.id}>
                <div className="regex-target-heading">
                  <label className="label" htmlFor={`${id}-target-${target.id}`}>目标文本 {index + 1}</label>
                  <IconButton
                    icon="trash"
                    size="sm"
                    label={`移除目标文本 ${index + 1}`}
                    disabled={targets.length === 1}
                    onClick={() => {
                      const remaining = targets.filter((row) => row.id !== target.id);
                      setTargets(remaining);
                      clearResult();
                      focusTarget(remaining[Math.min(index, remaining.length - 1)].id);
                    }}
                  />
                </div>
                <textarea
                  id={`${id}-target-${target.id}`}
                  className="textarea mono"
                  rows={2}
                  spellCheck={false}
                  value={target.text}
                  onChange={(event) => {
                    const text = event.target.value;
                    setTargets((rows) => rows.map((row) => row.id === target.id ? { ...row, text } : row));
                  }}
                />
                {results?.[index] ? <div className="regex-result"><TestResult result={results[index]} /></div> : null}
              </div>
            ))}
          </div>
          <div className="row-wrap">
            <button type="submit" className="btn primary" disabled={!pattern || busy}>
              {busy ? <Spinner /> : <Icon name="play" />}
              {busy ? "正在试验" : "运行试验"}
            </button>
            <button
              type="button"
              className="btn subtle"
              disabled={targets.length >= MAX_TARGETS}
              onClick={() => {
                const targetId = nextId.current++;
                setTargets((rows) => [...rows, { id: targetId, text: "" }]);
                clearResult();
                focusTarget(targetId);
              }}
            >
              <Icon name="plus" />添加目标文本
            </button>
          </div>
        </fieldset>
        {error ? <div className="regex-test-error error-text" role="alert">{error}</div> : null}
        <span className="sr-only" role="status">
          {busy ? "正在试验" : results ? `已处理 ${results.length} 条目标文本` : ""}
        </span>
      </form>
    </section>
  );
}
