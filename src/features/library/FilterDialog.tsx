import { useState } from "react";
import { Icon } from "../../components/Icon";
import { Modal, Notice, Select, Spinner } from "../../components/ui";
import { api, normalizeError } from "../../lib/api";
import type { AssetFilter, CollectionInfo, FilterExpression } from "../../lib/types";
import { emptyFilter } from "../../lib/utils";
import {
  defaultLevels,
  definitions,
  fieldGroups,
  group,
  levelChannels,
  levelComparisons,
  matchOptions,
  numberOperators,
  readLevels,
  rule,
  scopeOptions,
  selectOptions,
  textOperators,
  type Group,
  type Levels,
  type Option,
  type Rule,
} from "./filterConditions";

export function FilterDialog({ filter, initialRoot, condition, collections, onClose, onApply, onSave }: {
  filter: AssetFilter;
  initialRoot: Group;
  condition?: { kind: "scope" } | { kind: "rule"; node: Rule; update: (node: Rule) => AssetFilter };
  collections: CollectionInfo[];
  onClose: () => void;
  onApply: (filter: AssetFilter) => void;
  onSave: (filter: AssetFilter) => void;
}) {
  const [root, setRoot] = useState(initialRoot);
  const [editedRule, setEditedRule] = useState(condition?.kind === "rule" ? condition.node : null);
  const [recycled, setRecycled] = useState(filter.recycledOnly);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const update = (next: FilterExpression) => {
    if (next.kind === "group") setRoot(next);
    setError("");
  };
  const submit = async (action: (filter: AssetFilter) => void) => {
    let next: AssetFilter = {
      ...emptyFilter(),
      expression: root.children.length ? root : null,
      recycledOnly: recycled,
      query: filter.query,
      regexSearch: filter.regexSearch,
      searchTarget: filter.searchTarget,
      searchCaseSensitive: filter.searchCaseSensitive,
    };
    if (condition?.kind === "rule" && editedRule) {
      next = condition.update(editedRule);
    } else if (condition?.kind === "scope") {
      next = { ...filter, recycledOnly: recycled };
    }
    setBusy(true);
    setError("");
    try {
      await api.validateAssetFilter(next);
      action(next);
    } catch (error) {
      setError(normalizeError(error).message);
    } finally {
      setBusy(false);
    }
  };
  const collectionOptions: Option[] = collections.filter((item) => item.kind !== "query").map((item) => [item.id, item.name]);
  const scopeSelect = (
    <div className="row-wrap small">
      <label htmlFor="gallery-filter-scope">图片范围</label>
      <Select id="gallery-filter-scope" ariaLabel="图片范围" options={scopeOptions}
        value={recycled ? "recycled" : "library"} onChange={(value) => setRecycled(value === "recycled")} />
    </div>
  );

  return (
    <Modal
      open
      title={condition ? "修改筛选条件" : "筛选图片"}
      width={condition?.kind === "scope" ? undefined : "wide"}
      onClose={() => !busy && onClose()}
      initialFocus={editedRule ? ".gallery-filter-value:not([disabled]), .gallery-levels-inputs .select" : "#gallery-filter-scope"}
      footer={
        <>
          {!condition ? (
            <button type="button" className="btn subtle" disabled={busy} onClick={() => void submit(onSave)}>存为智能集合</button>
          ) : null}
          <button type="button" className="btn primary" disabled={busy} onClick={() => void submit(onApply)}>
            {busy ? <Spinner /> : null}应用筛选
          </button>
        </>
      }
    >
      <fieldset className="gallery-filter-form" disabled={busy}>
        {editedRule ? (
          <FilterNode node={editedRule} onChange={(next) => {
            if (next.kind === "rule") setEditedRule(next);
            setError("");
          }} depth={1} collectionOptions={collectionOptions} />
        ) : condition?.kind === "scope" ? scopeSelect : (
          <>
            <div className="row-wrap gallery-filter-scope">
              {scopeSelect}
              <button type="button" className="btn ghost sm" onClick={() => { setRoot(group()); setRecycled(false); setError(""); }}>
                重置条件
              </button>
            </div>
            <FilterNode node={root} onChange={update} depth={1} collectionOptions={collectionOptions} />
          </>
        )}
        {error ? <Notice tone="danger"><span className="gallery-pattern-error">{error}</span></Notice> : null}
      </fieldset>
    </Modal>
  );
}

