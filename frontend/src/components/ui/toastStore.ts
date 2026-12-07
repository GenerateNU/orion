import { create } from "zustand";

export type ToastType = "success" | "error" | "info";

// open: false while the toast slides out; it is removed once that ends.
export type ToastItem = { id: number; type: ToastType; message: string; open: boolean };

// The open toasts, rendered by <Toaster /> (Toast.tsx).
export const useToastStore = create<{ toasts: ToastItem[] }>(() => ({ toasts: [] }));

let nextId = 0;

// Shows a short message in the corner, e.g. showToast("success", "Link copied").
// Callable from anywhere: event handlers, mutation callbacks…
export function showToast(type: ToastType, message: string) {
  useToastStore.setState((state) => ({
    toasts: [...state.toasts, { id: nextId++, type, message, open: true }],
  }));
}

// Starts the toast's slide-out; removeToast drops it when the animation ends.
export function closeToast(id: number) {
  useToastStore.setState((state) => ({
    toasts: state.toasts.map((t) => (t.id === id ? { ...t, open: false } : t)),
  }));
}

// Slides out every open toast, e.g. on a click anywhere on the page.
export function closeAllToasts() {
  useToastStore.setState((state) => ({
    toasts: state.toasts.map((t) => (t.open ? { ...t, open: false } : t)),
  }));
}

export function removeToast(id: number) {
  useToastStore.setState((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
}
