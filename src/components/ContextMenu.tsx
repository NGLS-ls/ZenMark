import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight } from 'lucide-react';
import {
  computeMenuPosition,
  computeSubmenuPosition,
  type SubmenuPosition,
} from '../utils/contextMenuUtils';

export interface ContextMenuFormatButton {
  id: string;
  label: string;
  title: string;
  active?: boolean;
  icon: React.ReactNode;
  onClick: () => void;
}

export interface ContextMenuActionItem {
  type: 'action';
  id: string;
  label: string;
  icon?: React.ReactNode;
  shortcut?: string;
  badge?: string;
  danger?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  children?: ContextMenuEntry[];
}

export type ContextMenuEntry =
  | { type: 'header'; id: string; label: string }
  | { type: 'separator'; id: string }
  | { type: 'format-strip'; id: string; items: ContextMenuFormatButton[] }
  | ContextMenuActionItem;

export interface ContextMenuProps {
  open: boolean;
  x: number;
  y: number;
  items: ContextMenuEntry[];
  onClose: () => void;
  ariaLabel?: string;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({
  open,
  x,
  y,
  items,
  onClose,
  ariaLabel = '快捷右键菜单',
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);
  const triggerRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const hoverCloseTimerRef = useRef<number | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: x, top: y });
  const [subPos, setSubPos] = useState<SubmenuPosition | null>(null);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [openSubId, setOpenSubId] = useState<string | null>(null);
  const [subActiveIndex, setSubActiveIndex] = useState<number>(-1);

  const actionableIndices = useMemo(() => {
    const indices: number[] = [];
    items.forEach((item, idx) => {
      if (item.type === 'action' && !item.disabled) {
        indices.push(idx);
      }
    });
    return indices;
  }, [items]);

  const activeSubEntry = useMemo(() => {
    if (!openSubId) return null;
    const found = items.find((item) => item.type === 'action' && item.id === openSubId);
    if (found && found.type === 'action' && found.children && found.children.length > 0) {
      return found;
    }
    return null;
  }, [items, openSubId]);

  const subActionableIndices = useMemo(() => {
    const indices: number[] = [];
    if (!activeSubEntry?.children) return indices;
    activeSubEntry.children.forEach((sub, idx) => {
      if (sub.type === 'action' && !sub.disabled) {
        indices.push(idx);
      }
    });
    return indices;
  }, [activeSubEntry]);

  const clearHoverCloseTimer = () => {
    if (hoverCloseTimerRef.current) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (open) {
      setActiveIndex(-1);
      setOpenSubId(null);
      setSubPos(null);
      setSubActiveIndex(-1);
    }
    return () => clearHoverCloseTimer();
  }, [open, x, y]);

  useLayoutEffect(() => {
    if (!open || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const measuredHeight = Math.max(rect.height, menuRef.current.scrollHeight);
    const next = computeMenuPosition(
      x,
      y,
      rect.width || 232,
      measuredHeight || 260,
      window.innerWidth,
      window.innerHeight
    );
    setPos(next);
  }, [open, x, y, items]);

  useLayoutEffect(() => {
    if (!open || !openSubId || !submenuRef.current) {
      setSubPos(null);
      return;
    }
    const triggerEl = triggerRefs.current.get(openSubId);
    if (!triggerEl) {
      setSubPos(null);
      return;
    }
    const triggerRect = triggerEl.getBoundingClientRect();
    const subRect = submenuRef.current.getBoundingClientRect();
    const measuredHeight = Math.max(subRect.height, submenuRef.current.scrollHeight);
    setSubPos(
      computeSubmenuPosition(
        triggerRect,
        subRect.width || 196,
        measuredHeight || 220,
        window.innerWidth,
        window.innerHeight
      )
    );
  }, [open, openSubId, pos, items]);

  useEffect(() => {
    if (!open) return;

    const isInsideMenuTree = (target: EventTarget | null) => {
      const node = target as Node | null;
      if (!node) return false;
      return Boolean(menuRef.current?.contains(node) || submenuRef.current?.contains(node));
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (!isInsideMenuTree(e.target)) {
        onClose();
      }
    };

    const handleScroll = (e: Event) => {
      if (isInsideMenuTree(e.target)) return;
      onClose();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }

      if (actionableIndices.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        if (openSubId && subActionableIndices.length > 0) {
          setSubActiveIndex((prev) => {
            const curPos = subActionableIndices.indexOf(prev);
            const nextPos = curPos === -1 ? 0 : (curPos + 1) % subActionableIndices.length;
            return subActionableIndices[nextPos];
          });
          return;
        }
        setActiveIndex((prev) => {
          const curPos = actionableIndices.indexOf(prev);
          const nextPos = curPos === -1 ? 0 : (curPos + 1) % actionableIndices.length;
          return actionableIndices[nextPos];
        });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        if (openSubId && subActionableIndices.length > 0) {
          setSubActiveIndex((prev) => {
            const curPos = subActionableIndices.indexOf(prev);
            const nextPos =
              curPos <= 0 ? subActionableIndices.length - 1 : (curPos - 1) % subActionableIndices.length;
            return subActionableIndices[nextPos];
          });
          return;
        }
        setActiveIndex((prev) => {
          const curPos = actionableIndices.indexOf(prev);
          const nextPos =
            curPos <= 0 ? actionableIndices.length - 1 : (curPos - 1) % actionableIndices.length;
          return actionableIndices[nextPos];
        });
      } else if (e.key === 'ArrowRight') {
        const current = items[activeIndex];
        if (current && current.type === 'action' && current.children?.length) {
          e.preventDefault();
          e.stopPropagation();
          setOpenSubId(current.id);
          const firstSub = current.children.findIndex((c) => c.type === 'action' && !c.disabled);
          setSubActiveIndex(firstSub);
        }
      } else if (e.key === 'ArrowLeft') {
        if (openSubId) {
          e.preventDefault();
          e.stopPropagation();
          setOpenSubId(null);
          setSubActiveIndex(-1);
        }
      } else if (e.key === 'Enter' || e.key === ' ') {
        if (openSubId && activeSubEntry?.children && subActiveIndex >= 0) {
          const sub = activeSubEntry.children[subActiveIndex];
          if (sub && sub.type === 'action' && !sub.disabled && sub.onClick) {
            e.preventDefault();
            e.stopPropagation();
            onClose();
            sub.onClick();
            return;
          }
        }
        const current = items[activeIndex];
        if (current && current.type === 'action' && !current.disabled) {
          e.preventDefault();
          e.stopPropagation();
          if (current.children?.length) {
            setOpenSubId(current.id);
            const firstSub = current.children.findIndex((c) => c.type === 'action' && !c.disabled);
            setSubActiveIndex(firstSub);
          } else if (current.onClick) {
            onClose();
            current.onClick();
          }
        }
      }
    };

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    window.addEventListener('wheel', handleScroll, { passive: true });
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
      window.removeEventListener('wheel', handleScroll);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [
    open,
    onClose,
    items,
    actionableIndices,
    activeIndex,
    openSubId,
    activeSubEntry,
    subActionableIndices,
    subActiveIndex,
  ]);

  if (!open || items.length === 0 || typeof document === 'undefined') return null;

  return createPortal(
    <>
      <div
        ref={menuRef}
        role="menu"
        aria-label={ariaLabel}
        data-testid="custom-context-menu"
        onContextMenu={(e) => e.preventDefault()}
        className="fixed z-[100] min-w-[228px] max-w-[280px] py-1.5 rounded-xl shadow-2xl select-none text-xs overflow-y-auto"
        style={{
          left: `${pos.left}px`,
          top: `${pos.top}px`,
          maxHeight: 'calc(100vh - 20px)',
          backgroundColor: 'var(--md-bg)',
          border: '1px solid var(--md-border)',
          color: 'var(--md-text)',
        }}
      >
      {items.map((entry, idx) => {
        if (entry.type === 'separator') {
          return (
            <div
              key={entry.id}
              role="separator"
              className="my-1"
              style={{ borderTop: '1px solid var(--md-border)' }}
            />
          );
        }

        if (entry.type === 'header') {
          return (
            <div
              key={entry.id}
              className="px-3 py-1 text-[11px] font-semibold truncate"
              style={{ color: 'var(--md-muted)' }}
            >
              {entry.label}
            </div>
          );
        }

        if (entry.type === 'format-strip') {
          return (
            <div
              key={entry.id}
              role="group"
              aria-label="行内快捷格式"
              className="px-2 py-1 flex items-center justify-between gap-1"
            >
              {entry.items.map((btn) => (
                <button
                  key={btn.id}
                  type="button"
                  title={btn.title}
                  aria-label={btn.title}
                  aria-pressed={btn.active}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onClose();
                    btn.onClick();
                  }}
                  className="flex-1 h-7 flex items-center justify-center rounded-md cursor-pointer transition-colors hover:opacity-85"
                  style={{
                    backgroundColor: btn.active ? 'var(--md-accent)' : 'var(--md-surface)',
                    color: btn.active ? '#FFFFFF' : 'var(--md-text)',
                    border: '1px solid var(--md-border)',
                  }}
                >
                  {btn.icon}
                </button>
              ))}
            </div>
          );
        }

        const isFocused = activeIndex === idx;
        const hasChildren = Boolean(entry.children && entry.children.length > 0);
        const subVisible = hasChildren && openSubId === entry.id;

        return (
          <div
            key={entry.id}
            ref={(el) => {
              if (el) {
                triggerRefs.current.set(entry.id, el);
              } else {
                triggerRefs.current.delete(entry.id);
              }
            }}
            className="relative"
            onMouseEnter={() => {
              clearHoverCloseTimer();
              if (!entry.disabled) setActiveIndex(idx);
              if (hasChildren && !entry.disabled) {
                setOpenSubId(entry.id);
                setSubActiveIndex(-1);
              } else if (openSubId) {
                // Brief tolerance so diagonal pointer movement toward the open submenu does not collapse it
                hoverCloseTimerRef.current = window.setTimeout(() => {
                  setOpenSubId(null);
                  setSubActiveIndex(-1);
                }, 140);
              }
            }}
          >
            <button
              type="button"
              role="menuitem"
              disabled={entry.disabled}
              aria-haspopup={hasChildren ? 'menu' : undefined}
              aria-expanded={hasChildren ? subVisible : undefined}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                if (entry.disabled) return;
                if (hasChildren) {
                  setOpenSubId((cur) => (cur === entry.id ? null : entry.id));
                  return;
                }
                onClose();
                entry.onClick?.();
              }}
              className={`w-full px-3 py-1.5 flex items-center justify-between gap-3 text-left transition-colors ${
                entry.disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'
              } ${entry.danger && !entry.disabled ? 'text-red-600 dark:text-red-400' : ''}`}
              style={{
                backgroundColor: isFocused && !entry.disabled ? 'var(--md-surface)' : 'transparent',
              }}
            >
              <span className="flex items-center gap-2 min-w-0">
                {entry.icon && (
                  <span
                    className="w-4 h-4 flex items-center justify-center shrink-0"
                    style={{
                      color: entry.danger ? undefined : isFocused ? 'var(--md-accent)' : 'var(--md-muted)',
                    }}
                  >
                    {entry.icon}
                  </span>
                )}
                <span className="truncate">{entry.label}</span>
              </span>

              <span
                className="flex items-center gap-1 text-[11px] font-mono shrink-0"
                style={{ color: 'var(--md-muted)' }}
              >
                {entry.badge && (
                  <span
                    className="px-1.5 py-0.2 rounded text-[10px]"
                    style={{
                      backgroundColor: 'var(--md-surface-alt)',
                      color: 'var(--md-accent)',
                    }}
                  >
                    {entry.badge}
                  </span>
                )}
                {entry.shortcut && <span>{entry.shortcut}</span>}
                {hasChildren && <ChevronRight className="w-3.5 h-3.5" />}
              </span>
            </button>
          </div>
        );
      })}
      </div>

      {activeSubEntry && activeSubEntry.children && (
        <div
          ref={submenuRef}
          role="menu"
          aria-label={activeSubEntry.label}
          data-testid="custom-context-submenu"
          onMouseEnter={clearHoverCloseTimer}
          onContextMenu={(e) => e.preventDefault()}
          className="fixed z-[110] min-w-[184px] max-w-[248px] py-1.5 rounded-xl shadow-2xl select-none text-xs overflow-y-auto"
          style={{
            left: `${subPos ? subPos.left : pos.left}px`,
            top: `${subPos ? subPos.top : pos.top}px`,
            maxHeight: `${subPos ? subPos.maxHeight : Math.max(120, window.innerHeight - 20)}px`,
            visibility: subPos ? 'visible' : 'hidden',
            backgroundColor: 'var(--md-bg)',
            border: '1px solid var(--md-border)',
            color: 'var(--md-text)',
          }}
        >
          {activeSubEntry.children.map((sub, subIdx) => {
            if (sub.type === 'separator') {
              return (
                <div
                  key={sub.id}
                  role="separator"
                  className="my-1"
                  style={{ borderTop: '1px solid var(--md-border)' }}
                />
              );
            }
            if (sub.type === 'header') {
              return (
                <div
                  key={sub.id}
                  className="px-3 py-1 text-[11px] font-semibold truncate"
                  style={{ color: 'var(--md-muted)' }}
                >
                  {sub.label}
                </div>
              );
            }
            if (sub.type !== 'action') return null;
            const subFocused = subActiveIndex === subIdx;
            return (
              <button
                key={sub.id}
                type="button"
                role="menuitem"
                disabled={sub.disabled}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (sub.disabled) return;
                  onClose();
                  sub.onClick?.();
                }}
                className={`w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left transition-colors hover:opacity-85 ${
                  sub.disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'
                } ${sub.danger && !sub.disabled ? 'text-red-600 dark:text-red-400' : ''}`}
                style={{
                  backgroundColor: subFocused && !sub.disabled ? 'var(--md-surface)' : 'transparent',
                }}
                onMouseEnter={() => {
                  if (!sub.disabled) setSubActiveIndex(subIdx);
                }}
              >
                <span className="flex items-center gap-2 min-w-0">
                  {sub.icon && (
                    <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0" style={{ color: 'var(--md-muted)' }}>
                      {sub.icon}
                    </span>
                  )}
                  <span className="truncate">{sub.label}</span>
                </span>
                {sub.shortcut && (
                  <span className="text-[11px] font-mono shrink-0" style={{ color: 'var(--md-muted)' }}>
                    {sub.shortcut}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </>,
    document.body
  );
};
