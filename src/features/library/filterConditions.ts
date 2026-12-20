import type { SelectOption } from "../../components/ui";
import type { AssetFilter, CollectionInfo, FilterExpression } from "../../lib/types";

export type Group = Extract<FilterExpression, { kind: "group" }>;
export type Rule = Extract<FilterExpression, { kind: "rule" }>;
export type Option = [value: string, label: string];
type Field = [value: string, label: string, options: "text" | "number" | "levels" | Option[]];

export const levelChannels = [
  { value: "luminance", label: "亮度" },
  { value: "red", label: "红色（R）" },
  { value: "green", label: "绿色（G）" },
  { value: "blue", label: "蓝色（B）" },
];
export const levelComparisons = [
  { value: "gt", label: "高于" },
  { value: "lt", label: "低于" },
  { value: "gte", label: "至少" },
  { value: "lte", label: "至多" },
];
export interface Levels {
  channel: string;
  start: number | null;
  end: number | null;
  threshold: number | null;
}
export const defaultLevels: Levels = { channel: "luminance", start: 0, end: 31, threshold: 10 };

const yesNo: Option[] = [["yes", "是"], ["no", "否"]];
const fields: [string, Field[]][] = [
  ["标注与审核", [
    ["status", "审核状态", [["pending", "待审核"], ["approved", "已通过"], ["review", "需复核"], ["excluded", "已排除"]]],
    ["tag", "标签", "text"],
    ["caption", "标注正文", "text"],
    ["hasCaption", "有标注内容", yesNo],
    ["captionMode", "标注模式", [["tags", "标签"], ["nl", "自然语言"], ["mixed", "混合"]]],
    ["triggerDisabled", "停用触发词", yesNo],
    ["note", "备注", "text"],
    ["issueLevel", "质检级别", [["blocking", "阻断"], ["suggestion", "建议"], ["ignored", "已忽略"]]],
    ["issueRule", "质检问题", [
      ["source_missing", "原图丢失"], ["caption_empty", "标注为空"], ["output_blocked", "输出尺寸受阻"],
      ["crop_empty", "裁剪无有效像素"], ["animated", "多帧图片"], ["low_resolution", "短边偏低"],
      ["extreme_aspect", "超长比例"], ["heavy_crop", "裁剪面积较大"], ["heavy_pad", "补边面积较大"],
      ["upscale", "需要放大"], ["transparent", "透明像素"], ["icc_anomaly", "嵌入色彩异常"],
      ["unreviewed", "未人工审核"], ["trigger_missing", "触发词缺失"], ["trigger_duplicate", "触发词重复"],
      ["text_truncated", "文本偏长"], ["blur", "疑似模糊"], ["exposure", "曝光异常"],
      ["exact_duplicate", "精确重复"], ["near_duplicate", "感知近似重复"],
      ["duplicate_weight", "重复权重过高"], ["sidecar_conflict", "标注候选冲突"],
    ]],
  ]],
  ["文件与尺寸", [
    ["name", "文件名", "text"],
    ["path", "相对路径", "text"],
    ["extension", "扩展名", "text"],
    ["fileSize", "文件大小（MiB）", "number"],
    ["orientation", "方向", [["portrait", "竖图"], ["landscape", "横图"], ["square", "方图"]]],
    ["width", "原图宽度（px）", "number"],
    ["height", "原图高度（px）", "number"],
    ["shortEdge", "原图短边（px）", "number"],
    ["longEdge", "原图长边（px）", "number"],
    ["ratio", "原图宽高比", "number"],
    ["outWidth", "输出宽度（px）", "number"],
    ["outHeight", "输出高度（px）", "number"],
    ["alpha", "带透明通道", yesNo],
    ["missing", "原图丢失", yesNo],
  ]],
  ["整理与裁剪", [
    ["levels", "色阶占比", "levels"],
    ["favorite", "已收藏", yesNo],
    ["duplicate", "属于重复组", yesNo],
    ["draft", "有裁剪草稿", yesNo],
    ["cropped", "已应用图像处理", yesNo],
    ["split", "用途", [["train", "训练"], ["val", "验证"], ["unassigned", "未分配"]]],
    ["collection", "手动集合", []],
  ]],
];

export const definitions = Object.fromEntries(fields.flatMap(([, entries]) => entries).map((item) => [item[0], item]));
export const textOperators: Option[] = [["contains", "包含"], ["is", "等于"], ["regex", "匹配正则"]];
export const numberOperators: Option[] = [["gte", "≥"], ["lte", "≤"], ["is", "="], ["gt", ">"], ["lt", "<"]];
export const fieldGroups = fields.map(([label, entries]) => ({
  label,
  options: entries.map(([value, label]) => ({ value, label })),
}));
export const scopeOptions = [{ value: "library", label: "图库" }, { value: "recycled", label: "回收区" }];
export const matchOptions = [{ value: "all", label: "全部满足（AND）" }, { value: "any", label: "任一满足（OR）" }];

export function selectOptions(options: Option[]): SelectOption[] {
  return options.map(([value, label]) => ({ value, label }));
}

export function rule(field: string, value: string, operator = "is"): Rule {
  return { kind: "rule", field, operator, value, negated: false };
}

