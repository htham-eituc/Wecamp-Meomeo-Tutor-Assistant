import { useEffect, useId, useRef, type ReactNode } from "react";

import { cx } from "../../lib/cx";
import { Button } from "./button";

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

type DialogProps = {
  open?: boolean;
  title: string;
  description?: string;
  onClose?: () => void;
  children?: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg";
  variant?: "dialog" | "drawer";
  /** Render in place (for previews) instead of as a modal overlay. */
  inline?: boolean;
  alert?: boolean;
  className?: string;
};

export function Dialog({
  open,
  title,
  description,
  onClose,
  children,
  footer,
  size = "md",
  variant = "dialog",
  inline,
  alert,
  className,
}: DialogProps) {
  const shown = inline ? true : !!open;
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!shown || inline) return undefined;

    const previous = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>(FOCUSABLE);
    if (first) first.focus();
    else panel?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      // Only the foremost modal handles Escape/Tab when a profile opens over class info.
      const modals = document.querySelectorAll('[aria-modal="true"]');
      if (modals.length && modals[modals.length - 1] !== panel) return;
      if (event.key === "Escape") {
        event.stopPropagation();
        onCloseRef.current?.();
      }
      if (event.key === "Tab" && panel) {
        const focusable = panel.querySelectorAll<HTMLElement>(FOCUSABLE);
        if (!focusable.length) return;
        const firstEl = focusable[0];
        const lastEl = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === firstEl) {
          event.preventDefault();
          lastEl.focus();
        } else if (!event.shiftKey && document.activeElement === lastEl) {
          event.preventDefault();
          firstEl.focus();
        }
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previous?.focus?.();
    };
  }, [shown, inline]);

  if (!shown) return null;

  const panel = (
    <div
      ref={panelRef}
      role={alert ? "alertdialog" : "dialog"}
      aria-modal={inline ? undefined : "true"}
      aria-labelledby={titleId}
      tabIndex={-1}
      className={cx(
        "pw-dialog",
        `pw-dialog--${size}`,
        variant === "drawer" && "pw-dialog--drawer",
        className,
      )}
    >
      <header className="pw-dialog__head">
        <div className="pw-dialog__titles">
          <h2 id={titleId} className="pw-dialog__title">
            {title}
          </h2>
          {description && <p className="pw-dialog__desc">{description}</p>}
        </div>
        {onClose && (
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            icon="x"
            aria-label="Close"
            onClick={onClose}
          />
        )}
      </header>
      {children && <div className="pw-dialog__body">{children}</div>}
      {footer && <footer className="pw-dialog__foot">{footer}</footer>}
    </div>
  );

  if (inline) return <div className="pw-dialog-stage">{panel}</div>;

  return (
    <div
      className={cx("pw-scrim", variant === "drawer" && "pw-scrim--drawer")}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      {panel}
    </div>
  );
}

type ConfirmDialogProps = {
  open?: boolean;
  inline?: boolean;
  title: string;
  body?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "default";
  onConfirm: () => void;
  onCancel: () => void;
};

export function ConfirmDialog({
  open,
  inline,
  title,
  body,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  tone = "default",
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Dialog
      open={open}
      inline={inline}
      alert
      size="sm"
      title={title}
      description={body}
      onClose={onCancel}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button
            variant={tone === "danger" ? "danger-solid" : "primary"}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}
