Ingångar gör reglage, knappar, MIDI-kontroller och händer framför en kamera till värden som effekter kan använda, och till åtgärder som GO i en show. Ingångar hör till det öppna projektet och fungerar bara från samma nätverk som Lightshaders.

## Gör en kontroll

1. Öppna [Ingångar](#inputs) och tryck på **Ny kontroll**.
2. Välj **Reglage** (ett värde från 0 till 100 %) eller **Knapp** och ge den ett namn.
3. Tryck på **Lär in** och rör reglaget eller tryck på knappen som ska styra den, inom 30 sekunder. Det kan vara på en MIDI-kontroller, **Kontrollpanel på skärmen** (8 reglage och 8 paddar), eller OSC och DMX från annan utrustning ([OSC och DMX](#docs/inputs/osc-and-dmx)). Inlärningen sparas direkt, och trycket du lär in med utlöser ingenting.
4. Välj vad den gör och tryck på **Spara kontrollerna**.

Ett projekt har högst 64 kontroller. **Koppla loss** skiljer en kontroll från sitt reglage eller sin knapp.

## Vad en kontroll kan göra

| Åtgärd | För |
|---|---|
| Används bara i effekter | Reglage och knappar |
| Ställer ljusstyrkan | Reglage |
| Spelar en effekt | Knappar |
| Slår av och på Lugnt | Knappar |
| Blixtrar en färg medan den hålls, bara med Lugnt av | Knappar |
| Stegar showen framåt (GO), stegar den bakåt, stoppar den | Knappar |
| Trycker fram tempot, halverar det, dubblar det, lyssnar på mikrofonen igen | Knappar ([Tap-tempo](#docs/live/tap-tempo)) |
| Väljer en effekt (upp till 16), ställer nivån på ett lager | Reglage ([OSC och DMX](#docs/inputs/osc-and-dmx)) |
| Tar fram en projektionsscen, stegar till nästa, tonar projektionen till svart, visar en källa på en yta | Knappar ([Projektion](#docs/projection/buttons-the-projection-actions)) |

Åtgärderna fungerar bara för projektet som är på lamporna, och inte på natten, utom projektionsåtgärderna och att trycka fram tempot.

## Använd en kontroll i en effekt

Lägg till en **Control**-nod i nodstudion och välj kontrollen. Effekter får ett utjämnat värde: ett reglage tar minst 0,15 sekunder från ände till ände, och en knapp 0,2 sekunder att stiga eller falla, så att inget hoppar. Ett kort tryck ger ändå en hel, mjuk puls. Med projektets [Lugnt](#docs/calm/with-calm-off) av kommer värdena fram som de är, utan utjämning.

| Utgång | Värde |
|---|---|
| `value` | Det utjämnade värdet, 0 till 1 |
| `pressed` | Stiger till 1 medan en knapp hålls inne, eller medan ett reglage är över hälften |
| `raw` | Värdet utan utjämning |

Noden **MIDI In** läser ett MIDI-meddelande direkt, utan kontroll. Använd en kontroll när effekten ska fungera med olika utrustning, för den kan läras in på nytt.

## MIDI-kontroller

- Anslut MIDI-kontrollern till datorn som kör Lightshaders och slå på den under **MIDI** i Ingångar. Nya enheter är av tills dess.
- Vilka enheter som är på sparas för datorn, inte för projektet.
- En MIDI-kontroller som dras ur och sätts i igen återansluts efter sitt namn.

Lampor och motorreglage på MIDI-kontrollern ställs in i [Utgångar](#docs/outputs/midi).

### Bilder av MIDI-kontrollerna

Under **Kontroller** i Ingångar visas varje MIDI-enhet som är på, under listan med kontroller.

- Enheter med en känd profil ritas med sina paddar, knappar, reglage och vred. Varje kontroll visar namnet på kontrollen som är kopplad till den och lyser upp medan den rörs eller hålls inne.
- Välj en kontroll i bilden (klicka på den, eller använd piltangenterna och Enter) och välj sedan en kontroll under **Kopplad till**, eller en ny kontroll som får dess namn. **Spara kontrollerna** sparar kopplingen.
- På en pad med lampor får en knapp två färger: **Färg när på** och **Färg när av**. Padden visar sin närmaste fasta färg, och **visas som** anger vilken. Padfärgerna skickas till paddarna medan MIDI-kontrollerns utgång är på under [Utgångar](#outputs/midi) och **Återkoppling till MIDI-kontroller** är på. Ett reglage som är kopplat till en pad med lampor visar färgen för på från halvvägs upp.
- En profil märkt **Obekräftad** har nummer som tillverkarens dokument inte bekräftar; dess anteckning säger vilka. En kontroll med okänt nummer ritas streckad: rör den, så syns dess meddelande under **Andra meddelanden**, där det kan kopplas.
- En enhet utan profil listar meddelandena den har skickat. Rör en kontroll på enheten för att lägga till den.
- Launchpad Mini mk3 och Launchpad X växlar till Programmer-läget, och APC40 mkII till sitt läge Alternate Ableton Live, medan deras utgång och **Återkoppling till MIDI-kontroller** är på. När någon av dem slås av, eller Lightshaders stannar, släcks paddarna och kontrollern växlas tillbaka (Launchpad: Live-läget; APC40 mkII: Generic-läget). Inget sparas i enheten.
- En andra likadan MIDI-kontroller (Windows kallar den "2- APC mini mk2") får samma profil och en egen bild.
- Paddarna heter som tillverkarens rutnät märker dem, eller efter sitt notnummer oförändrat ("Pad 56" är not 56).

Profiler finns för Akai APC mini, APC mini mk2, APC40 mkII, APC Key 25 mk2, LPD8 mk2, MPD218, MPD226 och MPK mini mk3, Novation Launchpad Mini mk3 och Launchpad X, och Korg nanoKONTROL2 och nanoPAD2. MPD- och MPK-profilerna beskriver fabriksinställningen. LPD8 mk2:s nummer ställs in i Akais editor, så dess kontroller kopplas från **Andra meddelanden**, och dess padfärger förblir som editorn ställde in dem.

## OSC och DMX

Annan utrustning kan styra ett projekt över nätverket: OSC från TouchDesigner, QLab eller en surfplatteapp, och DMX över Art-Net eller sACN från ett ljusbord eller ett DMX-program. Ställ in det under **OSC och DMX** i [Ingångar](#inputs/network).

> **Varning:** På WiFi: ställ avsändarens Art-Net- eller sACN-utgång på unicast, till adressen på datorn som kör Lightshaders. Broadcast och multicast fyller ett WiFi-nät, och WLED-styrenheter på det kan frysa ([Ljuset har fryst eller rycker](#docs/troubleshooting/the-lights-have-frozen-or-are-jerky)). På ett trådat nätverk går multicast-sACN bra. Ingångar visar samma notis medan Art-Net eller sACN är på.

### Slå på en ingång

1. Öppna projektet och gå till **OSC och DMX** i Ingångar.
2. Slå på **OSC** (välj UDP-port, 9000 om den inte ändrats), **Art-Net** (UDP 6454) eller **sACN** (UDP 5568, med universumen att lyssna på, upp till 16).
3. Tryck på **Spara ingångar**.

Varje ingång är av tills den slås på, och bara projektet på lamporna lyssnar. Paket tas bara emot från datorn själv och från privata adresser (de som börjar med 10., 172.16. till 172.31., 192.168. eller 169.254.); allt annat räknas som avvisat. Varje ingång visar om den lyssnar, varför inte (till exempel en port som ett annat program redan använder: den provas igen med några sekunders mellanrum), hur många paket som kom, hur många som var felaktiga och vem som skickade det senaste. Delen visar också de 20 senaste OSC-meddelandena, den senaste Art-Net-tidkoden och sACN-källorna.

Art-Net tar emot universum 0 till 32767 när den är på; sACN tar bara emot universumen i listan. När en kontroll är kopplad till ett universum som ingen ingång tar emot säger Ingångar det, vid kontrollen och under OSC och DMX, där en knapp slår på sACN med universumet tillagt och sparar ingångarna direkt.

### Koppla en kontroll till OSC eller DMX

- **Lär in** tar också OSC och DMX: tryck på den och rör sedan reglaget i TouchDesigner eller på ljusbordet. En DMX-kanal tas när den rört sig minst 8 steg.
- **OSC eller DMX…** bredvid en kontroll skriver in kopplingen i stället: en OSC-adress som /td/fader1, eller ett DMX-universum och en kanal (1 till 512). **Koppla** ändrar utkastet; **Spara kontrollerna** sparar det.
- Ett OSC-värde från 0 till 1 används som det är; true och false är 1 och 0. Ett DMX-värde delas med 255. En knapp räknas som nedtryckt över 50 %.
- Art-Net numrerar universum från 0, sACN från 1. En DMX-koppling tar sitt universum från vilken som helst av dem. Många ljusbord räknar från 1 på sina egna skärmar: ljusbordets universum 1 är då Art-Net-universum 0.
- När ett ljusbord dyker upp ställer det första värdet på varje kanal kontrollen. Nivåer (ljusstyrka, lagernivåer) tar det värdet; knappar, GO, Bakåt, Stoppa och effektvalet gör inget på det, så att inget startar eller stannar av sig självt. Detsamma gäller efter 10 sekunder utan paket.
- Varje kontroll visar sitt **senaste värde**, varifrån det kom och hur länge sedan.

Två åtgärder finns för reglage som styrs så här:

| Åtgärd | Vad den gör |
|---|---|
| Väljer en effekt (upp till 16) | Omfånget delas i 16 lika steg, en effekt var (tabellen nedan). På 0 står effekten kvar. Effekten spelas när reglaget har stått still i 0,15 sekunder |
| Ställer nivån på ett lager | Nivån på lager 1 till 8, räknat uppifrån som Live listar dem |

Stegen i **Väljer en effekt**, med varje stegs DMX-värden och reglagets nivå mitt i steget (för OSC):

| Effekt | DMX | Nivå mitt i steget |
|---|---|---|
| 1 | 1–16 | 3,3 % |
| 2 | 17–32 | 9,6 % |
| 3 | 33–48 | 15,9 % |
| 4 | 49–64 | 22,2 % |
| 5 | 65–80 | 28,4 % |
| 6 | 81–96 | 34,7 % |
| 7 | 97–112 | 41,0 % |
| 8 | 113–128 | 47,3 % |
| 9 | 129–144 | 53,5 % |
| 10 | 145–160 | 59,8 % |
| 11 | 161–176 | 66,1 % |
| 12 | 177–192 | 72,4 % |
| 13 | 193–208 | 78,6 % |
| 14 | 209–224 | 84,9 % |
| 15 | 225–240 | 91,2 % |
| 16 | 241–255 | 97,3 % |

### Fasta OSC-adresser

De här fungerar utan kontroll, under /lightshaders/ och, likadant, under /roomlights/. De följer samma regler som webbplatsen: på natten ändrar de inte lamporna.

| Adress | Värde | Vad den gör |
|---|---|---|
| /lightshaders/brightness | 0 till 1 | Ljusstyrkan |
| /lightshaders/calm | 1 eller 0 | Lugnt på eller av |
| /lightshaders/play | ett effekt-id | Spelar effekten (inget när den redan spelas) |
| /lightshaders/show/go, /show/back, /show/stop | inget, eller 1 och sedan 0 | GO, Bakåt och Stoppa i showen som spelas. Utan värde gör varje meddelande något; med ett tal gör det något när värdet stiger till 0,5 eller mer, så att en knapp som släpps (0) inte gör något |
| /lightshaders/layer/1/level | 0 till 1 | Nivån på lager 1 (upp till 8) |
| /lightshaders/control/ och en kontrolls id | 0 till 1 | Flyttar den kontrollen, som om dess reglage rördes |

En flod av meddelanden glesas ut: för varje slags åtgärd körs bara den senaste, högst fyra gånger i sekunden. Varje ingång har också en gräns som skyddar bildfrekvensen: 20 000 OSC-meddelanden i sekunden för OSC, och 5 000 paket i sekunden från universum som kontroller använder för Art-Net och för sACN (andra universum kostar inget, och tidkod går alltid igenom). Korta toppar över gränsen går igenom. Över gränsen behålls bara det senaste värdet för varje OSC-adress och varje universum, och det lämnas vidare så snart ingången är under gränsen igen, så att värden kommer sent men slutar rätt; Ingångar räknar de ersatta som sammanslagna. Långt över gränsen släpps OSC-paket olästa och räknas som släppta. Eftersom bara det senaste värdet per adress behålls kan ett knapptryck som skickas som 1 och sedan 0 över gränsen komma fram som bara 0, och trycket går förlorat; skicka knapptryck under gränsen eller utan värde.

### TouchDesigner

- **OSC**: lägg till en **OSC Out CHOP**, ställ **Network Address** på adressen till datorn som kör Lightshaders och **Network Port** på porten under OSC (9000). Varje kanal skickas med sitt namn som adress: döp kanalerna som td/fader1 (en **Rename CHOP** gör det); TouchDesigner skickar den som /td/fader1. **Senaste OSC-meddelanden** under OSC och DMX visar vad som kommer fram. En adress som kommer utan sitt inledande / tas emot med ett / framför. Håll värdena mellan 0 och 1 (en **Math CHOP** med From Range och To Range gör det). Koppla varje kontroll med Lär in eller skriv in adressen.
- **DMX**: lägg till en **DMX Out CHOP** och ställ **Interface** på Art-Net eller sACN, adressen på datorns adress (unicast), och **Net**, **Subnet** och **Universe** på universumet som ska skickas. Art-Net-universum 0 är Net 0, Subnet 0, Universe 0; sACN-universum 1 är Net 0, Subnet 0, Universe 1. Kanalvärdena går från 0 till 255; den första CHOP-kanalen är DMX-kanal 1.
- Art-Net-tidkod (OpTimeCode, till exempel från en mediaserver eller en tidkodsomvandlare) läses också och visas under **Art-Net-tidkod**.

### Ett ljusbord: ljusbordspatchen

**Lägg till ljusbordspatchen** under OSC och DMX gör 13 kontroller på 13 kanaler i rad, med början på det angivna universumet och den första kanalen. Patcha en armatur med 13 kanaler på samma adress på ljusbordet, gjord så här:

- kanal 1 och 3 till 10 är intensitetskanaler (dimmer);
- kanal 2 och 11 till 13 är kanaler utan intensitet: LTP, hoppar utan toning och skalas inte av grand master.

En generisk dimmer fungerar inte här: grand master skulle skala ner GO under tröskeln, och en toning på kanal 2 skulle svepa genom effekterna. För QLC+ laddar länken **Armaturdefinition för QLC+ (.qxf)** under Ljusbordspatch i [Ingångar](#inputs/network) ner en färdig definition; slå i QLC+ också av **Can fade** för kanal 2 och 11 till 13 (Fixtures, Channels configuration).

| Kanal | Styr |
|---|---|
| 1 | Intensitet (ljusstyrkan) |
| 2 | Effekt: projektets 16 första effekter, 16 DMX-steg var; 0 = ingen ändring |
| 3 till 10 | Nivåerna på lager 1 till 8 |
| 11 | GO |
| 12 | Bakåt |
| 13 | Stoppa |

GO, Bakåt och Stoppa utlöses när deras kanal går över 50 %, en gång per tryck: lägg dem på flash-knappar. Kontrollerna är vanliga kontroller: byt namn, välj andra effekter för effektkanalen eller ta bort det som inte behövs, och tryck på **Spara kontrollerna**. Ett projekt har högst 64 kontroller, så patchen behöver 13 lediga platser.

### Bra att veta

- På WiFi: skicka Art-Net och sACN som unicast till datorn som kör Lightshaders, aldrig som broadcast eller multicast: det fyller WiFi-nätet, och WLED-styrenheter på det kan frysa ([Ljuset har fryst eller rycker](#docs/troubleshooting/the-lights-have-frozen-or-are-jerky)).
- sACN:s port 5568 delas med andra program på samma dator. Ett sACN-paket som unicast når bara ett av dem, så när ett annat program också lyssnar på sACN kan Lightshaders se ingenting. Ingångar säger då att inga sACN-paket har kommit än.
- Lightshaders egen Art-Net-utgång skickar direkt till varje styrenhets adress (unicast), så den kommer inte tillbaka in som ingång. En Art-Net-utgång riktad mot den här datorns egen adress kommer däremot tillbaka in. Den egna sACN-utgången känns igen och hoppas över.
- Art-Nets gamla adressering 2.x.x.x är inte en privat adress, så de paketen avvisas. Ge ljusbordet och datorn adresser på ditt lokala nätverk (192.168.x.x) eller ett 10.x.x.x-nätverk.
- Med flera sACN-källor på samma universum vinner den med högst prioritet; vid lika prioritet tar varje kanal den högsta nivån bland dem. En källa som slutar sända tas bort efter 2,5 sekunder.
- Bara universumen som en kontroll använder läses, utom under inlärning.
- Ett importerat projekt har alla nätverksingångar avslagna; slå på dem igen på den här datorn.

## Händer och en kamera

En webbkamera gör händer till värden för kontroller och effekter. Spårningen körs i webbläsaren som har kameran, med Googles MediaPipe på den datorns grafikkort (eller processor). Webbläsaren skickar några tal per hand till Lightshaders, ungefär 30 gånger per sekund: position, storlek, nyp, öppenhet, vridning och gestens namn. Bilden stannar i webbläsaren och skickas eller sparas aldrig. MediaPipe skickar inget till Google: dess bibliotek skulle skicka användningsstatistik till Google varje minut, och Lightshaders nekar de anropen i webbläsaren. Ställ in det under **Kamera** i [Ingångar](#inputs/camera).

### Slå på kameran

1. Öppna projektet och gå till **Kamera** i Ingångar.
2. Välj kamera och upplösning (640 × 480 om inget annat väljs), och tryck på **Slå på kameran**. Webbläsaren frågar om lov första gången.
3. Bilden visar händerna som hittats, och **Händerna nu** deras värden.

- Webbläsare ger bara en säker sida tillgång till en kamera. I dag är det datorn som kör Lightshaders, med Lightshaders öppnat som localhost, eller en enhet som öppnar Lightshaders över https. På en vanlig http-adress på nätverket går kameran inte att slå på: Kamera säger det, och den simulerade handen fungerar ändå.
- En kamera per projekt åt gången. En kamera som slås på någon annanstans tar över, och den första säger vilken enhet som tog över och vilken knapp som tar tillbaka den.
- Kameran är av tills den slås på. Den stängs av när du lämnar Ingångar, och medan fliken är dold: webbläsare saktar ner dolda flikar, så håll fliken öppen och framme. När fliken visas igen medan Kamera är öppen startar den igen, om inte en annan enhet har tagit projektets kamera under tiden. Appfönstret räknas som öppet medan det syns.
- Statusraden visar kamerans bildfrekvens och spårningstiden per bild. Över 50 ms per bild: välj en lägre upplösning.
- Händerna går till projektet som är öppet. De styr lamporna medan det projektet är på lamporna.

### Värdena

| Värde | Omfång |
|---|---|
| I sidled (x) | 0 till vänster i bilden till 1 till höger, som i en spegel: flyttar du handen åt höger flyttas den åt höger |
| Höjd (y) | 0 överst i bilden till 1 nederst |
| Avstånd (size) | Handflatans längd i bilden: 1 när den fyller 40 % av bildens höjd (ungefär 30 cm från en webbkamera), 0,5 på dubbla avståndet |
| Nyp | 0 med tumme och pekfinger isär, 1 när topparna möts. Mäts mot handflatans storlek, så avståndet ändrar det inte. En knuten näve läses som 0 |
| Öppen | 0 för en knuten näve, 1 för en platt hand, från hur långt fingertopparna är från handflatan |
| Vridning (angle) | −1 lutad 90° åt vänster, 0 upprätt, 1 lutad 90° åt höger. Vriden längre stannar den på −1 eller 1 på den sida handen vreds åt |
| Gest | Öppen hand, knuten näve, pekar uppåt, tummen upp, tummen ner, V-tecken, ”I love you”, en inlärd gest, eller ingen. En gest räknas från poängen 0,6 och stannar tills poängen sjunker under 0,45, så att den inte fladdrar vid gränsen |

Varje hand rapporteras också som vänster eller höger hand. Upp till två händer spåras. När en inlärd gest stämmer skickas den som gesten, och den inbyggda igenkänningens gest skickas bredvid.

**Händerna nu** listar också kontrollerna som är kopplade till en gest, med vad var och en gör, hur länge gesten har hållits och om den är nedtryckt eller vilar. Det räknas fram ur händerna i den här webbläsaren med samma regler som kontrollerna. Innan kameran är på listas de inbyggda gesterna.

### Koppla en kontroll till en hand

**Hand…** bredvid en kontroll öppnar dess handkoppling:

- **Värde**: ett av värdena ovan, **gest** eller **nyp som klick**.
- **Hand**: valfri hand, vänster hand eller höger hand.
- Ett värde fungerar som ett reglage över sitt omfång (**Från %** till **Till %**), till exempel nyp 20–90 % för hela reglaget. Vridningen går från −90° (0 %) till 90° (100 %). Reglaget behåller sitt värde när handen försvinner.
- En gest fungerar som en knapp: nedtryckt när den har hållits stilla i **Håll**-tiden (0,4 sekunder om inget annat anges), släppt när den slutar, och sedan väntar den **Vila**-tiden (1 sekund) innan den kan tryckas igen. En hand som rör sig mer än en tiondel av bilden under hålltiden börjar om den. **Nyp som klick** är ett nyp över 80 % som används på samma sätt, och släpps under 60 %.
- En kontroll kopplad till en inbyggd gest reagerar på den även medan en inlärd gest stämmer med samma ställning; en kontroll kopplad till en inlärd gest reagerar bara på den.
- Tummen upp är standardgesten. En öppen hand och en knuten näve uppstår också av misstag (när man sträcker sig efter något eller kliar sig i huvudet): styr hellre värden som Öppen med dem, och använd de andra gesterna för knappar som GO.
- **Lär in från handen** pågår i 15 sekunder och följer handen som valts under **Hand**. Den använder den här webbläsarens kamera när den är på, annars projektets kamera på en annan enhet. Formuläret visar den aktuella kandidaten.
  - För en knapp: håll gesten, eller nyp och håll. Den första halva sekunden efter att en hand syns hoppas över. En gest som hålls i 0,6 sekunder, eller ett nyp som hålls i 0,4 sekunder, räknas, och den som hållits längst kopplas: när någon har hållits i 1,5 sekunder, 1 sekund efter att en som räknas släppts utan att någon gest hållits sedan, eller när handen lämnar bilden. En gest som görs medan handen kommer upp tas alltså inte i stället för en längre som följer efter den.
  - För ett reglage: rör den första handen som syns så som den ska styra kontrollen, över hela omfånget, och håll sedan still. Inspelningen börjar när handen börjar röra sig. Värdet som rörde sig över minst en fjärdedel av sitt omfång (vridning: 30°), och tydligt mer än de andra (1,4 gånger), kopplas när handen har hållits still i en halv sekund eller lämnat bilden. Omfånget är där det rörde sig, utan de yttersta 5 % av avläsningarna i varje ände, avrundat till 5 %.
- **Koppla** och inlärningen ändrar utkastet; **Spara kontrollerna** sparar det.

Med projektets Lugnt på jämnas handvärden ut som andra kontroller, och en gest kan inte blixtra.

### Inlärda gester

Ett projekt har upp till 12 egna gester. Under **Inlärda gester** i Kamera: ge gesten ett namn och tryck på **Spela in en gest**, och håll sedan ställningen: efter 2 sekunder att göra sig redo spelas ungefär 30 prov in under 2 sekunder. Håll exakt en hand i bilden under inspelningen, och vrid den lite.

- **Lägg till prov** spelar in mer av samma gest, upp till 120 prov. **Spela in igen** ersätter dem. **Ta bort** tar bort gesten; kontroller kopplade till den förblir kopplade och gör inget förrän en annan gest kopplas.
- En gest jämförs med sina prov efter formen: handens 21 punkter i förhållande till handleden, skalade efter handflatans storlek och med en vänsterhand spegelvänd, så den fungerar med båda händerna och på alla avstånd. Formen jämförs upprätt och vridningen för sig: en inlärd gest känns igen lutad upp till ungefär 45° åt båda hållen, inte längre från ungefär 65°, och en ställning vriden längre räknas som en annan ställning (tummen upp och tummen ner hålls isär).
- En inlärd gest som stämmer skickas i stället för den inbyggda gesten, som ändå skickas bredvid. En gest vars prov ligger nära en annans får en varning. När den inbyggda igenkänningen också läser ställningen som en av sina gester säger inspelningen det, och **Hand…** säger det för en kontroll kopplad till den inbyggda gesten.
- Proven sparas i projektet (och följer med när det exporteras) som tal: positionerna för handens 21 punkter, så de bär proportionerna hos handen som spelade in dem. Inga bilder sparas.

### Var handen är i rummet

Noden [Hand](#docs/nodes/hand) ger också handens position i rummet. Kamerabilden läggs på en rektangel i planritningen på en viss höjd: som standard rektangeln runt layoutens lysdioder, 1,5 m under taket. Under **Var bilden är i rummet** i Kamera kan rektangeln anges i stället: bildens vänster- och högerkant (x), dess över- och nederkant (y), och höjden (z, meter under taket, som i Rummet). Fälten börjar från layoutens rektangel, minst 1 m åt varje håll.

### Testa utan kamera

- **Simulera en hand** i Kamera flyttar en hand med musen över bilden: musknappen nyper, hjulet ändrar avståndet, Skift och hjulet vridningen, och **Ställning** väljer en gest. Piltangenterna och mellanslag gör samma sak från tangentbordet. Den skickas som en kameras hand.
- Öppnar du Lightshaders med `?fakehands=` och ett scenarionamn i adressen (till exempel `?fakehands=cycle`) ersätts kameran av genererade händer: `figure8`, `cycle` (varje gest i tur och ordning), `two`, `passby`, `none`, eller en ställning (`open`, `fist`, `pinch`, `rest`, `victory` …). Samma spårningskod körs på dem som på en kameras bild.
- Den simulerade handen och den låtsade kameran fortsätter när du lämnar Ingångar, så att noden Hand kan provas i nodstudion och inlärningen under Kontroller. Den simulerade handen står kvar där den lämnades; för en hand som rör sig av sig själv, använd `?fakehands=figure8`. En **Stoppa**-rad syns under **Lugnt** och **Släck**. De pausar medan fliken är dold och stannar när ett annat projekt öppnas.

## Personer och musik

**Personer** i Ingångar visar vad sensorn ser och var den står: [Personer och sensorer](#docs/people). **Musik** visar vad mikrofonen hör just nu.

Välj mikrofon i **Musik**, under **Mikrofon**: där står de som är anslutna till datorn som kör Lightshaders. Från början står det **Ingen**, och då öppnas ingen mikrofon och effekter som följer ljud hör ingenting. Valet sparas direkt och gäller alla projekt. Ljudet spelas inte in och skickas ingenstans: bara nivån och tempot används. Om mikrofonen kopplas ur öppnar Lightshaders den igen när den är tillbaka. En installation med en ljuskub hör genom kubens mikrofon i stället, och har inget att välja.

I nodstudion ger noderna **Music**, **Bands**, **Beat**, **Hits** och **Beat Clock** värden från ljud och tempo. Inställningen **Listen** på varje nod väljer källa: `music` är en jämn takt som räknas fram ur låtens tempo (utan Musiksynk är det mikrofonen som är vald, eller effektens **Hastighet** när ingen är det), och `mic` är mikrofonen, som är direkt men kan vara ryckig.
