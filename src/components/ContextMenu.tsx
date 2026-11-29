import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./Icon";
import { MenuItem, MenuLabel, MenuSeparator } from "./ui";

export type ContextMenuEntry = {
  id?: string;
  label: string;
  icon?: IconName;
  danger?: boolean;
  disabled?: boolean;
} & ({ action: () => void; children?: never } | { action?: never; children: ContextMenuEntry[] });

export function ContextMenu({ x, y, label, entries, onClose, returnFocus }: {
  x: number;
  y: number;
  label: string;
  entries: ContextMenuEntry[];
  onClose: () => void;
  returnFocus: HTMLElement;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [submenu, setSubmenu] = useState<string | null>(null);
  const group = entries.find((entry) => entry.label === submenu && entry.children);
  const visible = group?.children ?? entries;
  const close = (restoreFocus = true) => {
    onClose();
    if (restoreFocus && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
  };

  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) onClose();
    };
    const onScroll = (event: Event) => {
      if (!menu.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  const lastGroup = useRef<string | null>(null);
  useEffect(() => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>(".menu-item:not([disabled])") || [])];
    const target = submenu ? items[1] ?? items[0] : items.find((item) => item.textContent?.trim() === lastGroup.current) ?? items[0];
    target?.focus({ preventScroll: true });
    lastGroup.current = submenu;
  }, [submenu]);

  const width = Math.min(248, window.innerWidth - 16);
  const left = Math.max(8, Math.min(x, window.innerWidth - width - 8));
  const up = window.innerHeight - y < 270 && y > window.innerHeight / 2;
  return createPortal(
    <div
      ref={menu}
      className="menu"
      role="menu"
      aria-label={group?.label ?? label}
      style={{
        position: "fixed", left, width, zIndex: 110, overflow: "auto",
        top: up ? undefined : Math.max(8, y),
        bottom: up ? Math.max(8, window.innerHeight - y) : undefined,
        maxHeight: Math.min(450, (up ? y : window.innerHeight - y) - 8),
      }}
      onKeyDown={(event) => {
        if (!["Escape", "Tab", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.stopPropagation();
        if (event.key === "Tab") {
          close(false);
          return;
        }
        event.preventDefault();
        if (event.key === "Escape" || event.key === "ArrowLeft") {
          if (group) setSubmenu(null);
          else if (event.key === "Escape") close();
          return;
        }
        const items = [...(menu.current?.querySelectorAll<HTMLElement>(".menu-item:not([disabled])") || [])];
        const index = items.indexOf(document.activeElement as HTMLElement);
        if (event.key === "ArrowRight") {
          if (items[index]?.getAttribute("aria-haspopup")) items[index].click();
          return;
        }
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
          : event.key === "ArrowDown" ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
        items[next]?.focus();
      }}
    >
      {group ? (
        <>
          <MenuItem icon="arrow-left" onClick={() => setSubmenu(null)}>返回</MenuItem>
          <MenuSeparator />
          <MenuLabel>{group.label}</MenuLabel>
        </>
      ) : null}
      {visible.map((entry) => (
        <MenuItem
          key={entry.id ?? entry.label}
          icon={entry.icon}
          danger={entry.danger}
          disabled={entry.disabled}
          submenu={!!entry.children}
          hint={entry.children ? <Icon name="chevron-right" className="sm" /> : undefined}
          onClick={() => {
            if (entry.children) setSubmenu(entry.label);
            else {
              close();
              entry.action();
            }
          }}
        >
          {entry.label}
        </MenuItem>
      ))}
    </div>,
    document.body,
  );
}
