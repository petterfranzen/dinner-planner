import { useEffect } from "react";

/** Runs when the person comes back to the page: someone in the household may have changed things meanwhile. */
export function useReturn(run: () => void): void {
  useEffect(() => {
    const look = () => document.visibilityState === "visible" && run();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [run]);
}
