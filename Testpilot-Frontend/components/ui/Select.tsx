"use client";

import {
  Children,
  Fragment,
  isValidElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { IconCheck, IconChevronDown } from "@tabler/icons-react";
import { cx } from "@/components/ui/cx";
import { POPUP_ENTER, POPUP_EXIT } from "@/lib/motion";

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement>;

interface ParsedOption {
  kind: "option";
  value: string;
  label: string;
  disabled: boolean;
}

interface ParsedGroupHeader {
  kind: "group";
  label: string;
}

type ParsedItem = ParsedOption | ParsedGroupHeader;

function extractText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return "";
}

function parseSelectChildren(children: ReactNode): ParsedItem[] {
  const items: ParsedItem[] = [];

  const visit = (nodes: ReactNode) => {
    Children.forEach(nodes, (child) => {
      if (!isValidElement<Record<string, unknown>>(child)) return;

      if (child.type === Fragment) {
        visit(child.props.children as ReactNode);
        return;
      }

      if (child.type === "optgroup") {
        const groupLabel = typeof child.props.label === "string" ? child.props.label : "";
        if (groupLabel) {
          items.push({ kind: "group", label: groupLabel });
        }
        visit(child.props.children as ReactNode);
        return;
      }

      if (child.type === "option") {
        const label = extractText(child.props.children as ReactNode).trim();
        const rawValue = child.props.value;
        const value =
          rawValue !== undefined && rawValue !== null ? String(rawValue) : label;
        items.push({
          kind: "option",
          value,
          label: label || value,
          disabled: Boolean(child.props.disabled),
        });
      }
    });
  };

  visit(children);
  return items;
}

