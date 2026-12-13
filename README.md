# Slagspor 1.1

Slagspor tegner boldens bane i en golfvideo. Appen er på engelsk. Vejledningen her er på dansk. Video og lyd behandles på enheden. Appen bruger ingen kameraadgang og uploader ingen klip.

## Kom i gang

1. Åbn projektmappen `C:\code\Slagspor` med **File → Open Folder** i VS Code.
2. Åbn `index.html` i Chrome, eller brug Live Server. Der er intet byggetrin.
3. Vælg **Try an example** eller **Choose video**. Klippene kan ligge i Overførsler uden for webprojektet. Vælg en video med ét slag og gerne tydelig lyd fra træffet.

## Se oplysninger om din video

Tryk på **ⓘ** i toppen af afspilleren. **Video details** viser oplysninger om originalen, herunder filnavn, opløsning, gennemsnitlig billedhastighed, varighed, antal billeder, format, codec, filstørrelse og samlet bitrate, når de er tilgængelige. Billedhastigheden er et gennemsnit for den afspillede del af videosporet. Ved variabel billedhastighed kan den afvige fra kameraets indstilling.

MP4- og MOV-filer med læsbare tidsstempler kan gennemgås billede for billede med pilene. Hvis tidsdata mangler, bruges et trin på 1/30 sekund. Appen viser kun en målt billedhastighed, når den kan beregnes. Den måler ingen slaglængde eller boldhastighed.

## Tegn og rediger

1. Analysen starter automatisk. Slagspor bruger korte lyde til at finde mulige træftidspunkter. Uden et tydeligt lydsignal forsøger appen billedanalyse alene. I begge tilfælde skal appen kunne se et sving ved bolden og bekræfte boldens flugt. Forhåndsvisningen starter kort før træffet. Du kan vælge **Save video** med det samme, hvis du er tilfreds.
2. Hvis appen ikke finder en bane, vælg **Edit**, sæt klippet på pause ved træffet, og tryk på bolden. Vælg **Draw trace** for at prøve igen fra det valgte punkt. **Use suggested arc** springer resten af denne analyse over.
3. I **Edit → Path** kan du vælge **Start**, **Apex** eller **Landing** og flytte punktet. Hold fingeren på punktet for at se et udsnit af videoen forstørret 4 gange. Sigt med krydset i udsnittet. Ved første manuelle rettelse erstattes den målte form af en glat kurve gennem de tre punkter. Flyt afspilningshovedet og vælg **Set … at …** for at justere tiden.
4. **Edit → Style** ændrer farve, tykkelse og synlighed. **Opacity** går fra 0 % (usynlig) til 100 % (helt dækkende). **Reset** gendanner det mellemtykke, rødorange spor med 70 % synlighed. **Fade** kan tone sporet ud efter landingen med valgfri ventetid og varighed.
5. Se resultatet med **Done**. Vælg **Save video** og hold appen åben under afspilningen. Hele klippet eksporteres. **Share and save** åbner delearket på understøttede enheder. **Download file** henter en ny kopi. Lydknappen styrer kun forhåndsvisningen.

### Zoom i videoen

Spred to fingre i videofeltet for at zoome ind op til 6×. Udsnittet bliver stående, når du slipper, også under afspilning. Træk med én finger for at flytte udsnittet, og knib fingrene sammen for at zoome ud. Forstørrelsesglasset til højre for tidslinjen zoomer direkte til 2×. Tryk på **1×** samme sted for at se hele billedet igen. På computer kan du også bruge musehjulet over videoen.

I **Edit** kan du stadig trække et punkt med én finger. Når du har zoomet ind, kan du flytte udsnittet ved at trække uden for punkterne. Et kort tryk placerer det valgte punkt. Den gemte video beholder hele billedet, og et nyt klip åbner ved 1×.

### Spor slaget igen

Hvis den automatiske bane er forkert, skal du vælge **Edit → Path → Retrace**. Brug pilene til at finde træffet, tryk på bolden, og finjuster startpunktet med forstørrelsen. Tryk på **Track again** for at analysere videoen på ny fra det valgte punkt og tidspunkt. Farve, tykkelse, synlighed og udtoning bevares.

Tryk på afspilning for at kontrollere resultatet. Hvis bolden ikke kan følges, viser appen en foreslået kurve. Vælg **Done** for at beholde resultatet eller **Cancel** for at vende tilbage til sporet fra før redigeringen.

### Præcision og eksport

