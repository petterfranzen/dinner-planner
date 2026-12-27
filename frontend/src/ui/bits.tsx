import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from "react";
import { useLayoutEffect, useRef } from "react";
import { useTexts } from "../i18n";
import { LanguageSwitch } from "../i18n/LanguageSwitch";
import { go } from "../lib/router";
import { MOST_SERVINGS } from "../lib/text";
import { Loose } from "../plate/Loose";
import { plateFor, type Dish } from "../plate/Plate";
import { ICONS, type IconName } from "./iconPaths";
import { sheetOpened, Toaster } from "./toast";

export { DishArt } from "../plate/Plate";

/** Sized in rem, so that an icon grows with the text it stands by. */
export const Icon = ({ name, size = 24 }: { name: IconName; size?: number }) => (
  <svg className="icon" width={`${size / 16}rem`} height={`${size / 16}rem`} viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" focusable="false">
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

export function Stepper({ value, onChange, label }: { value: number; onChange: (value: number) => void; label?: string }) {
  const { common } = useTexts();
  return (
    <div className="stepper" role="group" aria-label={label ?? common.servings}>
      <button type="button" aria-label={common.fewer} disabled={value <= 1} onClick={() => onChange(Math.min(MOST_SERVINGS, Math.max(1, Math.ceil(value) - 1)))}>
        <Icon name="minus" size={18} />
      </button>
      <span aria-live="polite">
        <strong>{value}</strong> <span className="stepper-unit">{common.servingWord(value)}</span>
      </span>
      <button type="button" aria-label={common.more} disabled={value >= MOST_SERVINGS} onClick={() => onChange(Math.floor(value) + 1)}>
        <Icon name="plus" size={18} />
      </button>
    </div>
  );
}

/** While something is fetched. Said, and shown after a moment, so that a fast answer doesn't flicker. */
export function Loading({ what }: { what?: string }) {
  const { common } = useTexts();
  return (
    <main className="page loading" aria-busy="true">
      <p role="status">{what ?? common.loading}…</p>
    </main>
  );
}

const GONE = ["ägg", "rödlök", "chili", "citron", "champinjon", "basilika"];

/** A page that couldn't be fetched, with the way to try again. `choose`: before sign-in, where there are no settings to change the language in. */
export function Unreachable({ title, retry, choose }: { title: string; retry: () => void; choose?: boolean }) {
  const { common } = useTexts();
  return (
    <main className="page open">
      <Loose foods={GONE} places={6} />
      <h1>{title}</h1>
      <p className="lead" role="alert">
        {common.noAnswer}
      </p>
      <button className="btn" onClick={retry}>
        {common.tryAgain}
      </button>
      {choose && <LanguageSwitch />}
    </main>
  );
}

export const groundOf = (dish: Dish) => plateFor(dish).ground;

/** A sheet from the bottom on a phone, a panel in the middle on a computer. The browser keeps focus inside it. */
export function Sheet({ label, onClose, children, wide }: { label: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const { common } = useTexts();
  const ref = useRef<HTMLDialogElement>(null);
  // Closed before it leaves the page: that is when the browser gives focus back to what opened it.
  useLayoutEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    document.documentElement.classList.add("sheet-open");
    const closed = sheetOpened();
    return () => {
      closed();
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
        <button type="button" className="sheet-close" aria-label={common.close} onClick={onClose}>
          <Icon name="close" />
        </button>
        {children}
      </div>
      <Toaster inSheet />
    </dialog>
  );
}
