# Timebox

Planera dagen i halvtimmar: topp 3, brain dump och schema.

**Adress:** https://daniel-lindholm.github.io/timebox/

## Så fungerar det

- Allt körs i webbläsaren. Ingen egen server.
- Utan konto sparas planen på enheten.
- Med Google-inloggning sparas planen i en dold appmapp i användarens egen Google Drive. Ingen annan kan läsa den.
- Kalendern hämtas direkt från Google Kalender. Användaren väljer själv vilka kalendrar som ska synas och var timeboxar ska läggas in.

| Fil | Innehåll |
| --- | --- |
| `index.html` | Sidans uppbyggnad |
| `style.css` | Utseende |
| `app.js` | Planeraren: schema, topp 3, brain dump, kalendervy |
| `google.js` | Inloggning, lagring och kalenderanrop |

## Google-inloggning: engångsinställning

1. Gå till [console.cloud.google.com](https://console.cloud.google.com) och skapa ett projekt som heter Timebox.
2. Under **APIs & Services → Library**: aktivera **Google Calendar API** och **Google Drive API**.
3. Under **Google Auth Platform → Branding**: appnamn Timebox, din e-post som support och kontakt. Målgrupp: **External**.
4. Under **Audience**: låt appen stå i **Testing**. Lägg till e-postadressen för varje person som ska använda appen (högst 100).
5. Under **Data access**: lägg till behörigheterna
   - `.../auth/drive.appdata`
   - `.../auth/calendar.readonly`
   - `.../auth/calendar.events`
6. Under **Clients → Create client**: välj **Web application**.
   - Authorized JavaScript origins: `https://daniel-lindholm.github.io`
   - Authorized redirect URIs: `https://daniel-lindholm.github.io/timebox/`
7. Kopiera klient-ID:t och lägg in det i `CLIENT_ID` högst upp i `google.js`.

Testanvändare ser en varning om att appen inte är verifierad. Det är väntat. Tryck på **Fortsätt**.

## Bra att veta

- Googles inloggning gäller en timme åt gången. Appen förnyar den tyst när den öppnas igen.
- Ny testare: lägg till personens e-post under **Audience** i Google Cloud.
