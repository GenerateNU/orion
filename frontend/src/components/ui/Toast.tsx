import { useEffect } from "react";
import { Toast as RadixToast } from "radix-ui";
import { CircleCheck, CircleX, Info, X } from "lucide-react";
import { cx } from "@utils/classNames";
import IconButton from "./IconButton";
import { closeToast, closeAllToasts, removeToast, useToastStore } from "./toastStore";
import styles from "./Toast.module.css";

const ICON = { success: CircleCheck, error: CircleX, info: Info };

// How long a toast stays before it slides away to the right.
const DURATION_MS = 5000;

// Figma "Toast": Type (Success | Error | Info). Render once at the app root.
export default function Toaster() {
  const toasts = useToastStore((state) => state.toasts);
  const hasOpenToast = toasts.some((t) => t.open);

  // A click anywhere on the page, the toast included, slides the open toasts out.
  useEffect(() => {
    if (!hasOpenToast) return;
    document.addEventListener("pointerdown", closeAllToasts, true);
    return () => document.removeEventListener("pointerdown", closeAllToasts, true);
  }, [hasOpenToast]);

  return (
    // No swipe to dismiss: Radix can't turn swiping off, so no swipe is ever far enough.
    <RadixToast.Provider duration={DURATION_MS} swipeThreshold={Infinity}>
      {toasts.map(({ id, type, message, open }) => {
        const Icon = ICON[type];
        return (
          <RadixToast.Root
            key={id}
            className={styles.toast}
            type={type === "error" ? "foreground" : "background"}
            open={open}
            onOpenChange={(next) => !next && closeToast(id)}
            // Removed once the slide-out (Toast.module.css) has played.
            onAnimationEnd={(event) => {
              if (event.target === event.currentTarget && !open) removeToast(id);
            }}
          >
            <Icon className={cx(styles.icon, styles[type])} aria-hidden="true" />
            <RadixToast.Description className={styles.message}>{message}</RadixToast.Description>
            <RadixToast.Close asChild>
              <IconButton label="Dismiss">
                <X />
              </IconButton>
            </RadixToast.Close>
          </RadixToast.Root>
        );
      })}
      <RadixToast.Viewport className={styles.viewport} />
    </RadixToast.Provider>
  );
}