Hold kølleskaftet i billedet og lad bolden være synlig i mindst et halvt sekund før træffet. Slagspor ser efter en smal linje, der bevæger sig tæt ved bolden omkring træffet. Et sløret eller skjult skaft kan give beskeden **Swing not confirmed**. Vælg **Edit**, og sæt selv startpunktet. Det indbyggede animerede eksempel viser kun en bold og er undtaget fra svingkontrollen.

Lydanalysen leder efter korte, samtidige udsving i to brede frekvensbånd omkring 2,3 og 6 kHz. Et klik kan ligne et træf. Appen kontrollerer derfor også, at en bold i ro forlader startstedet og kan følges opad på flere billeder. Hvis køllen kort dækker bolden under et prøvesving, kontrollerer appen, om bolden stadig ligger der bagefter.

Spidsen følger boldens målte positioner. Slagspor udglatter små udsving i stregen bag bolden. Appen tjekker retning og hastighed i både målingerne og den foreslåede fortsættelse. Ved et usandsynligt knæk lige efter træffet beder den dig vælge startpunktet. Ved senere knæk stopper sporet ved den sidste troværdige position. Under **Edit → Path** hedder slutpunktet så **End**. Hvis bolden stadig var på vej op, hedder det midterste punkt **Middle**. Udtoningen regnes fra sporets slutpunkt.

Hvis bolden forsvinder, og kurven fortsat ser sandsynlig ud, viser appen et skøn over resten af flugten og landingen. **Landing estimated** angiver et skøn med op til 4,2 sekunders flyvetid i standardforslaget.

Ved håndholdte optagelser bruger Slagspor genkendelige detaljer i baggrunden til at korrigere for små kamerabevægelser i afspilleren, under redigering og i den gemte video. Store panoreringer, kraftig zoom eller en utydelig baggrund kan få sporet til at forskyde sig. Selve videobilledet beskæres ikke.

Eksport genkoder klippet med op til 30 billeder i sekundet og højst 1920 × 1080 eller 1080 × 1920 pixel. MP4 foretrækkes med WebM som alternativ. Eksport i realtid kan give små tidsafvigelser. Understøttelse af HEVC, HDR, slowmotion og deling afhænger af enheden og browseren. Kontrollér lyd og timing i det gemte klip.

## GitHub Pages og iPhone

1. Opret et separat GitHub-repository med navnet `Slagspor`. Med GitHub Free skal det være offentligt for at bruge Pages.
2. Læg projektets indhold på grenen `main`, med `index.html` direkte i roden. Hold testvideoerne uden for projektmappen.
3. I Slagspors repository skal du åbne **Settings → Pages** og vælge **Deploy from a branch**, **main** og **/(root)**. Tryk på **Save**.
4. Åbn linket under **Settings → Pages**, når udgivelsen er færdig. Slagspor har sin egen adresse under `/Slagspor/`. Du kan beholde andre projekter på samme GitHub-konto.

Åbn det publicerede HTTPS-link i Safari på iPhone. Brug **Del → Føj til hjemmeskærm**, og vælg at åbne som webapp, hvis iPhone viser det valg. Appens filer kan gemmes lokalt efter første indlæsning via HTTPS. Øg cacheversionen i `sw.js` ved udgivelse af nye filer. Luk og åbn alle faner med appen efter en opdatering.

## Projektstruktur

| Placering | Indhold |
| --- | --- |
| `index.html`, `css/style.css` | Skærme, knapper og layout |
| `js/app.js` | Import, afspiller, redigering og deling |
| `js/viewer.js` | Zoom, panorering og fingerbevægelser i videofeltet |
| `js/impact.js` | Registrering af slaglyd, startposition og sporing af bolden i luften |
| `js/tracking.js` | Visuel sporing og læsning af videobilleder |
| `js/video-info.js` | Metadata og billedtider for MP4 og MOV |
| `js/motion.js` | Kamerabevægelse og placering af sporet i hvert billede |
| `js/trace.js` | Kurve, udglatning, timing, bredde, farve, synlighed og udtoning |
| `js/export.js` | Sammenlægning af video, spor og lyd |
| `icons/`, `images/` | Logo, ikoner, illustration og indbygget testklip |
| `manifest.webmanifest`, `sw.js` | Webapp og lokal cache |
| `tests/` | Funktionsprøver og browsertest |

## Test

Kør `node --test tests/trace.test.cjs` fra projektmappen med en nyere Node.js. Browsertestene `node tests/browser.cjs` og `node tests/zoom.cjs` kræver også Playwright og Chrome. De bruges kun under udvikling. Kontrollér også funktionerne i Safari på en fysisk iPhone før almindelig brug.
