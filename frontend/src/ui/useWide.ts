import { useSyncExternalStore } from "react";

const query = window.matchMedia("(min-width: 56.25em)");

/** Room for the week side by side. In em, as in the styles: with larger text a screen has room for less. */
export const useWide = () =>
  useSyncExternalStore(
    (listener) => {
      query.addEventListener("change", listener);
      return () => query.removeEventListener("change", listener);
    },
    () => query.matches,
  );
