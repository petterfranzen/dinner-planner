import { chooseLang, useLang, useTexts, type Lang } from ".";

// Each language is named in itself, so it is found by those who can't read the other.
const NAMES: [Lang, string][] = [
  ["sv", "Svenska"],
  ["en", "English"],
];

export function LanguageSwitch({ onChoose }: { onChoose?: (lang: Lang) => void }) {
  const [lang, t] = [useLang(), useTexts()];
  return (
    <div className="segments" role="group" aria-label={t.language.label}>
      {NAMES.map(([id, name]) => (
        <button
          key={id}
          type="button"
          lang={id}
          aria-pressed={lang === id}
          onClick={() => {
            chooseLang(id);
            onChoose?.(id);
          }}
        >
          {name}
        </button>
      ))}
    </div>
  );
}
