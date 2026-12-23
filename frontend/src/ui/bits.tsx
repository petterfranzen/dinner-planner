import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from "react";
import { useEffect, useRef } from "react";
import { go } from "../lib/router";
import { plateFor, type Dish } from "../plate/Plate";

export { DishArt } from "../plate/Plate";
import { ICONS, type IconName } from "./iconPaths";

export const Icon = ({ name, size = 24 }: { name: IconName; size?: number }) => (
  <svg className="icon" width={size} height={size} viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" focusable="false">
    <path d={ICONS[name]} />
  </svg>
);

/** A link inside the app: an ordinary one, so it can be opened in a new tab. */
export function Link({ to, children, ...rest }: { to: string; children: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const follow = (event: MouseEvent<HTMLAnchorElement>) => {
    rest.onClick?.(event);
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    go(to);
  };
  return (
    <a {...rest} href={to} onClick={follow}>
      {children}
    </a>
  );
}

export function Stepper({ value, onChange, label = "Servings" }: { value: number; onChange: (value: number) => void; label?: string }) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" aria-label="Fewer servings" disabled={value <= 1} onClick={() => onChange(Math.max(1, Math.ceil(value) - 1))}>
        <Icon name="minus" size={18} />
      </button>
      <span aria-live="polite">
        <strong>{value}</strong> <span className="stepper-unit">{value === 1 ? "serving" : "servings"}</span>
      </span>
      <button type="button" aria-label="More servings" onClick={() => onChange(Math.floor(value) + 1)}>
        <Icon name="plus" size={18} />
      </button>
    </div>
  );
}

export const groundOf = (dish: Dish) => plateFor(dish).ground;

/** A sheet from the bottom on a phone, a panel in the middle on a computer. The browser keeps focus inside it. */
export function Sheet({ label, onClose, children, wide }: { label: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    document.documentElement.classList.add("sheet-open");
    return () => {
      document.documentElement.classList.remove("sheet-open");
      dialog.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? "sheet wide" : "sheet"}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => event.target === ref.current && onClose()}
    >
      <div className="sheet-body">
        <button type="button" className="sheet-close" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
        {children}
      </div>
    </dialog>
  );
}