function FilterNode({ node, onChange, onRemove, depth, collectionOptions }: {
  node: FilterExpression;
  onChange: (node: FilterExpression) => void;
  onRemove?: () => void;
  depth: number;
  collectionOptions: Option[];
}) {
  const negate = (
    <label className="gallery-filter-negate" title="反转匹配结果">
      <input type="checkbox" checked={node.negated} onChange={(event) => onChange({ ...node, negated: event.target.checked })} />
      取反
    </label>
  );
  const remove = onRemove ? (
    <button type="button" className="btn icon ghost sm" aria-label={node.kind === "group" ? "删除条件组" : "删除条件"} onClick={onRemove}>
      <Icon name="x" className="sm" />
    </button>
  ) : null;

  if (node.kind === "group") {
    return (
      <div className="gallery-filter-group">
        <div className="row-wrap gallery-filter-group-head">
          <Select ariaLabel="组内匹配方式" options={matchOptions}
            value={node.mode} onChange={(value) => onChange({ ...node, mode: value === "any" ? "any" : "all" })} />
          {negate}
          {remove}
        </div>
        {node.children.map((child, index) => (
          <FilterNode
            key={index}
            node={child}
            depth={depth + 1}
            collectionOptions={collectionOptions}
            onChange={(next) => onChange({ ...node, children: node.children.map((item, position) => position === index ? next : item) })}
            onRemove={() => onChange({ ...node, children: node.children.filter((_, position) => position !== index) })}
          />
        ))}
        <div className="row-wrap">
          <button type="button" className="btn subtle sm" disabled={depth >= 12} onClick={() => onChange({ ...node, children: [...node.children, rule("status", "pending")] })}>
            <Icon name="plus" className="sm" /> 条件
          </button>
          <button type="button" className="btn ghost sm" disabled={depth >= 11} onClick={() => onChange({ ...node, children: [...node.children, group([rule("status", "pending")])] })}>
            <Icon name="plus" className="sm" /> 条件组
          </button>
        </div>
      </div>
    );
  }

  const definition = definitions[node.field];
  const options = node.field === "collection" ? collectionOptions : definition?.[2] ?? [];
  const operators = options === "text" ? textOperators : options === "number" ? numberOperators : null;
  const selectValues = typeof options === "string" ? [] : selectOptions(options);
  if (typeof options !== "string" && node.value && !selectValues.some((option) => option.value === node.value)) {
    selectValues.unshift({ value: node.value, label: node.field === "collection" ? "已删除的集合" : node.value });
  }
  return (
    <div className="gallery-filter-rule">
      <Select
        ariaLabel="筛选字段"
        value={node.field}
        groups={fieldGroups}
        options={definition ? undefined : [{ value: node.field, label: node.field, disabled: true }]}
        onChange={(field) => {
          const choices = field === "collection" ? collectionOptions : definitions[field][2];
          if (choices === "levels") {
            onChange({ ...node, field, operator: "gt", value: JSON.stringify(defaultLevels) });
            return;
          }
          const operator = choices === "number" ? "gte" : choices === "text" ? "contains" : "is";
          onChange({ ...node, field, operator, value: typeof choices === "string" ? "" : choices[0]?.[0] ?? "" });
        }}
      />
      {operators ? (
        <Select ariaLabel="比较方式" value={node.operator} options={selectOptions(operators)}
          onChange={(operator) => onChange({ ...node, operator })} />
      ) : null}
      {options === "levels" ? null : typeof options === "string" ? (
        <input
          className="input gallery-filter-value"
          aria-label="条件值"
          type={options === "number" ? "number" : "text"}
          min={0}
          step="any"
          value={node.value}
          placeholder={node.operator === "regex" ? "^示例" : node.field === "extension" ? "png" : undefined}
          onChange={(event) => onChange({ ...node, value: event.target.value })}
        />
      ) : (
        <Select className="gallery-filter-value" ariaLabel="条件值" value={node.value}
          options={selectValues} placeholder={selectValues.length ? "请选择" : "暂无可选项"}
          disabled={!selectValues.length} onChange={(value) => onChange({ ...node, value })} />
      )}
      {negate}
      {remove}
      {options === "levels" ? <LevelsInputs node={node} onChange={onChange} /> : null}
    </div>
  );
}

function LevelsInputs({ node, onChange }: { node: Rule; onChange: (node: Rule) => void }) {
  const levels = { ...defaultLevels, ...readLevels(node.value) };
  const update = (patch: Partial<Levels>) => onChange({ ...node, value: JSON.stringify({ ...levels, ...patch }) });
  return (
    <div className="gallery-levels-inputs">
      <Select ariaLabel="色阶通道" options={levelChannels} value={levels.channel} onChange={(channel) => update({ channel })} />
      <label>
        起点
        <input className="input" type="number" min={0} max={255} step={1} value={levels.start ?? ""}
          onChange={(event) => update({ start: event.target.value === "" ? null : event.target.valueAsNumber })} />
      </label>
      <label>
        终点
        <input className="input" type="number" min={0} max={255} step={1} value={levels.end ?? ""}
          onChange={(event) => update({ end: event.target.value === "" ? null : event.target.valueAsNumber })} />
      </label>
      <Select ariaLabel="占比比较方式" options={levelComparisons} value={node.operator}
        onChange={(operator) => onChange({ ...node, operator })} />
      <label>
        占比（%）
        <input className="input" type="number" min={0} max={100} step="any" value={levels.threshold ?? ""}
          onChange={(event) => update({ threshold: event.target.value === "" ? null : event.target.valueAsNumber })} />
      </label>
    </div>
  );
}
