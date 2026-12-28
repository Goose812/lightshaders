Leta upp det du ser bland rubrikerna. Börja i [Live](#live): de flesta orsaker visas som ett meddelande där.

## Allt ljus är släckt

| Orsak | Hur det syns | Åtgärd |
|---|---|---|
| Natt, 22:00 till 08:00 från början | Live säger "Natt: mörkt till …" | **Tänd en timme**. Tiderna står under [Natt](#docs/live/night) |
| Släckt | Knappen bredvid **Lugnt** heter **Tänd** | Tryck på den |
| Låg ljusstyrka | Reglaget [Ljusstyrka](#docs/live/brightness-and-off) | Höj den |
| En effekt som ska vara mörk | En effekt som följer personer är mörk när ingen är där | Spela en annan effekt |
| Nätaggregatet är av eller startar | Live säger "Nätaggregat …" | Vänta på uppvärmningen, eller **Slå på** i [Utgångar](#outputs) > **Ström** |
| En show med en tom del eller en effekt som saknas | Live säger att en show spelas | Stoppa den i [Tidslinjen](#timeline), eller välj något i Live |

## Ett rör är släckt

1. Live säger till om en styrenhet är offline. Se efter att den har ström.
2. Öppna **Inställningar** > **Ljus / kontroller**. Lightshaders kontrollerar styrenheterna var 30:e sekund och söker på nätverket när någon saknas. **Sök igen** gör det direkt.
3. Tryck på **Blinka**. Om röret pulserar limegrönt fungerar anslutningen och effekten är mörk där. Den kan vara begränsad till en grupp.
4. Om andra rör på samma styrenhet fungerar kontrollerar du rörets egen kabel och ström.

## Ljuset har fryst eller rycker

- **Alla rör, medan sajten fungerar:** något fyller WiFi-nätet. Art-Net eller sACN som skickas som broadcast eller multicast är en känd orsak: det har fått styrenheterna att tappa nästan hälften av sina paket. Leta efter ett ljusprogram (Resolume, TouchDesigner, QLC+ eller liknande) på en dator på samma WiFi och ge dess utgång en fast adress, eller stoppa det.
- **Ett rör:** svagt WiFi vid den styrenheten, eller ett nätaggregat som inte räcker till. Sänk ljusstyrkan: fungerar röret då är det strömmen.
- **Sajten svarar inte heller:** datorn som kör Lightshaders är avstängd, i viloläge eller startar om, eller så har Lightshaders hängt sig. Ett Lightshaders som har hängt sig startas om av sig självt, se [Lightshaders startade om av sig självt](#docs/troubleshooting/lightshaders-restarted-by-itself).

## Lightshaders startade om av sig självt

Startprogrammet, programmet som startar Lightshaders på datorn, kontrollerar det var 10:e sekund och startar det igen när det:

- har avslutats, till exempel efter ett fel;
- inte har svarat på en minut;
- har svarat i en minut att dess bildrutor har stannat.

Ett Lightshaders som har hängt sig startas om inom ungefär en och en halv minut. Under en omstart behåller styrenheterna den sista bildrutan i några sekunder och visar sedan WLED:s eget ljus tills Lightshaders skickar igen. Sajten ansluter igen av sig själv. Inställningar och effekter är sparade filer och finns kvar.

De första två minuterna efter en start kontrolleras ingenting. Lightshaders har tagit 1 till 11 sekunder att starta; resten är marginal, till exempel för en långsam start precis efter att Windows har startat. Om det stannar gång på gång (5 omstarter inom 10 minuter) väntar startprogrammet en minut före varje ny start.

Varje omstart och dess orsak skrivs till `logs/lights.log` på datorn som kör Lightshaders: "exited with code N", "not answering for 60 s" eller "frames stopped for 60 s". Återkommande omstarter är värda att berätta om för den som sköter lamporna, tillsammans med den filen.

## Fel färger eller ett ljus som ingen har valt

| Vad du ser | Orsak |
|---|---|
| Ett ljus som inte finns i Lightshaders | WLED:s eget. Lightshaders har stannat, någon har tryckt på **Lämna tillbaka till WLED**, eller [ett annat projekt är på lamporna](#docs/projects/open-or-on-the-lights) |
| Främmande färger i ett eller två rör, kanske flimrande | Ett annat program skickar Art-Net till styrenheterna, se ovan |
| Färger som inte stämmer med skivomslaget | **Egna färger** är på, eller så kändes låten inte igen |
| Brunt är orange, grått är vitt | [Lysdioder kan inte visa mörka färger](#docs/calm/what-can-be-seen-in-the-tubes) |
| Rören blir rödare eller gulare mot ena änden | Spänningen faller längs röret. Sänk ljusstyrkan, eller mata ström i båda ändar |

## Ljuset blinkar

1. Slå på **Lugnt**.
2. Titta i Live på vad som spelas. Effekter som andra har gjort är bara så lugna som de är byggda. Spela en annan, och ta effekten ur poolen i [Biblioteket](#library) om det var Musiksynk som valde den.
3. Om det blinkar även med en stilla, lugn effekt är det inte effekten. Se [Ljuset har fryst eller rycker](#docs/troubleshooting/the-lights-have-frozen-or-are-jerky).

## Ljuset följer inte musiken

- **Utan Musiksynk:** effekter gjorda med ljudnoder följer mikrofonen som är vald i [Ingångar › Musik](#docs/inputs/people-and-music), och det gör även de andra med **Reagera på ljud** på. Tills en är vald håller de en egen jämn takt.
- **Fel låt eller ingen, med Musiksynk:** Lightshaders läser vad som spelas från en enda musiktjänst, så andra spelare syns inte.
- **Takten ligger fel:** takten räknas fram ur låtens tempo och effektens **Hastighet**, och hämtas inte från ljudet i rummet. Hastighet 50 ger låtens eget tempo.
- **Ingen mikrofon, eller så hör den takten fel:** tryck fram tempot själv i [Live](#docs/live/tap-tempo).
- **Samma effekt varje gång:** en låt får alltid samma så länge poolen är oförändrad. Lägg fler effekter med rätt genrer i [poolen](#library/pool).
- **Inget reagerar på ljud:** ljudnoder inställda på `mic` använder mikrofonen som är vald i [Ingångar › Musik](#docs/inputs/people-and-music). Det gör även **Reagera på ljud**, men bara när du själv spelar effekten, inte i Musiksynk. I en installation med en ljuskub är det kubens mikrofon, och kuben måste ha ström.
- **Musiken har tystnat men ljuset fortsätter:** den senaste låtens effekt är kvar till nästa låt.

## En effekt saknas

- Ett annat projekt är på lamporna. Varje projekt har sitt eget Bibliotek. Projektväljaren högst upp i menyn visar vilket.
- Någon har tagit bort den. En effekt gjord via Claude finns kvar som fil på datorn som kör Lightshaders.
- Den sparades aldrig. Utkast finns bara i webbläsaren där de gjordes.
- Den finns i Biblioteket men Musiksynk spelar den inte: den ligger inte i poolen (nya effekter börjar utanför den), den är inte märkt som lugn och Lugnt är på, eller så passar dess genrer inte låtens ([så går valet till](#docs/library/the-music-pool)).
- Du spelar den men ser något annat: Lugnt [ersätter fem av de klassiska effekterna](#docs/live/calm).

## En effekt är svag eller stoppas

Meddelandet att effekten är för långsam för lamporna betyder att den tar för lång tid att räkna ut, och ett svagt ljus visas i stället. Använd färre oktaver i Noise, färre Code-noder med `noise` eller färre noder totalt i nodstudion.

## Ett annat projekt är på lamporna

Öppna projektet du vill ha tillbaka och tryck på **Kör på lamporna…** i [Rummet](#setup). I en installation med projektet **Vårt kontor** återställer **Sätt tillbaka Vårt kontor** under projektväljaren det som det var.

## Programmet Lightshaders säger att något är fel

Programmets fönster visar sajten när Lightshaders är igång, och en egen sida när det inte är det. Om något i fönstret inte är sparat blir fönstret kvar som det är tills du öppnar det igen från ikonen.

| Vad det säger | Vad du gör |
|---|---|
| "Lightshaders är inte igång" | Någon har stoppat det. Tryck på **Starta det**. Brukar något annat på datorn köra lamporna ska det starta Lightshaders i stället |
| "Lightshaders startade inte" | Öppna **Slutet av loggen** under texten: orsaken står ofta på den sista raden. **Öppna loggarna** visar filerna. Tryck på **Försök igen**. Om det nämner en mapp på en enhet som inte finns, anslut enheten |
| "Ett annat program är i vägen" | Ett annat program använder samma port (8080). Stäng det och tryck på **Försök igen**. Om du inte vet vilket det är, starta om datorn |
| "Lightshaders filer saknas" | Installera Lightshaders igen. Dina rum och effekter finns kvar |
| "Lightshaders behöver Microsoft Edge WebView2" | Tryck på OK för att hämta det från Microsoft, öppna filen som hämtas och sedan Lightshaders igen. Lamporna startas inte förrän dess |
| "Något annat på datorn körde lamporna förra gången" | Vänta upp till två minuter på att det startar dem. **Starta det** startar det från programmet i stället |

## Sajten öppnas inte eller låter mig inte ändra något

- "Bara från samma nätverk som Lightshaders": du är ansluten utifrån, eller genom ett VPN. Anslut till nätverket som Lightshaders är på och öppna adressen som gäller där.
- **Sidan öppnas inte alls:** datorn som kör Lightshaders är avstängd eller startar om, eller så är Lightshaders inte igång på den. Där det är inställt att starta med Windows startar det av sig självt när datorn loggas in. Fråga den som sköter lamporna.
- **Den öppnas på den datorn men inte på en telefon:** använd samma nätverk, och adressen under **Inställningar** på datorn. Om det ändå inte går är det oftast Windows brandvägg på datorn som är i vägen. Gör båda de här sakerna på datorn:
  1. Öppna nätverket du är på i Windows **Inställningar** > **Nätverk och internet** och välj **Privat nätverk**. Gör det bara med ett eget nätverk.
  2. Sök efter **brandväggen** i Start-menyn och öppna raden om att tillåta en app, tryck på **Ändra inställningar** och kryssa i **Privat** för varje rad som heter **python.exe** eller **Python**. Lightshaders körs med Python. Det kan kräva en administratörs lösenord, och det släpper också in andra program på datorn som körs med samma Python.
- **Claude kan inte ansluta:** se [När det inte fungerar](#docs/claude/when-it-doesnt-work).
