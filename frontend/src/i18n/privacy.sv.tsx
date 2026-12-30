import type { Privacy } from "./privacy";

export const privacySv: Privacy = {
  start: "Dinner planner, startsidan",
  title: "Integritet",
  lead: "Dinner Planner är en liten app för att planera veckans middagar. Den här sidan förklarar med vanliga ord vad appen sparar, vilka kakor den använder och hur du tar bort allt. Här står bara vad appen faktiskt gör.",
  sections: {
    stored: {
      title: "Det som sparas",
      body: (
        <>
          <p>När du loggar in med Google eller GitHub får appen bara det den behöver för att känna igen dig:</p>
          <ul>
            <li>vilken tjänst du loggade in med (Google eller GitHub);</li>
            <li>ditt konto-id hos tjänsten;</li>
            <li>namnet som tjänsten visar för dig.</li>
          </ul>
          <p>Appen frågar aldrig efter din e-postadress och sparar den aldrig.</p>
          <p>Det du gör i appen sparas för ditt hushåll. Det är bara du, tills du delar det med någon:</p>
          <ul>
            <li>recepten du skriver själv eller hämtar från en länk, en kopierad sida eller en fil;</li>
            <li>
              bilderna på dina recept, både de du lägger till själv och de som följer med ett recept från en länk. Servern sparar två mindre kopior och en liten målad version, som den gör själv, och inte filen den fick. Det som en kamera skriver i
              filen, till exempel plats, tid och modell, tas bort;
            </li>
            <li>dina veckomenyer;</li>
            <li>varorna du markerar att du har hemma;</li>
            <li>
              det du bockar av på inköpslistan, med mängd och tid, och det du själv skriver på den. Det tas bort ungefär 8 veckor efter veckan som listan gällde.
            </li>
          </ul>
          <p>Om du delar hushåll sparar appen också vilka som är med och sedan när.</p>
          <p>
            Medan du är inloggad har servern också en post om inloggningen: en slumpad kod, som bara sparas som en envägshash. En kopia av databasen räcker alltså inte för att logga in
            som du.
          </p>
        </>
      ),
    },
    household: {
      title: "Att dela hushåll",
      body: (
        <>
          <p>Ingen ser det du gör om du inte bjuder in någon eller går med hos någon. Så här fungerar det:</p>
          <ul>
            <li>
              Alla i hushållet ser, ändrar och tar bort samma recept med bilder, veckomenyer, varor hemma och inköpslistor. Ingen annan kan öppna bilderna. De andra ser också ditt namn, om
              du loggar in med Google eller GitHub och när du gick med.
            </li>
            <li>
              En inbjudan är en länk som fungerar en gång, i 7 dagar, och som går att ta tillbaka. Servern sparar bara en envägshash av den, vem som gjorde den och när. Den som har länken
              och loggar in ser, innan svaret blir ja, vad de i hushållet heter, hur många recept som finns där och var den som bjöd in loggar in.
            </li>
            <li>
              Det du hade innan du gick med finns kvar för dig, undanlagt, och de andra ser det inte. Du kan välja att ta med kopior av dina recept, och de andra behåller dem om du lämnar
              hushållet.
            </li>
            <li>
              När du lämnar hushållet får du kopior av de delade recepten, med bilder. De andra får också kopior om de lämnar det, även av bilder du har lagt till. Ingen kan ta bort någon
              annan ur hushållet.
            </li>
          </ul>
        </>
      ),
    },
    cookies: {
      title: "Kakor",
      body: (
        <>
          <p>Appen sätter två egna kakor. Båda behövs för inloggningen, och appen sätter inga andra.</p>
          <ul>
            <li>
              <strong>Sessionskakan</strong> (<code>__Host-dp_sid</code>) håller dig inloggad i upp till 7 dagar. Den är httpOnly, Secure och SameSite=Lax, och innehåller en slumpad kod, inga
              personuppgifter.
            </li>
            <li>
              <strong>Kakan för inloggningsförsök</strong> (<code>__Host-dp_oauth</code>) finns bara medan du loggar in och tas bort på vägen tillbaka. Den slutar gälla efter 10 minuter.
            </li>
          </ul>
          <p>Ingen reklam och ingen besöksstatistik. Cloudflare, som skickar trafiken vidare (se nedan), kan sätta en egen säkerhetskaka.</p>
        </>
      ),
    },
    device: {
      title: "Det som finns i din webbläsare",
      body: (
        <>
          <p>
            För att inköpslistan och recepten ska fungera utan uppkoppling har webbläsaren en kopia av dem. Den sparar också det du bockar av eller skriver på inköpslistan tills servern har
            fått det, timrar som är igång, recept du inte har sparat än, och ditt val av språk och av ljust eller mörkt. När du loggar ut tas allt bort utom de två valen. Om du
            loggas ut för att det har gått en vecka finns allt kvar, så att ett osparat recept fortfarande är där när du loggar in igen.
          </p>
          <p>
            Om du öppnar en inbjudan kommer fliken ihåg den medan du loggar in. Den försvinner när du har svarat, när du loggar ut eller när du stänger fliken.
          </p>
          <p>
            Receptbilder du har tittat på finns i webbläsarens vanliga cacheminne, precis som bilder från andra sidor. Det töms inte när du loggar ut, men när du rensar webbläsarens data.
          </p>
        </>
      ),
    },
    hosting: {
      title: "Server och loggar",
      body: (
        <>
          <p>
            Appen körs på en server hos Hetzner, och all trafik dit går genom Cloudflare. Som de flesta webbservrar loggar den varje anrop: tiden, adressen som öppnades, din IP-adress och
            typen av webbläsare. Loggarna används för att hålla appen igång och säker. De har en liten, bestämd storlek, och nya rader tränger undan de äldsta.
          </p>
          <p>
            När du hämtar ett recept från en länk hämtar servern själv sidan, och receptets bild, som ibland ligger på en annan webbplats. De webbplatserna ser servern och inte dig. Text du klistrar in läses på den här servern och sparas inte, bara
            receptet du själv sparar. En fil med recept läses i din webbläsare, och bara recepten du sparar skickas. Dina uppgifter säljs inte, och lämnas inte till några andra än dem
            du delar hushåll med.
          </p>
        </>
      ),
    },
    backups: {
      title: "Säkerhetskopior",
      body: (
        <>
          <p>
            Servern gör varje dag en säkerhetskopia av databasen och sparar de 14 senaste, alltså ungefär två veckor. Den sparar också en kopia före varje
            uppdatering av appen och, om en säkerhetskopia någon gång måste läggas tillbaka, av databasen som den ersatte. De tas bort
            samtidigt som de dagliga från samma tid. När du tar bort något, även bilder, försvinner det genast ur databasen, men det kan
            finnas kvar i en säkerhetskopia från tiden innan. Efter ungefär två veckor är det borta ur alla.
          </p>
          <p>
            Varje natt läggs en krypterad kopia på vår andra server, hos Hostinger i Nederländerna. Bara den som gör appen kan öppna den, och det du tar bort är borta ur de kopiorna
            efter ungefär två veckor.
          </p>
        </>
      ),
    },
    delete: {
      title: "Ta bort allt",
      body: (
        <>
          <p>
            Logga in, öppna inställningarna (personen högst upp) och tryck på <strong>Ta bort mitt konto</strong>. Då tas kontot bort med allt som hör till det: recept och bilder, veckomenyer,
            varor hemma, inköpslistor och inloggningar. Det sker på en gång och går inte att ångra. Att logga ut avslutar inloggningen på den här enheten.
          </p>
          <p>
            Om du delar hushåll lämnar du det. Recepten, bilderna, veckomenyerna, varorna hemma och inköpslistorna som ni delar blir kvar hos de andra, även det du har lagt till. Det du hade
            själv innan du gick med tas bort. Vill du ta bort ett delat recept för alla gör du det först.
          </p>
        </>
      ),
    },
    contact: {
      title: "Kontakt",
      body: (
        <p>
          Appen är ett personligt projekt av den som gör <a href="https://marblehouse.tech">marblehouse.tech</a>. Har du frågor om dina uppgifter, eller vill ha en kopia av dem, skriv till{" "}
          <a href="mailto:privacy@marblehouse.tech">privacy@marblehouse.tech</a>.
        </p>
      ),
    },
  },
};
