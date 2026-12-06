import { useCallback, useRef } from "react";
import type { ReactElement, ReactNode, RefObject } from "react";
import { Dialog } from "radix-ui";
import { X } from "lucide-react";
import { cx } from "@utils/classNames";
import IconButton from "./IconButton";
import styles from "./Modal.module.css";

type ModalProps = {
  title: string;
  children: ReactNode;
  // Actions at the bottom right, e.g. a ghost Cancel and a primary Confirm.
  footer?: ReactNode;
  // Controlled: pass open + onOpenChange. Uncontrolled: pass trigger.
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  // The button that opens the modal.
  trigger?: ReactElement;
  // "expanded": nearly the whole viewport, for a chart or map blown up.
  size?: "default" | "expanded";
  // Controls in the header, left of the close button, e.g. a GPS switch.
  actions?: ReactNode;
  // The card this modal blows up: it grows out of it on open and shrinks back on close.
  animateFrom?: RefObject<HTMLElement | null>;
};

// Material's emphasized curves: decelerate in, accelerate out, closing a bit quicker.
const GROW = { duration: 400, easing: "cubic-bezier(0.2, 0, 0, 1)" };
const SHRINK = { duration: 260, easing: "cubic-bezier(0.3, 0, 0.8, 0.15)" };

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// The transform that lays the modal exactly over the origin card (FLIP). Only transform
// and opacity animate, so the GPU runs it even while the chart inside is being built.
function transformOnto(origin: HTMLElement, modal: HTMLElement) {
  const from = origin.getBoundingClientRect();
  const to = modal.getBoundingClientRect();
  return `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`;
}

// Figma "Modal". Wrap a footer button in <ModalClose> to close on click.
export default function Modal({
  title,
  children,
  footer,
  open,
  onOpenChange,
  trigger,
  size = "default",
  actions,
  animateFrom,
}: ModalProps) {
  const contentRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const closingRef = useRef(false);

  // On mount: start over the card and grow into place. The frame grows from the card's;
  // the content fades in once it's most of the way, so it's never seen stretched.
  const grow = useCallback(
    (node: HTMLDivElement | null) => {
      contentRef.current = node;
      const origin = animateFrom?.current;
      if (!node || !origin || reducedMotion()) return;
      closingRef.current = false;
      node.animate({ transform: [transformOnto(origin, node), "none"] }, GROW);
      for (const part of node.children) {
        part.animate({ opacity: [0, 0, 1], offset: [0, 0.3, 1] }, GROW.duration);
      }
    },
    [animateFrom],
  );

  // Closing (Esc, backdrop, ×): shrink back onto the card, then really close.
  const handleOpenChange = (next: boolean) => {
    const node = contentRef.current;
    const origin = animateFrom?.current;
    if (next || !node || !origin || reducedMotion()) return onOpenChange?.(next);
    if (closingRef.current) return;
    closingRef.current = true;
    node.getAnimations().forEach((animation) => animation.cancel());
    const forwards = { ...SHRINK, fill: "forwards" } as const;
    const shrink = node.animate({ transform: ["none", transformOnto(origin, node)] }, forwards);
    for (const part of node.children) {
      part.animate({ opacity: [1, 0, 0], offset: [0, 0.4, 1] }, forwards);
    }
    overlayRef.current?.animate({ opacity: [1, 0] }, forwards);
    const close = () => onOpenChange?.(false);
    void shrink.finished.then(close, close);
  };

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      {trigger && <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>}
      <Dialog.Portal>
        <Dialog.Overlay
          ref={overlayRef}
          className={cx(styles.overlay, animateFrom && styles.morph)}
        />
        <Dialog.Content
          ref={grow}
          className={cx(
            styles.modal,
            size === "expanded" && styles.expanded,
            animateFrom && styles.morph,
          )}
          aria-describedby={undefined}
          // Focus the dialog, not the close button, so its tooltip doesn't pop up on open.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
        >
          <header className={styles.header}>
            <Dialog.Title className={styles.title}>{title}</Dialog.Title>
            {actions && <div className={styles.actions}>{actions}</div>}
            <Dialog.Close asChild>
              <IconButton label="Close">
                <X />
              </IconButton>
            </Dialog.Close>
          </header>
          <div className={styles.body}>{children}</div>
          {footer && <footer className={styles.footer}>{footer}</footer>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// Closes the surrounding Modal when its child (a Button) is clicked.
export function ModalClose({ children }: { children: ReactElement }) {
  return <Dialog.Close asChild>{children}</Dialog.Close>;
}
