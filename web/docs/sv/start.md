Lightshaders styr ljuset i ett rum: LED-slingor och LED-rör, scenljus och projektorer. Här står vad systemet består av och fem saker att prova. Ingenting på sajten kräver konto.

## Vad det består av

Lysdioderna drivs av små styrenheter på nätverket. Ett program på en dator på samma nätverk räknar ut färgen på varje lysdiod 40 gånger i sekunden och skickar den till styrenheterna. Programmet har en karta över var varje lysdiod hänger, i meter, så en effekt kan röra sig genom rummet och inte bara längs slingorna.

Rummen sparas som projekt: enheterna, var lysdioderna hänger och effekterna. **Demo room** är påhittat, så allt går att prova utan lampor: [Prova Demo room](#docs/projects/try-the-demo-room) spelar en hel kväll i det.

## Fem saker att prova

1. **Ändra ljusstyrkan.** Reglaget **Ljusstyrka** finns längst ner i menyn till vänster, eller ovanför flikarna på telefonen. Det gäller allt som visas.
2. **Spela en effekt.** Öppna [Biblioteket](#library) och tryck på **Spela** på en effekt. Den ligger på tills någon väljer något annat.
3. **Låt den följa musiken.** Med **Musiksynk** i [Live](#live) får varje låt en effekt efter sin genre och färger från skivomslaget, eller dina egna med **Egna färger**. Utan Musiksynk: välj en mikrofon i [Ingångar › Musik](#inputs/music) och spela en effekt med ljud i, som Bass Tide i Demo room.
4. **Gör ett eget rum.** **Nytt projekt…** i projektmenyn högst upp i menyn till vänster gör ett, och [Rummet](#setup) har en checklista över vad som kommer sedan.
5. **Be Claude om en effekt.** Anslut din Claude och beskriv hur ljuset ska se ut: [Be din Claude om en effekt](#docs/claude).

> **Obs:** Alla delar på samma lampor. Det du spelar ser hela rummet, och raden under förhandsvisningen i Live visar den senaste ändringen.

## Flikarna

| Flik | Vad den är till för |
|---|---|
| [Live](#docs/live) | Se vad som är på, och Musiksynk där den finns |
| [Bibliotek](#docs/library) | Alla effekter |
| [Editor](#docs/editor) | Gör effekter med noder, kod eller några reglage |
| [Tidslinje](#docs/timeline) | Shower med klipp och cues |
| [Rummet](#docs/projects) | Projekt, enheter, var lysdioderna hänger, grupper |
| [Ingångar](#docs/inputs) | Reglage, knappar, MIDI och personsensorn |
| [Utgångar](#docs/outputs) | Art-Net, OSC, MIDI, strömbrytare och strömbudget |

På telefonen ligger de sista flikarna under **Mer**.

## Vad som kräver samma nätverk

Över internet kan du ändra läge, effekt, ljusstyrka, Lugnt och färger, och spara eller ta bort effekter. Inställningar, enheter, projekt, shower, ingångar, utgångar, uppladdningar, import och Claude-anslutningen fungerar bara från samma nätverk som Lightshaders. På andra ställen säger sajten det.

## Öppna som app

Lightshaders är en server på en PC (`server.py`). Servern räknar ut varje bildruta och skickar den till styrenheterna på egen hand. Sajten är dess användargränssnitt och kommer från samma server, så alla webbläsare på samma nätverk kan visa den. Ett appfönster är samma sajt utan webbläsarens adressfält och flikar, med eget namn och egen ikon i aktivitetsfältet. Det är bara en vy: att stänga det stoppar eller ändrar inte ljuset, och hur många fönster, flikar och telefoner som helst kan vara öppna samtidigt. På datorn som kör lamporna finns också ett program med egen ikon, se [Programmet Lightshaders](#docs/start/the-lightshaders-program).

### Programmet Lightshaders

`Lightshaders.exe` är ett fönster för sajten och en ikon vid klockan. Om servern inte är igång startar programmet den.

- **Klicka på ikonen** för att öppna fönstret. Den kan ligga under pilen **^** bredvid klockan.
- **Att stänga fönstret** ändrar inget på lamporna. Ikonen finns kvar, och fönstret öppnas igen där du var.
- **Högerklicka på ikonen** för ljusstyrka, släck, natt, egna fönster och **Starta med Windows**. **Visa mappen med mina rum** öppnar mappen med dina rum, effekter och videor, till exempel för en säkerhetskopia (avsluta Lightshaders innan du kopierar den).
- **Avsluta och stoppa lamporna** i den menyn stoppar även servern, om programmet startade den. Om något annat kör lamporna tar **Avsluta** bara bort ikonen.
- **En ny version** installeras över den gamla, och lamporna stoppas under tiden. **Inställningar** > **Om** på sajten säger vilken version det är.
- **Ta bort programmet** i Windows Inställningar > Appar. Du får frågan om dina rum också ska tas bort.

### Egna fönster

Knappen med en pil längst ner i sidopanelen öppnar sidan du är på i ett eget fönster, utan sidopanelen: tidslinjen på en skärm och patchen på en annan. Ett universums monitor har samma knapp. Det fungerar i en webbläsare också, men bara programmet minns var varje fönster låg.

### I Edge eller Chrome, utan programmet

På datorn som kör Lightshaders öppnar du `http://localhost:8080` i Edge eller Chrome och trycker på installationsikonen längst till höger i adressfältet. Lightshaders får då en post i Start-menyn och en ikon i aktivitetsfältet, öppnas i sitt fönster och öppnar projekt- och effektfiler (se nedan). Det startar och stoppar inte servern.

### På andra datorer

Andra datorer får sajten från nätverket över vanlig http, som webbläsare inte räknar som ett säkert ursprung, så installationsikonen syns inte. Webbläsarnas menyer ger ändå samma fönster:

- Edge: **Settings and more** (…) > **Apps** > **Install this site as an app**. I vissa versioner ligger **Apps** under **More tools**.
- Chrome: **⋮** > **Cast, save, and share** > **Install page as app…**. Sedan Chrome 128 gör **Create shortcut…** i samma meny en länk på skrivbordet som öppnar en flik, inte ett fönster.

Menynamnen står här på engelska; i en svensk webbläsare heter de motsvarande på svenska.

### Öppna filer

I programmet Lightshaders drar du in en `.roomlights`-fil (projekt) eller `.ledshader`-fil (effekt) i fönstret, eller dubbelklickar på den i Windows. Den importeras direkt, och läggs aldrig på lamporna av sig själv.

Utan programmet: installerad från `http://localhost:8080` i Edge eller Chrome registrerar Lightshaders `.roomlights` (projekt) och `.ledshader` (effekter) i Windows. Dubbelklicka på en sådan fil, eller välj **Öppna med** > **Lightshaders**: fönstret öppnas (eller kommer fram) och importerar den. Webbläsaren frågar en gång om Lightshaders får öppna den sortens fil.

- Ett projekt blir ett nytt projekt och öppnas i [Rummet](#docs/projects). Det läggs inte på lamporna.
- En effekt läggs till i [biblioteket](#docs/library) i projektet på lamporna. Inget spelas.

Att registrera filtyper kräver en app som installerats från ett säkert ursprung, så på kollegornas datorer går det inte. Överallt, i fönster som i flik, importeras en fil som dras in på sajten på samma sätt, liksom en som väljs med **Importera en projektfil…** i projektmenyn eller **Importera en effekt…** i Biblioteket.
