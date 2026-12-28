Utgångar skickar det Lightshaders gör till andra system: pixelstyrenheter, ljud- och ljusprogram, MIDI-kontroller och strömbrytare. Där finns också en budget som hindrar att nätaggregat överbelastas. Fliken fungerar bara från samma nätverk som Lightshaders, och bara projektet på lamporna skickar något.

Tryck på **Spara utgångarna** efter en ändring i OSC, MIDI, Ström eller Budget. I **Patch** har varje formulär sin egen knapp för att spara, och ett hållet värde sparas när det ställs in.

## Pixlar med Art-Net och sACN

WLED-styrenheter får sina pixlar över DDP och behöver inga inställningar här. Andra pixelstyrenheter läggs till i [Rummet](#setup) > **Enheter** > **Lägg till en Art-Net-, sACN- eller USB-DMX-pixelstyrenhet**.

- Ett universum rymmer 170 RGB-pixlar eller 128 RGBW-pixlar. Lightshaders räknar ut universumen för längre slingor. Ett projekt har högst 256.
- 40 bilder skickas i sekunden. Styrenheterna svarar aldrig, så sajten kan inte visa om en av dem tar emot.
- DMX-armaturer med kanalprofil (par, ramper, rörliga huvuden) patchas i universum: se nästa avsnitt.
- **Identifiera** i Utgångar visar vilken lampa som är vilken.

> **Varning:** Ge varje enhet en egen adress. Skicka inte Art-Net som broadcast, eller sACN som multicast, på WiFi-nätet. WLED-styrenheter tar också emot Art-Net: en broadcast kan ta över dem och få dem att tappa nästan hälften av sina paket.

## DMX-armaturer och patchen

En DMX-armatur (en par, en wash, en LED-ramp, ett rörligt huvud, en rökmaskin) läggs till och ändras under [Utgångar](#outputs/patch) > **Patch**, inte under Rummet. Varje armatur har en kanalprofil, ett universum och en första kanal. Den placeras under Placering som en slinga, och effekten styr dess dimmer, färgkanaler, slutare och färghjul från färgen där den sitter. Dess andra attribut (pan, tilt, gobo, zoom och så vidare) håller ett värde som ställs i Patch, annars profilens hemvärde.

Enhetslistan under Rummet visar inte armaturerna, bara en rad med antalet och en länk till Patch (på en telefon till patchens status), och rubriken under Rummet räknar dem för sig. Ett projekt har högst 512 armaturer och, utöver dem, 64 andra enheter.

### Universum och utgångar

Ett universum är 512 DMX-kanaler. I varje bild fylls dess kanaler en gång och samma 512 byte går till var och en av dess utgångar, 1 till 4 per universum:

- **Art-Net:** en adress och ett universumnummer från 0 till 32767. Många ljusbord och noder räknar Art-Net-universum från 1: deras "Universe 1" är universum 0 här.
- **sACN:** en adress, eller ingen för multicast, ett universumnummer från 1 till 63999 och en prioritet från 1 till 200.
- **USB DMX:** gränssnittstypen och gränssnittet (se [USB DMX](#docs/outputs/usb-dmx)).

**Lägg till ett universum** frågar efter ett namn och utgångarna. Varje universum är en rad: namnet, antalet armaturer, utgångarna (som "Art-Net 3 · stage-node" eller "USB DMX · COM3") med deras läge (skickar, bilder per sekund, eller varför inte), de använda kanalerna, och under raden en stapel med de 512 kanalerna: armaturer vita, pixelstyrenheter grå och de kanaler två enheter använder röda. Pixelstyrenheter från Rummet listas också med sina universum; de ändras under Rummet. Med fler än sju rader visas de sex första, och **Visa alla** visar resten.

- Två universum, eller ett universum och en pixelstyrenhet, som skickar till samma protokoll, adress och universumnummer krockar: det andra skickar inget, och båda raderna säger det.
- En utgång utan adress eller port skickar inget och säger det. En som importerades utan sin adress säger det i universumets formulär; sparad där skickar den till adressen som anges, och sACN utan adress skickar med multicast.
- Ett universum som armaturer använder kan inte tas bort; meddelandet nämner dem. Flytta dem till ett annat universum först.
- Ett projekt har högst 256 universum.

Projekt från före universumen hade protokoll och adress på varje armatur. Ett sådant projekt konverteras en gång när det laddas: ett universum per unik utgång, med armaturerna kopplade till det. Det skickar samma byte som förut, och den gamla enhetslistan sparas som `devices.pre-14a.json` bredvid den nya.

### Armaturtabellen

Alla armaturer står i en tabell: namn, profil, kanaler och universum, hållna värden, läge och **Peka ut**. Adressen visar kanalerna först. Universumets namn utelämnas där det inte säger något: med ett universum, när alla rader som visas har samma, och, sorterat efter adress, efter den första raden för varje universum på sidan.

- **Filtrera:** varje ord som skrivs måste finnas i namnet, profilen, universumet, kanalerna eller värdena.
- **Sortera:** tryck på en kolumns rubrik. Tabellen visar 100 rader åt gången, med **Föregående** och **Nästa** under den och bredvid filtret.
- **Välja:** ett klick väljer en armatur (ett klick till, ingen). Ctrl-klick (Cmd på en Mac) eller kryssrutan lägger till eller tar bort en, och Skift-klick väljer alla rader mellan den förra och den här. **Välj alla** väljer raderna som filtret visar, och inga andra.
- **Tangentbordet:** tabellen är ett stopp för Tab. I den flyttar piltangenterna mellan raderna (förbi en sidas sista rad till nästa sida), Home och End går till första och sista raden, Page Up och Page Down byter sida, Mellanslag väljer eller avmarkerar, Skift med en pil utökar urvalet, Ctrl+A väljer allt filtret visar, Escape tömmer urvalet och Enter går till urvalets rubrik. Escape i urvalet går tillbaka till raden.
- **Läge:** ett märke och ett ord. En fylld punkt: OK eller delad. En ring: skickas inte (ett universum utan en utgång som skickar), väntar på en profil, eller "Förblir mörk" (skickas, men profilen håller slutaren stängd: urvalet säger vilket intervall som behövs). Ett fel är röd text med "!": överlappande kanaler, ett universum som inte finns, en profil som inte finns i projektet ("Profilen saknas": den skickar inget tills en väljs), eller trasig. Sorterat efter läge kommer felen först; trasiga armaturer står sist i varje ordning. Medan någon armatur har ett fel visar fliken Patch "!", och på en telefon börjar patchens status med en rad som "1 armatur: profilen saknas". Två armaturer med samma universum, första kanal, profil, celler och värden är delade: en armatur som körs som två, och den högsta av deras färger skickas. En trasig armatur är en som servern inte kan läsa (till exempel efter en handredigering av projektets filer): den skickar inget, urvalet säger varför, och den kan tas bort eller flyttas till ett universum och en första kanal för att lagas. En importerad armatur som ingen profil passade visar "Välj en profil": dess kanaler hålls på 0 tills en profil väljs för den.

I ett fönster som är 1440 pixlar brett eller mer är urvalet en panel bredvid tabellen. I ett smalare fönster hålls det vid fönstrets nederkant, under tabellen, och dess rubrik syns medan det rullar. Raden som klickades står kvar på samma plats på skärmen. Om panelen skulle täcka den rullar sidan tills raden syns helt.

Ändringar som görs någon annanstans (ett annat fönster, API:t, en import) syns inom ungefär 2 sekunder. Medan ett fält i Patch har fokus, eller en dialog är öppen, väntar de och syns när fältet lämnas; fokus stannar på samma fält eller rad.

- **En armatur:** dess namn och profil, dess universum och första kanal, dess hållna värden, Peka ut och Ta bort.
- **Flera:** **Adressera om** lägger dem i ett universum från en första kanal, i tabellens ordning. Utan **Steg** börjar varje armatur direkt efter den förra, också när profilerna är olika breda; med ett steg börjar varje armatur Steg kanaler efter den förra. Armaturer från flera universum börjar utan valt universum och utan första kanal. Sammanfattningen visar kanalerna de tar och nämner armaturer som skulle dela kanaler, med andra eller med varandra. Sedan deras hållna värden och Ta bort. Att flytta och att ta bort är en ändring var: allt sker, eller, vid ett fel, inget.
- **Peka ut** tänder en armatur limegrönt i 20 sekunder och dämpar resten; ett tryck till slutar. Det fungerar när projektet är på lamporna.

**Lägg till armaturer** lägger till upp till 512 med samma profil, med namn efter **Namn** (Par 1, Par 2 och så vidare), från en första kanal, med Steg kanaler mellan dem. Den första kanal som föreslås är den första platsen med plats för hela följden: (antal − 1) × steg + en armaturs bredd. Förslaget följer ändringar i patchen tills en kanal har skrivits in. En som inte får plats i resten av universumet hamnar på kanal 1 i nästa universum i listan; finns inget, säger formuläret hur många som får plats. En följd som skulle dela kanaler med andra armaturer frågar först, nämner dem och säger var alla skulle få plats, eller, om det inte finns någon sådan plats, att ett universum till eller färre armaturer behövs. Frågan väljer Avbryt från början. Formuläret visas när projektet har ett universum.

### Hållna värden och hem

Varje hållet attribut hos de valda armaturerna har ett skjutreglage och ett tal (0 till 255, eller 0 till 65535 med en finkanal), och en meny med profilens intervall efter namn (gobo 3, prisma, öppen, rotation); bredvid namnet står intervallet värdet ligger i. En kanal med ett eget namn visar det med attributet ("Horisontell rörelse · Pan"). Ett inskrivet tal skickas med Enter, som lämnar fokus i fältet, eller när fältet lämnas. Steg med skjutreglaget eller piltangenterna medan en ändring är på väg försvinner inte: det senaste skickas sedan. **Hem** ligger ett klick bort och sätter tillbaka attributet till profilens hemvärde. Armaturer med olika värden visar "Blandat" tills ett värde ställs för alla. DMX-värden skrivs utan tusentalsavgränsare (32768).

- Hållna värden skickas i varje bild, även när lamporna är släckta, så **Släck** och **Natt** flyttar inte ett rörligt huvud. De skickar 0 på dimmer- och färgkanalerna (en CMY-armatur: filtren fulla), stänger slutaren om den har ett stängt intervall och behåller de hållna värdena. När lamporna slutar skicka till ett universum bär dess sista paket samma värden.
- En armatur utan dimmer, färgkanaler och slutare kan bara bli mörk med ett hållet attribut, till exempel ett gobohjul med ett stängt intervall. Den lyser i 1 sekund (3 sekunder med Lugnt på) efter att en effekt har blivit svart, och kortare svart än så stänger den inte. **Släck** gör den mörk direkt.
- **Rök** och **kontroll** (lampa, återställning, makron) skickar alltid sitt hemvärde; en armatur kan inte ha ett eget värde för dem.

### Universummonitorn

Ett universums namn, eller **Monitor**, öppnar dess monitor under universumets rad: 32 × 16 rutor (16 × 32 i ett smalt fönster), en per kanal, var och en med sitt värde och en fyllning nedifrån, och varje rad inledd med numret på sin första kanal. Kanaler som en armatur använder är ljusare än lediga, och ett streck markerar varje armaturs första kanal. Att peka på en ruta visar kanalen, värdet, armaturen som äger den och attributet eller färgen. Med tangentbordet: välj rutnätet och använd piltangenterna, Home och End; en skärmläsare läser upp kanalen när tangenterna vilar.

- "Live" visar det som senast skickades när projektet är på lamporna; "Inte på lamporna" visar nollor, med de kanaler armaturerna använder.
- Den frågar servern högst 10 gånger i sekunden, och bara medan den är öppen och fliken syns.
- Knappen med en pil öppnar monitorn i ett eget fönster.
- En pixelstyrenhets universum har också en monitor.
- En monitor vars universum tas bort (till exempel i ett annat fönster) stängs.

### Armaturprofiler

De inbyggda profilerna är generiska: Dimmer, RGB, RGBW, RGBA, RGBAW, RGBWAUV, Dimmer + RGB, RGB + dimmer, Dimmer + RGB + strobe, Dimmer + RGBW + strobe, 7- och 8-kanalslägena i de flesta billiga parar, CMY, **Dimmer/strobe + RGB** (en kanal: dimmer från 0 till 127, strobe från 128 till 255) och **Rörlig spot (8 kan.)** (pan, pan fin, tilt, tilt fin, färghjul, gobohjul, slutare, dimmer). Kontrollera kanallistan i armaturens manual och ställ armaturen i det DMX-läge profilen beskriver. **Visa** visar en inbyggd profils kanaler, hemvärden, namn och intervall, utan att de kan ändras. **Kopiera** gör en egen profil av vilken profil som helst; **Ny profil** börjar med en tom. Ändras en egen profil ändras alla armaturer som använder den.

**Importera en armaturfil** gör en profil av tillverkarens egen fil: en GDTF-fil (`.gdtf`, till exempel från gdtf-share.com, som kräver ett gratis konto) eller en QLC+-definition (`.qxf`; Open Fixture Library exporterar sådana). Välj filen och sedan det DMX-läge armaturen är inställd på. Tabellen visar vad varje kanal blir, och **Vad som översattes** listar vad som ändrades eller utelämnades, kanal för kanal. **Lägg till profilen** sparar den som en av projektets egna profiler och väljer den under Lägg till armaturer; den kan ändras som de andra. Samma säkerhetsregler gäller som för profiler gjorda för hand: en effekt styr aldrig ett strobe- eller rotationsintervall, och kanaler för rök, lampa och återställning står kvar på sitt hemvärde. Ett läge vars kanaler är spridda över flera adresser, eller som har fler än 512 kanaler, går inte att använda.

**Rörelse och stråle**, sist i en egen profil, innehåller graderna för pan och tilt vid 0 och vid max, och strålens vinkel, eller vinkeln i zoomens båda ändar. De används för att rita armaturen, för att rikta den och för [Spärrade områden](#docs/projects/off-limits). **Panhastighet** och **Tilthastighet** säger hur snabbt den vrider sig som mest, i grader i sekunden; de står i databladet. Ange dem om du kan: rörliga riktningar håller sig till dem, 3D-vyn ritar huvudet så fort som det vrider sig, och Spärrade områden behöver då inte hålla huvudet släckt längre än nödvändigt. En importerad fil fyller i det den vet.

En profil listar varje kanal i DMX-ordning. En kanal är en av:

- **En nivå från effekten:** dimmer, rött, grönt, blått, vitt, bärnsten, UV, cyan, magenta, gult. En finkanal bär den låga byten av en 16-bitarsnivå.
- **Ett attribut som effekten styr:** dimmer, slutare, färghjul.
- **Ett hållet attribut:** pan, tilt, pan/tilt-hastighet, färghjul 2, gobohjul, gobohjul 2, goborotation, zoom, fokus, iris, prisma, prismarotation, frost, effekt, effekthastighet, rök, kontroll. Varje attribut en gång per profil. **Fin** lägger till den låga byten av attributet ovanför; dess hemvärde och hållna värden är då 0 till 65535.
- **Ett fast värde**, som en lägeskanal på 0.

En attributkanal har ett **Hemvärde** och upp till 64 **Intervall**: från, till, typ (dimmer, öppen, stängd, strobe, position, rotation, av, ingen, annat), ett namn och, på färghjulets positioner, en färg. Intervallen sorteras och får inte överlappa; luckor är tillåtna. Utan hemvärde är hem början av det första intervallet av typen öppen, position, av eller ingen, annars 0; pan och tilt är som standard i mitten.

- **Dimmer med ett dimmerintervall:** effektens ljusstyrka läggs bara på det intervallet (på den inbyggda dimmer/strobe-kanalen 0 till 127), så en toning når aldrig strobedelen. Släckt skickar början av intervallet.
- **Slutare:** tänd skickar den början av sitt första öppna intervall; släckt början av sitt första stängda intervall. Utan ett stängt intervall står den kvar öppen, och dimmern eller färgerna går till 0. Är slutaren armaturens enda sätt att styra ljuset (ingen dimmer, inga färger och inget dimmerintervall) öppnar den när effekten är minst 10 % ljus och stänger vid svart. En slutare med ett dimmerintervall bär ljusstyrkan som en dimmer, när profilen inte har någon dimmer.
- **Färghjul**, i en profil utan färgblandande kanaler: positionen vars färg ligger närmast effektens färg. Hjulet flyttar sig till den position som har legat närmast under större delen av den tid armaturen har lyst, räknat över en sekund (3 sekunder med Lugnt på), och står kvar om den positionen inte har klart mer av tiden än hjulets egen. Efter så lång tid utan ljus räcker en kvarts sekund med ljus för en ny färg. Kortare tid i ljus än så flyttar inte hjulet från en färg till en annan, så en enda mycket kort blixt gör det inte, och inte heller olika färger som blixtrar i tur och ordning, var och en kortare än så. Två färger i tur och ordning, var och en tänd i mindre än en sekund med mindre än en sekunds mörker emellan (röd 0,7 sekunder, mörkt 0,7, blå 0,7), är ett mönster som hjulet inte hinner med: det flyttar sig i mörkret efter var och en och visar mest den förra färgen. Det kan flytta sig medan armaturen är tänd, svagt tänd eller svart från effekten, aldrig medan lamporna är släckta (**Släck**, **Natt**). I en profil med färgkanaler håller det sitt värde som de andra hållna attributen.
- **För teknikern:** dimmern får gammakodade värden, så ställ armaturens dimmerkurva på linjär. Vitt är den del av färgen som alla tre har gemensamt, bärnsten tas från rött och grönt, UV lyser bara för blått till violett, och CMY är 255 minus färgen. En 16-bitarsnivå eller ett 16-bitarsattribut skickar sin höga byte på sin egen kanal och sin låga byte på finkanalen. De exakta formlerna står i `docs/outputs.md`.

## USB DMX

Ett USB-DMX-gränssnitt skickar ett DMX-universum (512 kanaler) från datorn Lightshaders körs på, utan nätverk. För DMX-armaturer är det en utgång i ett universum: under [Utgångar](#outputs/patch) > **Patch**, ändra universumet och välj **USB DMX**, sedan gränssnittstypen och själva gränssnittet. För en pixelstyrenhet, välj **Protokoll** > **USB DMX** under [Rummet](#setup) > **Enheter**. Identifiera och Peka ut fungerar som för Art-Net.

- **Open DMX (FTDI):** en enkel kabel eller låda med ett FTDI-chip, som Enttec Open DMX USB och dess kopior. Datorn gör DMX-signalen. Det väljs med sitt FTDI-serienummer; formuläret listar de som är anslutna. Det kräver FTDI:s D2XX-drivrutin (nedan).
- **Enttec DMX USB Pro eller kompatibel:** ett gränssnitt med egen processor, som gör DMX-signalen själv. Det väljs med sin COM-port (till exempel COM3) och behöver ingen extra drivrutin.
- Det skickar ungefär 40 bilder i sekunden och upprepar den senaste bilden medan inget ändras, så armaturerna får en jämn signal. Med Open DMX beror den verkliga takten på drivrutinen och datorn, ungefär 28 till 40: Utgångar > **Pixlar** visar den för varje enhet, och Patch för varje universumutgång ("Skickar, N DMX-bilder/s").
- **Urkopplat eller upptaget:** Utgångar > **Pixlar**, eller universumet i Patch, visar varför det inte skickar (inte anslutet, används av ett annat program, försvann), och Lightshaders försöker igen var 3:e sekund. Inkopplat igen skickar det igen utan att något mer behöver göras. Ett annat program som använder gränssnittet (till exempel ett DMX-program) måste stängas först.
- När projektet lämnar lamporna får gränssnittet mörka bilder och släpps sedan.
- Ett exporterat projekt behåller enheten eller universumutgången men inte gränssnittet: välj det igen efter en import.
- USB DMX fungerar bara när Lightshaders körs på Windows.

**Installera FTDI:s D2XX-drivrutin** (bara för Open DMX): ladda ner Windows-drivrutinen från [FTDI:s sida för D2XX-drivrutiner](https://ftdichip.com/drivers/d2xx-drivers/) och kör dess installation på datorn Lightshaders körs på. Windows Update installerar samma drivrutin för många FTDI-enheter när de kopplas in första gången. Utan den står det "FTDI:s D2XX-drivrutin är inte installerad." i statusen. Lightshaders hittar drivrutinen vid nästa försök, utan omstart.

**Exempel: SH-RS09B**, en billig USB-till-DMX-kabel med ett FT232R-chip, är ett Open DMX-gränssnitt. Välj **USB DMX**, **Open DMX (FTDI)** och dess serienummer i listan (beskrivet som "FT232R USB UART"). Tidtagningen kommer från datorn, så en hårt belastad dator kan göra bilderna ojämna.

## OSC

**Lägg till ett OSC-mål** skickar meddelanden till program som TouchDesigner, Resolume eller QLab. Ett projekt kan ha 16 mål, med högst 200 meddelanden i sekunden var. **Skicka ett testmeddelande** kontrollerar adressen.

| Adress | Innehåll |
|---|---|
| `/roomlights/beat`, `/roomlights/bpm` | Varje taktslag, och tempot |
| `/roomlights/show/cue`, `/roomlights/show/state` | Aktuell cue, och om showen spelas |
| `/roomlights/control/<name>` | En kontroll, 0 till 1 |
| `/roomlights/group/<id>/rgb`, `/roomlights/group/<id>/level` | En grupps medelfärg, och det största av dess tre värden. `room` är hela rummet |
| `/roomlights/brightness`, `/roomlights/mode`, `/roomlights/calm` | Ljusets läge |

## TouchDesigner

**OSC:** lägg till ett OSC-mål med TouchDesigner-datorns adress och en port, till exempel 7000. Lägg till en **OSC In CHOP** i TouchDesigner med Protocol **Messaging (UDP)** och **Network Port** 7000. Varje adress med ett tal blir en kanal, som `/roomlights/beat` eller `/roomlights/group/room/level`; **Strip Prefix Segments** 1 tar bort `/roomlights`. Cuenamn, showens läge och läget är text: en **OSC In DAT** visar dem, på ett andra mål med en egen port.

**Art-Net eller sACN:** lägg till en enhet med TouchDesigner-datorns adress, och i TouchDesigner en **DMX In CHOP** med **Interface** Art-Net eller sACN (för sACN med multicast, en enhet utan adress, slå på **Multicast**). Lightshaders universum är ett tal; CHOP:en tar det som **Art-Net Net**, **Art-Net Subnet** och **Art-Net Universe** (universum 17 är 0, 1, 1), även för sACN (sACN-universum 1 är 0, 0, 1). Med **Format** Packet Per Channel blir varje universum en kanal med 512 värden från 0 till 255, ett per DMX-kanal. **Patch** visar vilka kanaler varje armatur använder.

## MIDI

**Utportar** slår på portarna. **Återkoppling till MIDI-kontroller** tänder knappar och flyttar motorreglage, så att de stämmer med kontrollerna i Ingångar. **Cuemeddelanden** skickar ett MIDI-meddelande när en show når en cue, till exempel för att starta en låt i ett annat program. Det kan finnas 32.

## Strömbrytare

En strömbrytare stänger av nätaggregatet när lamporna har varit släckta en stund. WLED-styrenheter och lysdioder drar ström även när de är svarta.

1. Tryck på **Lägg till en strömbrytare** och välj Shelly (Gen 1 eller Gen 2+), Tasmota eller HTTP.
2. Välj vilka grupper den **Matar**.
3. Ställ in **Bryt strömmen när lamporna har varit släckta i**, från 30 sekunder till 24 timmar.
4. Ställ in **Uppvärmning före intoning**, 0 till 30 sekunder: tiden som aggregatet och styrenheterna behöver för att starta.

När lamporna tänds slås strömbrytaren på först. Lysdioderna den matar är mörka tills den har svarat och uppvärmningen är klar, och tonar sedan in på 1 sekund. Om den inte svarar väntar de högst 5 sekunder plus uppvärmningen, om den inte har sagt att den är av.

Strömbrytaren stängs aldrig av under en show, eller inom 60 sekunder efter sin senaste ändring. Ett misslyckat anrop görs om efter 10, 30 och 60 sekunder. Det kan finnas 16 strömbrytare.

> **Varning:** Sätt inte en styrenhet som andra lampor behöver på samma strömbrytare. Datorn som kör Lightshaders och nätverket måste alltid ha ström.

## Strömbudget

En budget håller lysdioderna under vad nätaggregatet klarar. Tryck på **Lägg till en budget**, välj vad den **Omfattar** och ställ in **Gräns** i ampere.

För varje lysdiod räknas strömmen ut så här:

```
(rött + grönt + blått) / (3 × 255)
    × mA vid fullt vitt
    + mA vid svart
```

Om summan är över gränsen dämpas lysdioderna i gruppen i samma bild. Ljuset kommer tillbaka på ungefär en sekund när det finns utrymme igen. Det kan finnas 32 budgetar.

- **Lysdiod, fullt vitt** och **Lysdiod, svart** beror på typen av lysdiod. Mät dem, eller använd databladet.
- Det är en beräkning, inte en mätning, och ersätter inte en säkring.
- Den begränsar bara det Lightshaders skickar. När WLED visar sitt eget ljus gäller gränsen i WLED.

Om filen med utgångarna inte kan läsas används den senaste fungerande kopian. Finns ingen sådan hålls lamporna på ungefär 20 % tills filen är lagad.
