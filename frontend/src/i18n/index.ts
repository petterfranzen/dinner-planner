import { en, type Texts } from "./en";
import { currentLang, useLang, type Lang } from "./lang";
import { sv } from "./sv";

export * from "./lang";
export type { Texts } from "./en";

const TEXTS: Record<Lang, Texts> = { sv, en };

/** The texts for a component, which is drawn again when the language changes. */
export const useTexts = (): Texts => TEXTS[useLang()];

/** The texts outside components, in the language of the moment. Don't keep what it returns. */
export const texts = (): Texts => TEXTS[currentLang()];

/** Something to say later, in the language of that moment. For messages that are kept. */
export type Say = (t: Texts) => string;
