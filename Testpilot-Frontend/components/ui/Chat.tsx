"use client";

import { useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  IconAlertCircle,
  IconArrowDown,
  IconCheck,
  IconFile,
  IconLoader2,
  IconPaperclip,
  IconPhoto,
  IconX,
} from "@tabler/icons-react";
import { cx } from "@/components/ui/cx";
import { EASE_OUT, POPUP_ENTER, POPUP_EXIT } from "@/lib/motion";

export interface ChatMessageProps extends HTMLAttributes<HTMLDivElement> {
  role: "user" | "assistant" | "system";
  author?: ReactNode;
  timestamp?: ReactNode;
  actions?: ReactNode;
}

export function ChatMessage({
  role,
  author,
  timestamp,
  actions,
  className,
  children,
  ...props
}: ChatMessageProps) {
  const isUser = role === "user";
  return (
    <div
      data-slot="chat-message"
      data-role={role}
      className={cx(
        "group flex flex-col gap-1.5",
        isUser ? "items-end" : "items-start",
        className,
      )}
      {...props}
    >
      {(author || timestamp) && (
        <div className="flex items-center gap-2 px-1 text-[11px] font-medium tracking-[0.02em] text-[var(--muted-foreground)]">
          {author && <span className="text-[var(--foreground)]">{author}</span>}
          {timestamp && <span className="tabular-nums">{timestamp}</span>}
        </div>
      )}
      <div className={cx("max-w-[92%] min-w-0", isUser && "max-w-[85%]")}>{children}</div>
      {actions && (
        <div className="flex items-center gap-1 px-1 opacity-80 transition-opacity group-hover:opacity-100">
          {actions}
        </div>
      )}
    </div>
  );
}

export interface ChatBubbleProps extends HTMLAttributes<HTMLDivElement> {
  variant?: "user" | "assistant" | "muted";
}

export function ChatBubble({
  variant = "assistant",
  className,
  children,
}: ChatBubbleProps) {
  return (
    <motion.div
      data-slot="chat-bubble"
      initial={{ opacity: 0, y: 6, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.18, ease: EASE_OUT }}
      className={cx(
        "rounded-[10px] px-3.5 py-2.5 text-[13px] leading-5 text-pretty",
        variant === "user" &&
          "bg-[var(--primary)] text-[var(--primary-foreground)] shadow-primary",
        variant === "assistant" &&
          "shadow-card bg-[var(--card)] text-[var(--card-foreground)]",
        variant === "muted" &&
          "bg-[var(--muted-surface)] text-[var(--muted-foreground)]",
        className,
      )}
    >
      {children}
    </motion.div>
  );
}

export interface ChatTraceStepProps {
  label: string;
  status: "done" | "running" | "error" | "pending";
  detail?: string;
}

export function ChatTraceStep({ label, status, detail }: ChatTraceStepProps) {
  return (
    <motion.div
      data-slot="chat-trace-step"
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16, ease: EASE_OUT }}
      className="flex items-start gap-2 rounded-[6px] px-2 py-1 text-[12px] leading-4"
    >
      <span className="mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center">
        {status === "done" && <IconCheck size={12} stroke={2.2} className="text-[var(--status-pass-text)]" />}
        {status === "running" && <IconLoader2 size={12} stroke={2} className="animate-spin text-[var(--muted-foreground)]" />}
        {status === "error" && <IconAlertCircle size={12} stroke={2} className="text-[var(--destructive)]" />}
        {status === "pending" && <span className="h-1.5 w-1.5 rounded-full bg-[var(--border-strong)]" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cx("font-medium", status === "pending" ? "text-[var(--muted-foreground)]" : "text-[var(--foreground)]")}>
          {label}
        </span>
        {detail && <span className="ml-1.5 text-[11px] text-[var(--muted-foreground)]">{detail}</span>}
      </span>
    </motion.div>
  );
}

export interface ChatTraceProps extends HTMLAttributes<HTMLDivElement> {
  title?: string;
  steps: ChatTraceStepProps[];
}

export function ChatTrace({ title, steps, className, ...props }: ChatTraceProps) {
  return (
    <div
      data-slot="chat-trace"
      className={cx("shadow-card rounded-[8px] bg-[var(--card)] p-2.5 space-y-1", className)}
      {...props}
    >
      {title && (
        <div className="px-2 pb-1 text-[11px] font-medium tracking-[0.02em] text-[var(--muted-foreground)]">
          {title}
        </div>
      )}
      {steps.map((step, i) => (
        <ChatTraceStep key={`${step.label}-${i}`} {...step} />
      ))}
    </div>
  );
}

export interface MessageScrollerProps {
  children: ReactNode;
  /** Change this value (e.g. message count or last message id) to trigger auto-scroll when near bottom. */
  scrollKey?: string | number;
  className?: string;
}

