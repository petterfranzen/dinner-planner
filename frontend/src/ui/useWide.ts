import { useSyncExternalStore } from "react";

const query = window.matchMedia("(min-width: 900px)");

/** Room for the week side by side. */
export const useWide = () =>
  useSyncExternalStore(
    (listener) => {
      query.addEventListener("change", listener);
      return () => query.removeEventListener("change", listener);
    },
    () => query.matches,
  );
