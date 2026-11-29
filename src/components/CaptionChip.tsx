import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { classNames } from "../lib/utils";
import { Icon } from "./Icon";

interface Props extends ComponentPropsWithoutRef<"span"> {
  text: string;
  translation?: string;
  sentence?: boolean;
  inactive?: boolean;
  leading?: ReactNode;
  removeLabel?: string;
  onRemove?: () => void;
}

export function CaptionChip({
  text, translation, sentence, inactive, leading, removeLabel, onRemove, className, ...props
}: Props) {
  const wraps = sentence || text.trim().split(/\s+/).length > 8 || /[.!?。！？]/.test(text);
  return (
    <span {...props} className={classNames("tag", wraps && "sentence", inactive && "disabled", className)}>
      {leading}
      <span className="tag-text">
        <span>{text}</span>
        {translation ? <span className="tag-zh">{translation}</span> : null}
        {inactive ? <span className="tag-state">已停用</span> : null}
      </span>
      {onRemove ? (
        <button
          type="button"
          className="tag-remove"
          aria-label={removeLabel || `移除 ${text}`}
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
        >
          <Icon name="x" className="sm" />
        </button>
      ) : null}
    </span>
  );
}
