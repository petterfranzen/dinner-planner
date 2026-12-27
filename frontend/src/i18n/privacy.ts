import type { ReactNode } from "react";

export const PRIVACY_SECTIONS = ["stored", "household", "cookies", "device", "hosting", "backups", "delete", "contact"] as const;

/** The privacy page in one language. Change both when the code changes. */
export interface Privacy {
  start: string;
  title: string;
  lead: string;
  sections: Record<(typeof PRIVACY_SECTIONS)[number], { title: string; body: ReactNode }>;
}