export default function Select({
  className,
  children,
  value,
  defaultValue,
  onChange,
  disabled,
  name,
  id,
  required,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
  title,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [internalValue, setInternalValue] = useState<string>(() =>
    defaultValue !== undefined && defaultValue !== null ? String(defaultValue) : ""
  );
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const [menuStyle, setMenuStyle] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    openUp: boolean;
  } | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const items = useMemo(() => parseSelectChildren(children), [children]);
  const options = useMemo(
    () => items.filter((item): item is ParsedOption => item.kind === "option"),
    [items]
  );

  const isControlled = value !== undefined;
  const currentValue = isControlled ? String(value ?? "") : internalValue;
  const selectedOption =
    options.find((opt) => opt.value === currentValue) ?? options[0] ?? null;

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const estimatedHeight = Math.min(288, Math.max(88, items.length * 36 + 10));
    const openUp = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(288, openUp ? spaceAbove : spaceBelow));
    const minWidth = Math.max(rect.width, 160);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - minWidth - 8));

    setMenuStyle({
      top: openUp ? rect.top - 4 : rect.bottom + 4,
      left,
      width: minWidth,
      maxHeight,
      openUp,
    });
  }, [items.length]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    function handleOutsideClick(e: MouseEvent) {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setHighlightedIndex((prev) => {
          for (let step = 1; step <= options.length; step++) {
            const idx = (prev + step + options.length) % options.length;
            if (!options[idx]?.disabled) return idx;
          }
          return prev;
        });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setHighlightedIndex((prev) => {
          for (let step = 1; step <= options.length; step++) {
            const idx = (prev - step + options.length) % options.length;
            if (!options[idx]?.disabled) return idx;
          }
          return prev;
        });
      } else if (e.key === "Enter" && highlightedIndex >= 0) {
        const opt = options[highlightedIndex];
        if (opt && !opt.disabled) {
          e.preventDefault();
          if (!isControlled) setInternalValue(opt.value);
          if (onChange) {
            onChange({
              target: { value: opt.value, name: name ?? "" },
              currentTarget: { value: opt.value, name: name ?? "" },
            } as unknown as ChangeEvent<HTMLSelectElement>);
          }
          setOpen(false);
          triggerRef.current?.focus();
        }
      }
    }

    function handleViewportChange() {
      updatePosition();
    }

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
  }, [open, highlightedIndex, options, isControlled, onChange, name, updatePosition]);

  const handleSelect = (opt: ParsedOption) => {
    if (opt.disabled) return;
    if (!isControlled) setInternalValue(opt.value);
    if (onChange) {
      onChange({
        target: { value: opt.value, name: name ?? "" },
        currentTarget: { value: opt.value, name: name ?? "" },
      } as unknown as ChangeEvent<HTMLSelectElement>);
    }
    setOpen(false);
    triggerRef.current?.focus();
  };

  let runningOptionIndex = -1;

  return (
    <>
      {name ? (
        <input type="hidden" name={name} value={currentValue} required={required} />
      ) : null}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        title={title}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        onClick={() => {
          if (disabled) return;
          setOpen((prev) => {
            const next = !prev;
            if (next) {
              const activeIdx = options.findIndex((o) => o.value === currentValue);
              setHighlightedIndex(activeIdx >= 0 ? activeIdx : 0);
            }
            return next;
          });
        }}
        className={cx(
          "field-surface flex h-8 w-full items-center justify-between gap-2 rounded-[var(--radius-control)] pl-3 pr-2.5 text-left text-[13px] font-medium text-[var(--foreground)]",
          "focus:outline-none",
          "cursor-pointer disabled:cursor-not-allowed disabled:opacity-60",
          className,
        )}
      >
        <span className="min-w-0 flex-1 truncate">
          {selectedOption?.label ?? "—"}
        </span>
        <IconChevronDown
          size={14}
          stroke={1.75}
          aria-hidden="true"
          className={cx(
            "shrink-0 text-[var(--muted-soft)] transition-transform duration-150",
            open && "rotate-180",
          )}
        />
      </button>

      {typeof document !== "undefined"
        ? createPortal(
            <AnimatePresence>
              {open && menuStyle && (
                <motion.div
                  ref={menuRef}
                  role="listbox"
                  data-slot="select-content"
                  initial={{
                    opacity: 0,
                    scale: 0.97,
                    y: menuStyle.openUp ? 4 : -4,
                  }}
                  animate={{
                    opacity: 1,
                    scale: 1,
                    y: 0,
                    transition: POPUP_ENTER,
                  }}
                  exit={{
                    opacity: 0,
                    scale: 0.97,
                    y: menuStyle.openUp ? 4 : -4,
                    transition: POPUP_EXIT,
                  }}
                  style={{
                    position: "fixed",
                    top: menuStyle.openUp ? undefined : menuStyle.top,
                    bottom: menuStyle.openUp ? window.innerHeight - menuStyle.top : undefined,
                    left: menuStyle.left,
                    minWidth: menuStyle.width,
                    maxHeight: menuStyle.maxHeight,
                    transformOrigin: menuStyle.openUp ? "bottom left" : "top left",
                  }}
                  className="shadow-menu z-[120] overflow-y-auto rounded-[8px] bg-[var(--popover)] p-1 text-[var(--popover-foreground)]"
                >
                  {items.length === 0 ? (
                    <div className="px-3 py-2 text-[13px] text-[var(--muted)]">Tidak ada opsi</div>
                  ) : (
                    items.map((item, idx) => {
                      if (item.kind === "group") {
                        return (
                          <div
                            key={`grp-${idx}-${item.label}`}
                            className="px-3 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-[var(--muted)]"
                          >
                            {item.label}
                          </div>
                        );
                      }
                      runningOptionIndex += 1;
                      const optionIdx = runningOptionIndex;
                      const selected = item.value === currentValue;
                      const highlighted = optionIdx === highlightedIndex;
                      return (
                        <button
                          key={`opt-${idx}-${item.value}`}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          disabled={item.disabled}
                          onMouseEnter={() => setHighlightedIndex(optionIdx)}
                          onClick={() => handleSelect(item)}
                          className={cx(
                            "flex w-full items-center justify-between gap-2 rounded-[4px] px-2.5 py-1.5 text-left text-[13px] font-medium transition-colors duration-100",
                            item.disabled
                              ? "cursor-not-allowed opacity-45"
                              : highlighted
                                ? "bg-[var(--accent)] text-[var(--accent-foreground)]"
                                : "hover:bg-[var(--accent)] hover:text-[var(--accent-foreground)]",
                            selected ? "text-[var(--foreground)]" : "text-[var(--popover-foreground)]",
                          )}
                        >
                          <span className="truncate">{item.label}</span>
                          {selected ? <IconCheck size={14} stroke={2} className="shrink-0" /> : null}
                        </button>
                      );
                    })
                  )}
                </motion.div>
              )}
            </AnimatePresence>,
            document.body,
          )
        : null}
    </>
  );
}
