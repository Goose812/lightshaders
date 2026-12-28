Tidslinjen spelar effekter i en bestämd ordning: till ett event, en invigning eller en presentation. Du lägger effekter som klipp på spår och lägger till cues för att stega mellan dem. Shower hör till det öppna projektet och fungerar bara från samma nätverk som Lightshaders.

## Gör en show

1. Öppna [Tidslinjen](#timeline), välj **Ny show**, skriv ett namn och tryck på **Skapa**. Showen är 5 minuter lång och har ett spår för hela rummet.
2. Dra en effekt från listan **Effekter** till spåret, eller tryck på den för att lägga den vid spelhuvudet. Klippet är 30 sekunder långt. Dra i klippet för att flytta det och i kanterna för att ändra längden.
3. Låt två klipp överlappa för att tona över mellan dem. En kant utan toning får 0,3 sekunder, så inget klipps hårt.
4. Tryck på **Lägg till ett spår** för att lysa upp en del av rummet för sig, och välj en [grupp](#docs/projects/groups). Ett spår högre upp täcker dem under.
5. Flytta spelhuvudet och tryck på **Cue** där du vill kunna hoppa.
6. Tryck på **Spela** för att se den i förhandsvisningen, och på **Spara showen**.

Ingenting syns på lamporna så länge målet är **Förhandsvisning**.

En show kan också ha ett projektionsspår, vars klipp tar fram projektionsscener i stället för effekter. Förhandsvisningen styr då också projektets projektorfönster: se [Projektion](#docs/projection/the-projection-track-on-the-timeline).

## Cues och GO

En cue är en punkt i showen. **GO** spelar vidare, eller hoppar till nästa cue om showen redan spelas. **Bakåt** går till cuen före.

- **Håll: vänta här på GO** stannar spelhuvudet vid cuen. Effekterna fortsätter att röra sig medan den väntar. Använd det när en person bestämmer när nästa del börjar.
- **Övertoning (s)** är hur lång tid ett hopp till cuen tar, 0 till 30 sekunder. Den är 2 från början.
- Ett andra tryck inom en halv sekund ignoreras, så ett dubbeltryck hoppar inte över en cue.

GO, Bakåt och Stoppa kan också vara knappar på en MIDI-kontroller, se [Ingångar](#docs/inputs/what-a-control-can-do).

## Spela på lamporna

1. Showens projekt måste vara på lamporna.
2. Spara showen. Lamporna spelar alltid den sparade versionen.
3. Byt mål från **Förhandsvisning** till **På lamporna** och tryck på **Spela** eller **GO**.

| Tangent | Gör |
|---|---|
| Mellanslag | GO |
| Escape | Stoppa |

**Stoppa** tonar på 2 sekunder till det som var på före showen. Om någon spelar en effekt eller byter läge avslutas showen, och Tidslinjen erbjuder att fortsätta därifrån.

Ljusstyrka, Lugnt och Natt gäller även shower. På natten är lamporna mörka även om en show spelas. Med Lugnt på tonar varje klippkant och cue i minst 0,3 sekunder; med Lugnt av är en toning på 0 ett klipp. En cue kan slå på eller av Lugnt tills showen stoppas: **Lugnt från den här cuen** i cue-redigeraren.

På telefonen är Tidslinjen en fjärrkontroll med GO, Bakåt och Stoppa.

## Följ tidkod

En show kan följa tidkod från annan utrustning: ett ljusbord, en videospelare eller ett ljudprogram. Spelhuvudet är då den inkommande tidkoden minus en förskjutning.

1. Markera showen (inget klipp, spår eller cue) och välj **MIDI (MTC)** eller **Art-Net** under **Följ tidkod** i **Inspektör**.
2. Skriv **Förskjutning**: tidkoden där showen börjar, till exempel `01:00:00:00`. Välj den **Bildfrekvens** som förskjutningen är skriven i: 24, 25, 29,97 drop-frame eller 30.
3. MTC kommer från en MIDI-enhet som är påslagen under [Ingångar](#docs/inputs). Art-Net-tidkod kräver att Art-Net-ingången är påslagen för projektet under Ingångar.
4. Spara showen, sätt dess projekt på lamporna och tryck på **Spela** med målet **På lamporna**.

Raden under förskjutningen visar tidkoden som kommer in, och **TC** står efter tiden i uppspelningsraden medan showen följer tidkoden.

- Innan tidkoden når förskjutningen, och efter showens slut, visar lamporna det som var på före showen.
- Ett hopp i tidkoden på mer än 2 bildrutor får showen att hoppa. Med Lugnt på tonar den över som vid ett hopp till en cue; med Lugnt av klipper den.
- När ingen tidkod har kommit på en halv sekund står showen still där den är. Effekterna fortsätter röra sig.
- Håll-cues stoppar inte showen, och GO, Bakåt och Pausa gör ingenting medan den följer.
- **Stoppa** avslutar showen som vanligt. Tidkod som kommer efteråt gör ingenting förrän showen spelas igen.

Förhandsvisningen följer inte tidkoden: den spelar showen på egen hand.

## När ljudet eller ljuset är sent

En ljudanläggning och en kedja av ljusutrustning tar båda tid på sig. **Inställningar** > **Fördröjningar** har hur sena de är i det här projektet, från −500 till 1000 millisekunder. En show på tidkod ritas då så mycket tidigare eller senare att ljus och ljud möts, och takten från mikrofonen flyttas för ljuset.

1. Lägg projektet på lamporna, stå där publiken står och välj **Mät…**
2. Tryck på **Starta klicken**. De spelas från den här datorn, så koppla den till showens ljudanläggning med kabel. Bluetooth har en egen fördröjning. Tryck i takt med mellanslag eller den stora knappen, 20 gånger.
3. Tryck på **Starta blixtarna**. Alla lampor blixtrar vitt 1,7 gånger i sekunden, i högst 40 sekunder. Tryck i takt med dem. Varna den som är känslig för blixtar.
4. Tryck på **Spara de här**.

De flesta trycker lite före takten, ungefär lika mycket för ljud som för ljus. Tidkoden använder skillnaden mellan de två, så det mesta av det tar ut sig. Räkna med 10 till 30 millisekunders fel: spela en show, titta och lyssna från samma plats, och justera siffrorna för hand.

Den kan mäta fördröjningar upp till 450 millisekunder. Skriv in längre själv.

## Gör en film av showen

**Filma…** ovanför 3D-förhandsvisningen gör en MP4 av hela showen i 3D-vyn, sedd därifrån kameran är då. Vrid vyn dit du vill ha den först. Filmen görs på den här datorn, laddas inte upp någonstans, och inget skickas till lamporna.

- **Storlek** är 1280 × 720, 1920 × 1080 eller stående 1080 × 1920, med 30 eller 60 bilder i sekunden.
- **Sekunder vid varje håll** är hur länge filmen stannar vid en håll-cue, där showen skulle vänta på GO. En show som följer tidkod har inga sådana stopp.
- **Ljud** lägger en ljudfil under filmen. **Ljudet börjar vid (s)** flyttar det: 2 startar det 2 sekunder in i filmen, och −10 hoppar över de första 10 sekunderna av ljudet. Ljudet fortsätter under ett håll.
- Projektets Lugnt och stroboskopgräns gäller i filmen som på lamporna. Filmen visar bara showen, med full ljusstyrka: utan ljusstyrkereglaget, Natt, lager från Live, programmeringen, cuelistor och projektionsspåret.

En film kan vara högst 20 minuter. Den tar ungefär lika lång tid att göra som den är, och längre i de större storlekarna. Fliken får ligga i bakgrunden under tiden. Det behövs en webbläsare som kan koda H.264: Chrome, Edge eller Lightshaders-appen.

**CO2-strålar i 3D-vyn (s)** i cue-redigeraren ritar en stråle från varje CO2-armatur när showen når cuen, i förhandsvisningen och i filmer. Fältet finns i projekt med en sådan armatur, och det är bara en bild: när en riktig ventil får öppnas bestäms på plats.

## Inspelningar

**Inspelningar…** högst upp på tidslinjen sparar en show som en fil med varje värde som skickas till lamporna, 40 gånger i sekunden. Den spelas upp exakt som den gjordes, hur effekterna än ändras senare. Det passar en utställning eller ett skyltfönster som ska gå av sig självt.

- **Spela in showen** räknar ut den öppna showen från början till slut. Inget skickas till lamporna under tiden. Det tar ungefär lika lång tid som showen. Filen blir lika lång som showen, plus **Sekunder vid varje håll** för varje håll-cue.
- **Spela in lamporna** sparar det lamporna gör från att du startar tills du stoppar, upp till 3 timmar. Använd det för effekter som lyssnar på musik eller följer människor, och för cuelistor och reglage.

Tryck på **Spela** bredvid en inspelning. Med **Upprepa** börjar den om utan glapp tills någon stoppar den. Utan det går lamporna tillbaka till det som var på innan.

Medan den spelas ändrar ljusstyrkereglaget, lager, programmeringen och cuelistor ingenting. Natt, Släck, ljusstyrka 0 och spärrade områden gör fortfarande lamporna mörka. Att välja något i Live avslutar den.

En inspelning passar de lampor den gjordes för: lika många lysdioder och samma armaturer på samma kanaler. Om de har ändrats, eller om projektet nu har en strängare stroboskopgräns eller Lugnt, spelas den inte, och listan säger varför. Om det händer medan den spelas stannar den, och den spelas igen när skälet är borta, om du inte har valt något annat under tiden: en effekt, en show, GO på en cuelista eller programmeringen på lamporna.

### Låt den gå av sig själv

En inspelning som spelas börjar om från början när Lightshaders startar, också efter ett strömavbrott. Då måste datorn klara att starta utan hjälp:

1. Högerklicka på Lightshaders-ikonen vid klockan (den kan ligga bakom den lilla pilen) och slå på **Starta med Windows**.
2. Låt Windows logga in utan lösenord. Annars väntar datorn på inloggningsskärmen efter en omstart, med lamporna släckta. Tryck Windows+R, kör `netplwiz`, välj din användare, ta bort bocken i rutan om att lösenord krävs, tryck OK och skriv ditt lösenord. Finns ingen sådan ruta, stäng först av *tillåt endast Windows Hello-inloggning* i Windows inloggningsalternativ. Vem som helst vid datorn kommer då också in, så lås in den.
3. Ställ in i datorns BIOS att den slås på när strömmen kommer tillbaka.
4. Se över [tiderna för Lugnt](#docs/calm) och Natt i projektet. En inspelning som gjordes utan Lugnt stannar medan Lugnt är på: lamporna visar det som var på innan, och inspelningen spelas igen efteråt. Spela in den med Lugnt på om den ska spelas då också. Natt gör lamporna mörka.
5. **Spara som fil**, nedan, och förvara filen någon annanstans. Ett exporterat projekt innehåller inte sina inspelningar.
6. Prova: dra ur kontakten, sätt i den igen och vänta.

Datorn går inte i viloläge av sig själv medan en inspelning spelas eller väntar på att spelas igen.

### Filer

Under **Mer** ger **Spara som fil** en .lsrec-fil att spara eller importera på en annan dator. **Exportera som FSEQ** är för spelare utan Lightshaders, till exempel Falcon Player. Ställ in kanalerna där: 512 för varje universum i tur och ordning, sedan lysdioderna.

## Inställningar för klipp och spår

Markera ett klipp för att se dess inställningar i **Inspektör**: **Nivå (%)**, **Tona in** och **Tona ut**. **Tysta** stänger av ett spår. **Solo** visar bara det spåret, i förhandsvisningen. **Börja om vid slutet** startar showen från början igen.

Om Lightshaders startar om under en show spelar en show som börjar om och saknar håll vidare av sig själv. Andra väntar på GO.

## Gränser

| | Högst |
|---|---|
| Shower i ett projekt | 32 |
| Spår i en show | 8 |
| Projektionsspår bland dem | 1 |
| Klipp i en show | 400 |
| Cues i en show | 200 |
| Längd | 1 sekund till 4 timmar |
| Klipp samtidigt på ett spår | 2 |
