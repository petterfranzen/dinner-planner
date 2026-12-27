import type { Texts } from "./en";

/** Every text the app writes, in Swedish. See `en.ts`. */
const antal = (n: number, ett: string, flera: string) => `${n} ${n === 1 ? ett : flera}`;

export const sv: Texts = {
  language: { label: "Språk" },
  account: {
    settings: "Inställningar",
    together: (names) => `Du planerar tillsammans med ${names}.`,
    alone: "Recepten, veckorna och skafferiet hör bara till ditt konto.",
    householdFailed: "Hushållet kan inte visas just nu.",
    noSignIn: "Här finns ingen inloggning: alla som når sidan delar samma recept och vecka.",
    appearance: "Utseende",
    themes: { auto: "Som enheten", light: "Ljust", dark: "Mörkt" },
    privacy: "Så hanteras dina uppgifter",
    signOut: "Logga ut",
    signOutFailed: "Det gick inte att logga ut. Försök igen.",
    unsaved: "Receptet du inte har sparat försvinner",
    delete: "Ta bort mitt konto",
    deleteSure: "Ta bort ditt konto?",
    deleteShared: (names) =>
      `Du lämnar hushållet. Recepten, veckorna och skafferiet som ni delar blir kvar hos ${names}. Det du hade själv innan du gick med tas bort. Det går inte att ångra.`,
    deleteAlone: "Dina recept, veckor och det du har markerat i skafferiet tas bort. Det går inte att ångra.",
    deleteAll: "Ta bort allt",
    deleteFailed: "Det gick inte att ta bort kontot. Försök igen.",
    keep: "Behåll det",
  },
  common: {
    loading: "Hämtar",
    close: "Stäng",
    tryAgain: "Försök igen",
    noAnswer: "Servern svarar inte. Kontrollera uppkopplingen.",
    notSaved: "Det sparades inte. Kontrollera uppkopplingen och försök igen.",
    undo: "Ångra",
    cancel: "Avbryt",
    tooLarge: "Det är för stort för att skickas.",
    requestFailed: (status) => `Det gick inte (${status})`,
    servings: "Portioner",
    servingWord: (n) => (n === 1 ? "portion" : "portioner"),
    fewer: "Färre portioner",
    more: "Fler portioner",
    names: (names) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} och ${names.at(-1)}`),
  },
  timers: {
    label: "Timrar",
    over: "Tiden är ute",
    stop: (title, step) => `Stoppa timern för ${title}, steg ${step}`,
    second: "sek",
    minute: "min",
    hour: "tim",
  },
  app: {
    tabs: { week: "Vecka", recipes: "Recept", shopping: "Inköp" },
    pages: { recipes: "Recept", shopping: "Inköp", add: "Lägg till recept", check: "Nytt recept", file: "Recept från en fil", ours: "Startrecept" },
    closed: "Köket är stängt",
    skip: "Hoppa till innehållet",
    home: "Dinner planner, den här veckan",
    main: "Huvudmeny",
    add: (more) => <>Lägg till{more(" recept")}</>,
    notLoaded: "Recepten kunde inte hämtas.",
    offline: "Ingen uppkoppling. Det här är kopian på enheten. Ändringar får vänta.",
  },
  signIn: {
    title: (hand) => <>Vad blir det till middag {hand("i veckan?")}</>,
    invited: "Du är inbjuden att planera middagar med någon. Logga in för att se vem det är. Inget delas förrän du säger ja.",
    lead: "Bestäm en gång, i soffan. Laga sedan efter dina egna recept och handla efter en enda lista.",
    failed: "Inloggningen fungerade inte. Försök igen.",
    with: (provider) => `Fortsätt med ${provider}`,
    free: "Gratis och utan reklam. Vi sparar ditt namn och det du skriver här, men aldrig din e-postadress.",
  },
  welcome: {
    hungry: "Hungrig?",
    title: (name) => (name ? `Välkommen, ${name}` : "Välkommen"),
    lead: "En vecka med middagar börjar med några du gillar. Tryck på dem du skulle äta, eller ta med dina egna.",
    own: "Klistra in ett eget recept",
    skip: "Hoppa till veckan",
    plan: (n) => `Planera veckan med ${n} recept`,
  },
  join: {
    failed: "Inbjudan kan inte öppnas",
    none: "Ingen inbjudan här",
    openAgain: "Öppna länken du fick en gång till.",
    toWeek: "Till min vecka",
    already: "Du är redan med",
    alreadyLead: "Inbjudan gäller hushållet du redan är med i. Skicka länken till någon annan, eller ta tillbaka den i inställningarna.",
    one: "Ett hushåll i taget",
    oneLead: (who, provider, sharing) => (
      <>
        {who} ({provider}) bjuder in dig, men du delar redan hushåll med {sharing}. Lämna det först, i inställningarna, och öppna sedan länken igen.
      </>
    ),
    together: (names) => `Nu planerar du tillsammans med ${names}.`,
    noRoom: (n) => `Där finns inte plats för ${n === 1 ? "ett av dina recept" : `${n} av dina recept`}. Du kan gå med utan dem. De finns kvar hos dig.`,
    offline: "Det finns ingen uppkoppling just nu. Försök igen.",
    title: (who) => <>Planera middagar med {who}</>,
    lead: (who, provider) => (
      <>
        {who} loggar in med {provider}. Säg bara ja om du vet vem det är.
      </>
    ),
    inHousehold: "I hushållet",
    share: "Ni delar",
    shareWhat: (recipes) => `Alla recept (${recipes} där nu), veckan, inköpslistan och det som finns hemma. Alla kan ändra och ta bort.`,
    see: "De andra ser",
    seeWhat: "Ditt namn och var du loggar in",
    now: "Det du har nu",
    nowWhat: "Läggs undan och kommer tillbaka om du lämnar hushållet. Då får du också en kopia av de delade recepten.",
    bring: (n) => (n === 1 ? "Ta med en kopia av mitt recept" : `Ta med kopior av mina ${n} recept`),
    joining: "Går med…",
    yes: "Gå med i hushållet",
    no: "Nej tack",
  },
  household: {
    title: "Hushåll",
    you: "(du)",
    sendLink: "Skicka den här länken till en person",
    linkRules: "Den fungerar en gång, i 7 dagar. Den som öppnar den och säger ja ser och ändrar allt ni gör här, och kan bara själv välja att lämna hushållet.",
    shareText: "Planera middagar med mig",
    share: "Dela",
    copy: "Kopiera",
    copied: "Kopierat. Klistra in var du vill.",
    copyFailed: "Det går inte att kopiera här.",
    sharing: "Ni delar recept, veckan, det som finns hemma och inköpslistan. Det en av er bockar av eller lägger till på listan ser alla.",
    planWith: "Planera med någon: då delar ni recept, veckan, det som finns hemma och inköpslistan.",
    invite: "Bjud in någon",
    open: "Öppna inbjudningar",
    thisLink: "Den här länken",
    linkFrom: (who) => <>Länk från {who}</>,
    until: (date) => `gäller till ${date}`,
    takeBack: "Ta tillbaka",
    takeBackThis: "Ta tillbaka den här länken",
    takeBackFrom: (who, date) => `Ta tillbaka länken från ${who}, ${date}`,
    takenBack: "Länken fungerar inte längre.",
    alone: "Nu planerar du själv igen.",
    cameAlong: (n) => ` ${n} recept följde med.`,
    lost: " Ändringar som väntade till den gamla inköpslistan sparades inte.",
    tooMany: (n) => (
      <>
        <strong>Allt får inte plats.</strong> Det finns inte plats för {n} av de delade recepten i ditt eget hushåll. Du kan lämna hushållet utan {n === 1 ? "det" : "dem"}, eller
        stanna och först spara det du vill ha.
      </>
    ),
    leaveSure: (names) => (
      <>
        <strong>Lämna hushållet?</strong> Du får kopior av de delade recepten. Veckan, inköpslistan och det som finns hemma blir kvar hos {names}. Kom du hit genom en
        inbjudan får du tillbaka det du hade innan. För att komma tillbaka behöver du en ny inbjudan.
      </>
    ),
    leaveWithout: "Lämna utan dem",
    leaveNow: "Lämna",
    stay: "Stanna",
    leave: "Lämna hushållet",
  },
  count: {
    ingredients: (n) => antal(n, "ingrediens", "ingredienser"),
    servings: (n) => antal(n, "portion", "portioner"),
    recipes: (n) => `${n} recept`,
  },
};