export function MessageScroller({ children, scrollKey, className }: MessageScrollerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [showJump, setShowJump] = useState(false);
  const stickToBottomRef = useRef(true);

  function scrollToBottom(behavior: ScrollBehavior = "smooth") {
    const el = containerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    stickToBottomRef.current = true;
    setShowJump(false);
  }

  useEffect(() => {
    if (stickToBottomRef.current) {
      const el = containerRef.current;
      if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
  }, [scrollKey]);

  return (
    <div data-slot="message-scroller" className={cx("relative flex min-h-0 flex-1 flex-col", className)}>
      <div
        ref={containerRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
          const nearBottom = dist < 72;
          stickToBottomRef.current = nearBottom;
          setShowJump(!nearBottom);
        }}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 space-y-4"
      >
        {children}
      </div>

      <AnimatePresence>
        {showJump && (
          <motion.button
            type="button"
            aria-label="Scroll to latest message"
            onClick={() => scrollToBottom("smooth")}
            initial={{ opacity: 0, y: 6, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: POPUP_ENTER }}
            exit={{ opacity: 0, y: 6, scale: 0.94, transition: POPUP_EXIT }}
            className="shadow-menu absolute bottom-3 left-1/2 z-20 inline-flex h-8 -translate-x-1/2 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--popover)] px-3 text-[12px] font-medium text-[var(--popover-foreground)] transition-colors hover:bg-[var(--accent)] active:scale-[0.96]"
          >
            <IconArrowDown size={13} stroke={2} />
            Latest messages
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}

export interface ChatAttachmentProps {
  name: string;
  sizeLabel?: string;
  kind?: "file" | "image";
  previewUrl?: string;
  status?: "ready" | "uploading" | "error";
  errorMessage?: string;
  onRemove?: () => void;
  className?: string;
}

export function ChatAttachment({
  name,
  sizeLabel,
  kind = "file",
  previewUrl,
  status = "ready",
  errorMessage,
  onRemove,
  className,
}: ChatAttachmentProps) {
  return (
    <div
      data-slot="chat-attachment"
      className={cx(
        "shadow-button inline-flex max-w-[260px] items-center gap-2 rounded-[8px] bg-[var(--card)] px-2.5 py-1.5 text-[12px]",
        status === "error" && "bg-[var(--error-soft)] text-[var(--error-foreground)]",
        className,
      )}
    >
      {kind === "image" && previewUrl ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img src={previewUrl} alt={name} className="h-7 w-7 shrink-0 rounded-[4px] object-cover" />
      ) : (
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] bg-[var(--muted-surface)] text-[var(--muted-foreground)]">
          {status === "uploading" ? (
            <IconLoader2 size={14} stroke={1.9} className="animate-spin" />
          ) : kind === "image" ? (
            <IconPhoto size={14} stroke={1.8} />
          ) : (
            <IconFile size={14} stroke={1.8} />
          )}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium text-[var(--foreground)]">{name}</div>
        <div className="truncate text-[11px] text-[var(--muted-foreground)]">
          {status === "uploading"
            ? "Uploading…"
            : status === "error"
              ? (errorMessage ?? "Upload failed")
              : (sizeLabel ?? "Attached")}
        </div>
      </div>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${name}`}
          className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[4px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
        >
          <IconX size={12} stroke={2} />
        </button>
      )}
    </div>
  );
}

export interface QuestionnaireOption {
  id: string;
  label: string;
  description?: string;
}

export interface ChatQuestionnaireProps {
  question: string;
  options: QuestionnaireOption[];
  multiple?: boolean;
  onSubmit: (selectedIds: string[]) => void;
  submitLabel?: string;
  disabled?: boolean;
  className?: string;
}

export function ChatQuestionnaire({
  question,
  options,
  multiple = false,
  onSubmit,
  submitLabel = "Continue",
  disabled = false,
  className,
}: ChatQuestionnaireProps) {
  const [selected, setSelected] = useState<string[]>([]);

  function toggle(id: string) {
    if (disabled) return;
    if (multiple) {
      setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    } else {
      setSelected([id]);
    }
  }

  return (
    <div
      data-slot="chat-questionnaire"
      className={cx("shadow-card space-y-3 rounded-[8px] bg-[var(--card)] p-4", className)}
    >
      <div className="flex items-start gap-2 text-[13px] font-medium leading-5 text-[var(--foreground)]">
        <IconPaperclip size={14} stroke={1.8} className="mt-0.5 hidden" aria-hidden="true" />
        <span>{question}</span>
      </div>
      <div className="grid gap-1.5">
        {options.map((opt) => {
          const active = selected.includes(opt.id);
          return (
            <button
              key={opt.id}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              onClick={() => toggle(opt.id)}
              className={cx(
                "flex w-full cursor-pointer items-start justify-between gap-2 rounded-[6px] px-3 py-2 text-left text-[13px] font-medium transition-[background-color,box-shadow,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50",
                active
                  ? "bg-[var(--primary)] text-[var(--primary-foreground)] shadow-primary"
                  : "shadow-button bg-[var(--secondary)] text-[var(--foreground)] hover:bg-[var(--accent)]",
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="block">{opt.label}</span>
                {opt.description && (
                  <span
                    className={cx(
                      "mt-0.5 block text-[11px] leading-4",
                      active ? "opacity-80" : "text-[var(--muted-foreground)]",
                    )}
                  >
                    {opt.description}
                  </span>
                )}
              </span>
              {active && <IconCheck size={14} stroke={2.2} className="mt-0.5 shrink-0" />}
            </button>
          );
        })}
      </div>
      <div className="flex justify-end">
        <button
          type="button"
          disabled={disabled || selected.length === 0}
          onClick={() => onSubmit(selected)}
          className="shadow-primary inline-flex h-8 cursor-pointer items-center rounded-[6px] bg-[var(--primary)] px-3.5 text-[13px] font-medium text-[var(--primary-foreground)] transition-[opacity,transform] duration-150 hover:opacity-92 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45"
        >
          {submitLabel}
        </button>
      </div>
    </div>
  );
}
