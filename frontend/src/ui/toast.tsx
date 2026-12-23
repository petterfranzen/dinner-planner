import { useEffect, useSyncExternalStore } from "react";

interface Toast {
  text: string;
  action?: { label: string; run: () => void };
}

let current: Toast | null = null;
const listeners = new Set<() => void>();

export function toast(text: string, action?: Toast["action"]): void {
  current = { text, action };
  listeners.forEach((listener) => listener());
}
const clear = () => {
  current = null;
  listeners.forEach((listener) => listener());
};

export function Toaster() {
  const shown = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(clear, shown.action ? 9000 : 5000);
    return () => clearTimeout(timer);
  }, [shown]);
  return (
    <div className="toaster" role="status">
      {shown && (
        <div className="toast">
          <span>{shown.text}</span>
          {shown.action && (
            <button
              onClick={() => {
                const { run } = shown.action!;
                clear();
                run();
              }}
            >
              {shown.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
