import { useEffect, useSyncExternalStore } from "react";

interface Toast {
  text: string;
  action?: Action;
  /** Something that goes well with what was just done. */
  offer?: Action;
}
interface Action {
  label: string;
  run: () => void;
}

let current: Toast | null = null;
const listeners = new Set<() => void>();

export function toast(text: string, action?: Action, offer?: Action): void {
  current = { text, action, offer };
  listeners.forEach((listener) => listener());
}
const clear = () => {
  current = null;
  listeners.forEach((listener) => listener());
};

/** Open sheets. The page behind one can't be read or pressed, so the sheet shows the message instead. */
let sheets = 0;
export function sheetOpened(): () => void {
  sheets++;
  listeners.forEach((listener) => listener());
  return () => {
    sheets--;
    listeners.forEach((listener) => listener());
  };
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function Toaster({ inSheet = false }: { inSheet?: boolean }) {
  const covered = useSyncExternalStore(subscribe, () => sheets > 0);
  const shown = useSyncExternalStore(subscribe, () => current);
  useEffect(() => {
    if (!shown || inSheet) return;
    const timer = setTimeout(clear, shown.offer ? 15_000 : shown.action || shown.text.length > 80 ? 9000 : 5000);
    return () => clearTimeout(timer);
  }, [shown, inSheet]);
  return (
    <div className="toaster" role="status">
      {shown && covered === inSheet && (
        <div className="toast">
          <span>{shown.text}</span>
          {[shown.offer, shown.action].map(
            (action) =>
              action && (
                <button
                  key={action.label}
                  onClick={() => {
                    clear();
                    action.run();
                  }}
                >
                  {action.label}
                </button>
              ),
          )}
        </div>
      )}
    </div>
  );
}