export function group(children: FilterExpression[] = [], mode: Group["mode"] = "all"): Group {
  return { kind: "group", mode, negated: false, children };
}

export function readLevels(value: string): Partial<Levels> | null {
  try {
    const parsed = JSON.parse(value) as Partial<Levels> | null;
    if (parsed && typeof parsed === "object") return parsed;
  } catch {
    // A saved filter may contain a value that needs to be corrected.
  }
  return null;
}

export function describeFilterRule(node: Rule, collections: CollectionInfo[]): string {
  const [, fieldLabel, options] = definitions[node.field] ?? [node.field, node.field, "text"];
  let label: string;
  if (options === "levels") {
    const levels = readLevels(node.value);
    if (levels && typeof levels.channel === "string" && levels.start != null && levels.end != null && levels.threshold != null) {
      const channel = levelChannels.find((option) => option.value === levels.channel)?.label ?? levels.channel;
      const comparison = numberOperators.find(([value]) => value === node.operator)?.[1] ?? node.operator;
      label = `${channel} ${levels.start}–${levels.end} 占比 ${comparison} ${levels.threshold}%`;
    } else {
      label = fieldLabel;
    }
  } else if (typeof options === "string") {
    const operators = options === "number" ? numberOperators : textOperators;
    const comparison = operators.find(([value]) => value === node.operator)?.[1] ?? node.operator;
    label = options === "text"
      ? `${fieldLabel}${comparison}「${node.value}」`
      : `${fieldLabel} ${comparison} ${node.value}`;
  } else {
    const value = node.field === "collection"
      ? collections.find((item) => item.id === node.value)?.name ?? "已删除的集合"
      : options.find(([value]) => value === node.value)?.[1] ?? node.value;
    label = options === yesNo && node.value === "yes" ? fieldLabel : `${fieldLabel} · ${value}`;
  }
  return node.negated ? `取反 · ${label}` : label;
}

function combineConditions(children: FilterExpression[], expression?: FilterExpression | null): Group {
  if (!expression) return group(children);
  if (children.length === 0 && expression.kind === "group") return expression;
  if (expression.kind === "group" && expression.mode === "all" && !expression.negated) {
    return group([...children, ...expression.children]);
  }
  return group([...children, expression]);
}

function replaceRule(
  node: FilterExpression,
  original: Rule,
  replacement: Rule | null,
): FilterExpression | null {
  if (node.kind === "rule") return node === original ? replacement : node;
  const children = node.children
    .map((child) => replaceRule(child, original, replacement))
    .filter((child) => child !== null);
  if (children.length === 0) return null;
  return children.length === node.children.length && children.every((child, index) => child === node.children[index])
    ? node
    : { ...node, children };
}

export function buildFilterConditions(filter: AssetFilter) {
  const legacy: FilterExpression[] = [];
  const updateLegacy = new Map<Rule, (current: AssetFilter, next: Rule | null) => AssetFilter>();

  const addChoices = (
    key: "statuses" | "orientations" | "collectionIds" | "issueRules" | "issueLevels",
    field: string,
    mode: Group["mode"] = "any",
  ) => {
    const rules = [...new Set(filter[key])].map((value) => rule(field, value));
    if (!rules.length) return;
    legacy.push(rules.length === 1 ? rules[0] : group(rules, mode));
    for (const original of rules) {
      updateLegacy.set(original, (current, next) => {
        if (!next) return { ...current, [key]: current[key].filter((value) => value !== original.value) };
        const updated = [...new Set(current[key])].map((value) => value === original.value ? next : rule(field, value));
        const condition = updated.length === 1 ? updated[0] : group(updated, mode);
        return { ...current, [key]: [], expression: combineConditions([condition], current.expression) };
      });
    }
  };
  const addSingle = (original: Rule, reset: Partial<AssetFilter>) => {
    legacy.push(original);
    updateLegacy.set(original, (current, next) => ({
      ...current,
      ...reset,
      expression: next ? combineConditions([next], current.expression) : current.expression,
    }));
  };

  addChoices("statuses", "status");
  addChoices("orientations", "orientation");
  addChoices("collectionIds", "collection");
  addChoices("issueRules", "issueRule");
  addChoices("issueLevels", "issueLevel", "all");
  if (filter.split) addSingle(rule("split", filter.split), { split: null });
  if (filter.favoriteOnly) addSingle(rule("favorite", "yes"), { favoriteOnly: false });
  if (filter.duplicateOnly) addSingle(rule("duplicate", "yes"), { duplicateOnly: false });
  if (filter.hasDraft) addSingle(rule("draft", "yes"), { hasDraft: false });
  if (filter.minShortEdge != null) addSingle(rule("shortEdge", String(filter.minShortEdge), "gte"), { minShortEdge: null });
  if (filter.maxShortEdge != null) addSingle(rule("shortEdge", String(filter.maxShortEdge), "lte"), { maxShortEdge: null });

  return {
    root: combineConditions(legacy, filter.expression),
    updateRule(current: AssetFilter, original: Rule, next: Rule | null): AssetFilter {
      const update = updateLegacy.get(original);
      if (update) return update(current, next);
      if (!current.expression) return current;
      return { ...current, expression: replaceRule(current.expression, original, next) };
    },
  };
}

