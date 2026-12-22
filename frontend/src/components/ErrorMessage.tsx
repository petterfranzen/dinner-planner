import { useEffect, useRef } from "react";

/** A new object for every failure, so the same message twice is announced twice. */
export interface Failure {
  message: string;
}

export const failure = (e: unknown): Failure => ({ message: e instanceof Error ? e.message : String(e) });

/**
 * The outcome of something the user just asked for, when it didn't work. Forms
 * and lists here can be many screens long, so the message is scrolled into view
 * and focused: a screen reader reads it, and Tab goes on from there.
 */
export function ErrorMessage({ error }: { error: Failure | null }) {
  const ref = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (!error) return;
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView({ block: "center" });
  }, [error]);

  if (!error) return null;
  return (
    <p className="error error-focus" role="alert" tabIndex={-1} ref={ref}>
      {error.message}
    </p>
  );
}
