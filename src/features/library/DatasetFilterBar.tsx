import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useProject } from "../../app/ProjectContext";
import { Icon } from "../../components/Icon";
import { PromptDialog } from "../../components/ui";
import { api, normalizeError } from "../../lib/api";
import { S } from "../../lib/strings";
import type { AssetFilter } from "../../lib/types";
import { classNames, emptyFilter, filterRuleCount, filterUsesLevels } from "../../lib/utils";
import { isActiveTask } from "../../lib/tasks";
import { FilterDialog } from "./FilterDialog";
import { GallerySearch, useGallerySearch } from "./GallerySearch";
import { buildFilterConditions, describeFilterRule, type Group, type Rule } from "./filterConditions";

type FilterDialogTarget = "all" | "scope" | Rule;

interface FilterBarState {
  search: ReturnType<typeof useGallerySearch>;
  inputRef: RefObject<HTMLInputElement | null>;
  filterCount: number;
  root: Group;
  openFilter: (target: FilterDialogTarget) => void;
  removeRule: (rule: Rule) => void;
  clearScope: () => void;
  clearAll: () => void;
}

const FilterBarContext = createContext<FilterBarState | null>(null);

export function DatasetFilterProvider({ active, children }: { active: boolean; children: ReactNode }) {
  const { filter, setFilter, sort, collections, reloadCollections, notify, searchSignal, page } = useProject();
  const [filterDialog, setFilterDialog] = useState<{
    target: FilterDialogTarget;
    conditions: ReturnType<typeof buildFilterConditions>;
  } | null>(null);
  const [smartFilter, setSmartFilter] = useState<AssetFilter | null>(null);
  const search = useGallerySearch(filter, setFilter);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastSearchSignal = useRef(searchSignal);
  const conditions = useMemo(() => buildFilterConditions(filter), [filter]);
  const filterCount = filterRuleCount(conditions.root) + Number(filter.recycledOnly);
  const filterTarget = filterDialog?.target;

  useEffect(() => {
    if (!active || lastSearchSignal.current === searchSignal) return;
    lastSearchSignal.current = searchSignal;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [active, page, searchSignal]);

  const saveCollection = async (name: string) => {
    if (!smartFilter || !name.trim()) return;
    setSmartFilter(null);
    try {
      await api.createCollection({ name: name.trim(), kind: "query", query: smartFilter, sort });
      await reloadCollections();
      notify({ tone: "success", message: `已保存智能集合「${name.trim()}」` });
    } catch (error) {
      notify({ tone: "danger", title: S.errors.generic, message: normalizeError(error).message });
    }
  };

  return (
    <FilterBarContext.Provider value={{
      search,
      inputRef,
      filterCount,
      root: conditions.root,
      openFilter: (target) => setFilterDialog({ target, conditions }),
      removeRule: (rule) => setFilter((current) => conditions.updateRule(current, rule, null)),
      clearScope: () => setFilter((current) => ({ ...current, recycledOnly: false })),
      clearAll: () => {
        search.reset();
        setFilter(emptyFilter());
      },
    }}>
      {children}
      {active && filterDialog && filterTarget ? (
        <FilterDialog
          filter={filter}
          initialRoot={filterDialog.conditions.root}
          condition={filterTarget === "all" ? undefined : filterTarget === "scope" ? { kind: "scope" } : {
            kind: "rule",
            node: filterTarget,
            update: (node) => filterDialog.conditions.updateRule(filter, filterTarget, node),
          }}
          collections={collections}
          onClose={() => setFilterDialog(null)}
          onApply={(next) => {
            setFilter((current) => ({
              ...next,
              query: current.query,
              regexSearch: current.regexSearch,
              searchTarget: current.searchTarget,
              searchCaseSensitive: current.searchCaseSensitive,
            }));
            setFilterDialog(null);
          }}
          onSave={(next) => {
            setSmartFilter(next);
            setFilterDialog(null);
          }}
        />
      ) : null}
      <PromptDialog
        open={active && smartFilter !== null}
        title={S.library.saveSmartCollection}
        label={S.library.smartCollectionName}
        required
        confirmLabel={S.common.add}
        onSubmit={(value) => void saveCollection(value)}
        onClose={() => setSmartFilter(null)}
      />
    </FilterBarContext.Provider>
  );
}

export function DatasetFilterControls() {
  const { search, inputRef, filterCount, openFilter } = useContext(FilterBarContext)!;
  return (
    <>
      <GallerySearch search={search} inputRef={inputRef} />
      <button
        type="button"
        className={classNames("btn", filterCount > 0 ? "secondary" : "subtle")}
        onClick={() => openFilter("all")}
        aria-haspopup="dialog"
      >
        <Icon name="filter" />
        {S.library.filter}
        {filterCount > 0 ? <span className="count info">{filterCount}</span> : null}
      </button>
    </>
  );
}

export function DatasetFilterChips() {
  const { root, filterCount, openFilter, removeRule, clearScope, clearAll } = useContext(FilterBarContext)!;
  const { filter, collections, jobs, setJobsOpen } = useProject();
  const levelsJob = filterUsesLevels(filter.expression) ? jobs.find((job) => job.kind === "metrics") : undefined;
  const levelsStatus = levelsJob && (isActiveTask(levelsJob) ? "正在分析色阶"
    : ["failed", "completed_with_errors", "cancelled"].includes(levelsJob.status) ? "部分色阶尚未分析" : "");
  if (!filterCount) return null;

  const renderChildren = (group: Group): ReactNode => group.children.map((node, index) => {
    if (node.kind === "rule") {
      return <FilterChip key={index} label={describeFilterRule(node, collections)}
        onEdit={() => openFilter(node)} onRemove={() => removeRule(node)} />;
    }
    const label = `${node.negated ? "取反 · " : ""}${node.mode === "any" ? "任一满足" : "全部满足"}`;
    return <div className="gallery-filter-chip-group" role="group" aria-label={label} key={index}>
      <span className="gallery-filter-chip-group-label" aria-hidden="true">{label}</span>
      {renderChildren(node)}
    </div>;
  });

  return (
    <div className="active-filters" role="group" aria-label="当前筛选条件">
      {filter.recycledOnly ? (
        <FilterChip label="图片范围 · 回收区" onEdit={() => openFilter("scope")} onRemove={clearScope} />
      ) : null}
      {renderChildren(root.mode === "all" && !root.negated
        ? root
        : { kind: "group", mode: "all", negated: false, children: [root] })}
      {levelsStatus ? (
        <button type="button" className="btn subtle sm" onClick={() => setJobsOpen(true)}>{levelsStatus}</button>
      ) : null}
      <button type="button" className="btn ghost sm" onClick={clearAll}>
        {S.common.clearAll}
      </button>
    </div>
  );
}

function FilterChip({ label, onEdit, onRemove }: { label: string; onEdit: () => void; onRemove: () => void }) {
  return (
    <span className="chip active gallery-filter-chip">
      <button type="button" className="gallery-filter-chip-label" aria-haspopup="dialog"
        aria-label={`修改条件：${label}`} title={label} onClick={onEdit}>{label}</button>
      <button type="button" className="x" aria-label={`移除条件：${label}`} title="移除条件" onClick={onRemove}>
        <Icon name="x" className="sm" />
      </button>
    </span>
  );
}

export function DatasetFilterBar({ className }: { className?: string }) {
  return (
    <div className={classNames("dataset-filter-bar", className)}>
      <div className="dataset-filter-controls">
        <DatasetFilterControls />
      </div>
      <DatasetFilterChips />
    </div>
  );
}
