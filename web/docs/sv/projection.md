Projektion lägger video, bilder, kameror och testbilder på väggar och föremål och skickar dem till projektorer. Lightshaders gör inte innehållet till projektionen: det spelar filer och liveingångar, formar dem efter ytorna och byter mellan scener från Live, tidslinjen eller en knapp. Inställningen finns i [Rummet](#setup/projection) › **Projektion** och hör till det öppna projektet. Ett projekt utan projektionsinställning skickar ingenting till en projektor.

Varje projektor får ett projektorfönster: en webbsida som avkodar videon på sin egen dator och ritar den med WebGL2. Servern sparar inställningen och mediefilerna och säger vad som spelas var och när. Den skickar aldrig projektorbilder, så LED-lamporna går som förut.

| | Vad det är | Högst |
|---|---|---|
| Källa | En video eller bild, en kamera, en testbild eller en enfärgad yta | 64 |
| Projektor | Ett projektorfönster som visar ett område av duken | 8 |
| Duk | Den gemensamma bilden som ytorna placeras på, i pixlar | 1 |
| Mappning | En uppsättning ytor, en layout av rummet | 16 |
| Yta | En del av duken som visar en källa, formad efter väggen eller föremålet | 32 per mappning |
| Scen | En mappning med en vald källa för var och en av dess ytor, och en toningstid | 64 |

Arbetsytan har två lägen, som väljs i raden överst: **Ytor** placerar ytorna på duken, **Projektorer** placerar projektorernas områden på duken och rättar varje projektor. Vyerna visar det valda objektets indata till vänster och duken eller projektorns utgång till höger. Ändringar når öppna projektorfönster medan du drar och sparas efter en sekund utan ändring; raden visar **Allt är sparat**. **Ångra** och **Gör om** (Ctrl+Z och Ctrl+Y) stegar genom ändringarna.

## Börja med källorna

Listan **Källor** längst ner rymmer det som kan visas. Lägg till en källa med någon av dess knappar:

- **Video eller bild:** en fil från mediebiblioteket, samma bibliotek som noderna Video och Image använder. **Ladda upp** lägger till en ny fil; en uppladdning räcker för både lysdioderna och projektorerna. **Upprepa** startar om en video när den tar slut.
- **Kamera:** en kamera eller ett inspelningskort, som hittas på enhetens namn. Namnet matchas på datorn som kör projektorfönstret, så en källa kan använda olika kameror på olika datorer. Tomt väljer den första kameran.
- **Mönster:** en testbild som projektorfönstret ritar.
- **Färg:** en enda färg.

En ny källa får namn efter sin fil, sitt mönster eller sin färg, och namnet följer med när det ändras, tills du byter namn på källan. Varje kort visar upplösning, längd och kodek, eller varför källan inte kan spelas.

För att ge en yta en källa: välj ytan och klicka på källan, eller dra källan till ytan i vyn Duk. Det blir ytans inställningskälla: det den visar när ingen scen har valt någon annan.

### Videofiler

Projektorfönstret avkodar video med webbläsaren: H.264 spelas överallt, HEVC, VP9 och AV1 där webbläsaren och grafikkortet klarar dem. Projektorfönstren är ljudlösa.

Uppladdningar behåller originalfilen bredvid de små bildrutorna som lysdioderna använder, så en fil kan vara hur lång som helst upp till 4 GB; gränsen på 180 sekunder gäller bara lysdiodernas bildrutor. Filer som laddades upp innan projektion fanns visar **Bara LED: ladda upp den igen för projektorer**: de saknar original, så en projektor kan inte visa dem.

Ett importerat projekt tar med sin inställning men inte sina filer. En källa vars fil inte finns på servern visar filens namn och **finns inte i serverns mediebibliotek**; pennan på källan öppnar dess inställningar med **Ladda upp** och filens namn, som laddar upp filen och kopplar källan till den.

### Kameror kräver https eller localhost

Webbläsare öppnar bara kameror på en säker sida: `localhost`, eller en https-adress. Ett projektorfönster som öppnats över vanlig http från en annan dator kan inte öppna en kamera; det visar ytans testrutnät med **Kameror kräver https eller localhost** och rapporterar det i listan Projektorer. Videofiler, bilder, mönster och färger fungerar även över http.

Projektorfönstret frågar en gång om lov att använda kameran. Svara på den datorn. Om lov nekades visar ytan **Kameran är blockerad i den här webbläsaren**: tillåt kameran för serverns adress i webbläsarens webbplatsinställningar och ladda om fönstret.

Editorn öppnar inga kameror. Den visar beskärningen på en platshållare; beskärningen gäller kamerans bild i projektorfönstren.

### TouchDesigner, NDI och Spout

Lightshaders läser inte NDI eller Spout själv för projektion. En kamerabrygga gör om dem till en kamera, som en kamerakälla sedan väljer på namnet:

- **NDI Webcam** (NDI Tools) visar en NDI-källa, till exempel TouchDesigners NDI Out TOP, som en webbkamera.
- **SpoutCam** visar en Spout-sändare, till exempel TouchDesigners Syphon Spout Out TOP, som en webbkamera på samma dator.

Ange bryggans enhetsnamn, till exempel **NDI Webcam Video 1** eller **SpoutCam**, som kamerans namn.

> **Obs:** En kamera som är urkopplad, en kodek som webbläsaren inte kan spela och en mediefil som har tagits bort visar alla testrutnätet med en rad text i fönstret, aldrig en svart eller frusen bild.

## Projektorer och duken

Byt till **Projektorer**. Duken är en enda bild, till exempel 3456 × 1080 för två projektorer på 1920 × 1080 bredvid varandra med 20 % överlapp, och varje projektor visar ett område av den.

1. Ställ in dukens **Bredd (px)** och **Höjd (px)** i inspektören.
2. Tryck på **Lägg till en projektor** och ställ in dess **Upplösning** till projektorns, till exempel 1920 × 1080.
3. Dra projektorns område på duken, eller skriv in det under **Område på duken**. Ett område med ett annat bildförhållande än projektorn sträcker ut bilden, och listan Projektorer markerar det. **Anpassa områdena till projektorerna** behåller varje områdes höjd och ställer in bredden; projektorer i en rad överlappar med **Överlapp (%)** under Dela, så som Dela lägger dem, och dukens bredd följer dem.
4. Tryck på **Öppna projektorfönstret**, flytta fönstret till projektorn och sätt det i helskärm (se nästa avsnitt).

**Dela duken mellan projektorer** gör steg 1 till 3 för en rad projektorer: ange antalet **Projektorer** och **Överlapp (%)** och tryck på **Dela**. Duken blir lika hög som den första projektorn (H). För projektorer med samma upplösning B × H blir den N × B − (N − 1) × överlapp × B bred. Två projektorer på 1920 × 1080 med 20 % ger 2 × 1920 − 0,2 × 1920 = 3456, alltså 3456 × 1080. Områdena läggs sida vid sida, vart och ett H högt och så brett som den egna projektorns bildförhållande ger, och vart och ett överlappar det före med överlapp × sin bredd. Med projektorer med samma upplösning är varje område exakt lika stort som sin projektor; en projektor på 1280 × 800 bredvid en på 1920 × 1080 får ett område på 1728 × 1080. Projektorer som saknas läggs till med den första projektorns upplösning, och kantblandningen över varje överlapp ställs in automatiskt. **Ångra** tar tillbaka det.

**Utgångsförvrängning** rättar en projektor efter allt annat: dess keystone, eller en böjd duk. Utgångsmasker döljer en del av en projektor, till exempel ljus som faller på en dörrkarm.

### Projektorfönstret

Projektorfönstret visar bara bilden: svart där ingen yta finns, och ingen muspekare efter 2 sekunder. En tangent eller ett klick visar en liten rad med projektorns namn, fönstrets läge, **Helskärm** och **Välj skärm**.

- **Välj skärm** listar datorns skärmar med namn och öppnar helskärm på den du väljer. Den använder webbläsarens Window Management API, som Chrome och Edge har. Valet sparas per projektor i den webbläsaren.
- **Utan det API:et** (Firefox, Safari): dra fönstret till projektorn och tryck på F.
- **Flera fönster** kan visa samma projektor, till exempel en förhandsvisning på en andra skärm.

Listan Projektorer visar varje projektors öppna fönster med storlek, skärm, bildfrekvens och klockans förskjutning. Den säger till när ett fönsters storlek skiljer sig från projektorns upplösning, och när ett fönster är dolt: minimerat eller bakom en annan flik, där webbläsaren saktar ner det. Ett fönster som slutar rapportera tas bort efter 6 sekunder, och en rad säger vilken projektors fönster som stängdes, är dolt eller tappade anslutningen.

Ett fönster läser in inställningen och vad som spelas av sig självt: efter en omladdning, eller när det stängts och öppnats igen, visar det svart och sedan den aktuella bilden inom 2 sekunder.

### En annan dator

Varje dator som når Lightshaders-servern kan köra ett projektorfönster: Lightshaders-datorn med en projektor på sin andra utgång, eller en dator vid projektorn. Öppna fönstrets adress på den datorn; **Kopiera kioskkommandot** lägger den i kommandot nedan. Projektorfönster läser bara, så de fungerar även från datorer som inte kan ändra inställningen. Kameror på en annan dator kräver https (se ovan).

### Kioskkommandot

**Kopiera kioskkommandot** på en projektor kopierar ett kommando som öppnar den projektorns fönster i Edges kioskläge, i helskärm utan rad:

`start "" msedge --kiosk "<fönstrets adress>" --edge-kiosk-type=fullscreen --user-data-dir="%LOCALAPPDATA%\Lightshaders\kiosk-<projektorns id>" --autoplay-policy=no-user-gesture-required --window-position=<vänster>,<topp>`

- `--user-data-dir` ger varje projektor en egen Edge-profilmapp. Edge skickar en andra start med samma profil till fönstret som redan är öppet, så två projektorer på en dator kräver två mappar.
- `--autoplay-policy=no-user-gesture-required` stänger av Edges regler för automatisk uppspelning i den profilen. Fönstren spelar videor utan ljud, vilket Edge redan tillåter utan klick; flaggan är en säkerhet så att ingen sådan regel kan hålla tillbaka en video på en projektor som ingen står vid.
- `--window-position` är projektorskärmens övre vänstra hörn. Ett projektorfönster rapporterar positionen för skärmen det visas på, och kommandot använder den senast rapporterade positionen; till exempel `1920,0` för en skärm till höger om en huvudskärm som är 1920 pixlar bred. Innan något fönster har rapporterat en position använder kommandot `0,0` (huvudskärmen) och säger det: öppna fönstret på projektorns skärm en gång, eller ändra siffrorna.

Var det körs:

- **Kommandotolken (cmd):** klistra in kommandot som det är. `start ""` hittar Edge, som inte finns i PATH, och cmd fyller i `%LOCALAPPDATA%`. PowerShell gör inget av det, så använd cmd.
- **Win+R eller en genväg:** använd kommandot utan `start ""`: `msedge --kiosk …`. Rutan Kör (Win+R) och en genvägs **Mål** hittar också Edge och fyller i `%LOCALAPPDATA%`.
- **Efter en omstart:** en genväg med det målet i Windows mapp Autostart (Win+R, `shell:startup`) tar tillbaka projektorn i helskärm; en genväg per projektor.

## Ytor

Byt till **Ytor**. En mappnings ytor listas till vänster; **Lägg till en yta** lägger till en. Vyn Duk visar alla med sina källor; vyn Indata visar den valda ytans källa med dess beskärning.

- **Fyrhörning:** fyra hörn. Bilden läggs på den fyrsidiga formen med en perspektivtransform, så raka linjer i källan förblir raka. Använd den för plana väggar, skärmar och lådor.
- **Rutnät:** upp till 16 × 16 rutor av punkter, med mjuka kurvor mellan dem. Använd det för böjda ytor. Ett rutnät som görs av en fyrhörning börjar som samma bild; tillbaka till fyrhörning behåller de fyra hörnen.
- **Beskärning:** den fyrsidiga del av källan som ytan visar, inställd i vyn Indata.
- **Masker:** upp till 8 polygoner med upp till 64 punkter var som döljer en del av en yta, för en dörr, ett fönster eller ett föremål framför väggen. **Visa bara innanför** behåller bara det som är innanför polygonen. Dubbelklicka på en maskkant för att lägga till en punkt.
- **Opacitet** och **Synlig** per yta. En yta längre ner i listan ritas över dem ovanför.

Dra i ett handtag, eller dra inuti markeringen för att flytta hela. Ett handtag fäster mot hörn och kanter på andra ytor i närheten, så två ytor kan dela en kant utan glipa; Alt drar utan fästning. Med en vy i fokus stegar [ och ] mellan handtagen, piltangenterna flyttar det fokuserade 1 pixel och Skift+pil 10, och dess läge kan skrivas in under **Handtag** i inspektören.

## Kantblandning

Två projektorer som överlappar lyser upp överlappet två gånger. Kantblandning tonar ut var och en över överlappet, så att överlappet blir lika ljust som resten.

1. Rikta projektorerna så att de överlappar med 10 till 25 % av sin bredd, och ställ in samma överlapp på duken med **Dela**.
2. Med **Automatisk från överlappen** på tonar varje projektor ut över de delar av sitt område som ett annat område täcker. Vyn Utgång visar varje blandning med en streckad linje.
3. För att ställa in en sida för hand, skriv dess bredd under **Vänster (px)**, **Höger (px)**, **Överkant (px)** eller **Nederkant (px)**, eller dra blandningens handtag i vyn Utgång. 0 behåller den sidan automatisk. Med den automatiska blandningen av används bredderna som de är.
4. Visa testbilden **Blandningskontroll** och justera **Gamma** tills överlappet är lika ljust som resten. Blandningen räknas i linjärt ljus; 2,2 passar de flesta projektorer.

Svart är aldrig helt svart på en projektor, så överlappet mellan två projektorer blir lite ljusare i en mörk bild.

## Mappningar och scener

En mappning är en layout av ytor: flikarna överst i arbetsytan byter mellan dem, och **Lägg till en mappning**, **Duplicera mappningen** och **Ta bort mappningen** hanterar dem. Två mappningar kan täcka samma vägg på olika sätt, till exempel en bred yta och tre separata paneler.

En scen sparar en mappning och en källa för var och en av dess ytor:

1. Ge varje yta den källa den ska visa.
2. Tryck på **Spara som scen** under **Scener**. Scenen tar den valda mappningen och ytornas nuvarande källor.
3. Pennan på en scen ställer in dess namn, dess **Toning (s)** och, per yta, inställningskällan, en annan källa eller **Svart**.

Ett tryck på en scen visar den i projektorfönstren och tonar över från det som visades förut under scenens toningstid; en scen i en annan mappning tonar över mellan de två mappningarna. **Svart** tonar alla ytor till svart och **Grundbild** går tillbaka till den aktiva mappningen med sina inställningskällor, båda under tiden i toningsfältet. **Visa den här mappningen** i raden visar mappningen som ändras, med sina inställningskällor.

Efter en omstart av Lightshaders visar projektorfönstren den aktiva mappningen med sina inställningskällor.

### Testbilder

Välj ett mönster i raden och tryck på **Testbild** för att visa det på alla projektorer i stället för innehållet, för att rikta in dem. En rad säger vilken testbild som är på; **Tillbaka till innehållet** tar bort den. **Testbild bara på den här projektorn** i en projektors inspektör visar den på en projektor.

| Mönster | Visar |
|---|---|
| Rutnät | Ett rutnät över duken med varje ytas formningspunkter, för att kontrollera skärpa och inriktning |
| Färgstaplar | Färgstaplar |
| Blandningskontroll | Var projektorerna överlappar, för att ställa in kantblandningen |
| Nummer | Namnet på varje projektor och yta |
| Synk | En bildräknare från serverns klocka, för att jämföra två fönster |

Mönstren ritas på duken, så ett rutnät löper vidare över två blandade projektorer.

## Live, tidslinjen och kontroller

En scen kan tas fram från tre ställen utöver arbetsytan. Med projektets [Lugnt](#docs/calm/with-calm-off) på tonas varje ändring över minst 0,5 sekunder, även en toning på 0.

Medan en show spelar sitt projektionsspår styr showen projektionen: scenknapparna, Svart och Grundbild säger då **Showen styr projektionen nu. Stoppa den för att ändra vad som visas.** När showen stoppar går projektionen tillbaka till det som visades förut.

### Panelen Projektion i Live

[Live](#live) visar en panel **Projektion** för ett projekt med projektionsinställning: scenerna som knappar, med **Visas** på den aktuella, **Svart**, **Grundbild** och fältet **Toning för Svart / Grundbild (s)**. Scener tonas över sin egen tid; Svart och Grundbild använder fältet.

### Projektionsspåret på tidslinjen

En show kan ha ett projektionsspår. Lägg till det med **Projektionsspår** i [tidslinjen](#timeline); det kräver en sparad scen. Dess klipp är scener, med samma start, längd och toningar som effektklipp.

- Ett klipps videotid är showens tid minus klippets start, plus dess **In-punkt (s)**. Att starta showen mitt i, skrubba, GO, håll och [tidskod](#docs/timeline/follow-timecode) flyttar videon med showen.
- Klipp som överlappar tonar över. Klipp som möts tonar också över: toningen slutar där nästa klipp börjar, utan svart emellan.
- Ett glapp mellan klipp är svart. Ett håll i början av ett klipp visar det klippet.
- Videor i nästa klipp läses in och pausas vid sin start innan de behövs, så en cue startar dem utan en svart bildruta.

**Förhandsvisning** styr också projektets projektorfönster, medan lysdioderna stannar i 3D-förhandsvisningen. En show med video kan byggas och provas så utan att ta lamporna. När förhandsvisningen stoppar går projektionen tillbaka till det som visades förut.

### Knappar: projektionsåtgärderna

I [Ingångar](#inputs) kan en knapp ha en av fyra projektionsåtgärder:

| Åtgärd | Gör |
|---|---|
| Tar fram en projektionsscen | Visar scenen med dess toning |
| Stegar till nästa projektionsscen | Visar scenen efter den som visas, och den första efter den sista |
| Tonar projektionen till svart | Alla ytor till svart, med en toning |
| Visar en källa på en yta | Byter en yta, eller alla, till en källa eller Svart, med en toning |

Knappen kan vara en MIDI-ton, en OSC-adress, en DMX-kanal, en knapp på skärmen eller en handgest. En knapp på skärmen lyser medan dess scen eller källa visas. Som alla åtgärder fungerar de bara medan projektet är på lamporna; Natt håller inte tillbaka dem.

## Synk

Varje projektorfönster spelar mot serverns klocka, så två fönster vid samma kant visar samma bildruta.

- Ett fönster mäter sin förskjutning mot servern med fem rundresor till `/api/time` och behåller den med kortast rundresa, och mäter igen med jämna mellanrum. Listan Projektorer visar förskjutningen som **klocka**.
- Varje scens video har en starttid i servertid; ett fönster räknar ut videons läge från den.
- En video som glider rättas genom att uppspelningshastigheten ändras lite. Över 150 ms hoppar den.
- Målet är högst 20 ms mellan två fönster, en bildruta vid 50 bildrutor per sekund.

För att kontrollera två fönster, visa mönstret **Synk** på båda och jämför bildräknarna, till exempel med en mobilkamera.

## På en mobil

Att passa in ytor kräver en större skärm. På en mobil visar arbetsytan scenerna, Svart och Grundbild först, sedan källorna och listorna, utan vyerna och deras handtag.
