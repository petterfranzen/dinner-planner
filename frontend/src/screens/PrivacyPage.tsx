import { useEffect } from "react";
import { useLang } from "../i18n";
import { LanguageSwitch } from "../i18n/LanguageSwitch";
import { PRIVACY_SECTIONS } from "../i18n/privacy";
import { privacyEn } from "../i18n/privacy.en";
import { privacySv } from "../i18n/privacy.sv";
import { Bench, Loose } from "../plate/Loose";
import { Wordmark } from "../ui/Wordmark";

const AROUND = ["citron", "tomat", "basilika", "rödlök", "champinjon", "morot", "chili", "vitlök", "paneer", "broccoli"];

/**
 * The privacy page at /privacy. Rendered without a sign-in, straight from the
 * client, so it is readable before anyone logs in (Google asks for one on the
 * OAuth consent screen). What it says, in i18n/privacy.en.tsx and
 * i18n/privacy.sv.tsx, mirrors what the code actually does; change both if the
 * code changes.
 */
export function PrivacyPage() {
  const text = { en: privacyEn, sv: privacySv }[useLang()];
  useEffect(() => {
    document.title = `${text.title} · Dinner planner`;
  }, [text]);
  return (
    <div className="privacy">
      <Loose foods={AROUND} places={12} />
      <header>
        <a href="/" aria-label={text.start}>
          <Wordmark />
        </a>
        <LanguageSwitch />
      </header>

      <main>
        <h1>{text.title}</h1>
        <p className="lead">{text.lead}</p>
        {PRIVACY_SECTIONS.map((id) => (
          <section key={id} aria-labelledby={id}>
            <h2 id={id}>{text.sections[id].title}</h2>
            {text.sections[id].body}
          </section>
        ))}
        <Bench from={2} />
      </main>
    </div>
  );
}
