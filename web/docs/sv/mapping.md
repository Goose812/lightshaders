En placering talar om var varje lysdiod hänger i rummet, i meter. Effekterna räknas fram ur de här positionerna, så en våg går rakt genom rummet bara om placeringen stämmer med de riktiga rören. Placering är en del av [Rummet](#setup).

## Vad en placering är

Varje slinga i ett projekt får ett rör i placeringen: en lista med positioner, en per lysdiod, i den ordning datan går.

| Axel | Riktning |
|---|---|
| x | Längs rummet, åt höger på planritningen |
| y | Tvärs över rummet, nedåt på planritningen |
| z | Under taket: 0 är taket, ett större värde hänger lägre |

Ett rör är antingen ritat eller skannat:

- **Ritat**: gjort med Linje, Bana, Ring eller Lodrät. Formen sparas, och lysdioderna fördelas jämnt längs den.
- **Skannat**: uppmätt med en kamera, en position per lysdiod och ingen form.

En slinga utan rör visas som en egen rak linje, 35 cm från nästa, tills den är placerad.

## Så skannas ett rum

Rör som hänger i kurvor går inte att rita med linjer, men varje lysdiod kan mätas med en kamera. Rummet har ingen sida för det. Det första rummet som Lightshaders användes i skannades så här, med egna skript som inte följer med programmet:

1. Kameran var en telefon på golvet, riktad rakt upp mot taket. Bilderna togs antingen av sidan `scan.html` i telefonens webbläsare, medan `ledscan.py` på datorn som kör Lightshaders tände lysdioderna, eller av `mapping/scan.py` på datorn, med telefonen ansluten som webbkamera.
2. Först en bild med alla lysdioder släckta, sedan en för var åttonde lysdiod tänd i vitt. Den ljusa fläcken i skillnaden mellan de två är där de 8 lysdioderna syns i bilden.
3. `mapping/build_layout.py` räknade om fläckarna till meter. Skalan kommer från två saker i rummet som sitter på ett känt avstånd från varandra. Lysdioderna sitter 1/96 m isär längs ett rör, så där 8 av dem ser kortare ut i bilden går röret uppåt eller nedåt. Det ger djupet under taket.
4. Resultatet är `mapping/layout.json`, med en position för varje lysdiod.

En skanning stämmer på några centimeter i x och y, och sämre i z. En skanning tar ungefär en timme med lamporna släckta, så små fel rättas som i [Rätta små fel i 3D](#docs/mapping/correct-small-errors-in-3d).

## Placera ett nytt rum

Öppna projektet och gå till Rummet. Tills varje slinga är placerad visar **Sätt upp ett rum** stegen, med det som är klart bockat:

1. **Rummets storlek**: bredd, djup och höjd i meter. Planritningen ritar väggarna utifrån den.
2. **Enheter**: styrenheterna, se [Projekt och rummet](#docs/projects/make-a-project).
3. **Placera alla slingor**: för varje slinga, **Peka ut** för att se vilken den är, sedan **Rita den**.
4. **Grupper**, valfritt: se [Grupper](#docs/projects/groups).
5. **Prova en effekt** i den simulerade förhandsvisningen överst i Rummet.
6. **Kör det på lamporna**.

Checklistan kan fällas ihop. Den visas igen när en slinga läggs till.

### Peka ut en slinga

Knappen **Peka ut** tänder en slinga på lamporna i 20 sekunder: ett stilla limegrönt på 40 %, medan alla andra lysdioder visar 15 % av effekten. Lysdiod 0 är änden där datan kommer in. Peka ut finns under Enheter, i listan med slingor under Placering, i detaljerna för den valda slingan och i checklistan. Det fungerar för projektet som är på lamporna, så kör projektet på lamporna först. En virtuell slinga visar det i 3D-vyerna. Medan en slinga lyser står det **Sluta peka ut** på knappen: ett tryck avslutar de 20 sekunderna i förtid.

### Rita den

**Rita den** öppnar Placering med slingan vald. Välj ett verktyg och klicka på planritningen:

| Verktyg | Tangent | Användning |
|---|---|---|
| Linje | L | Ett rakt rör: klicka där lysdiod 0 sitter, sedan där röret slutar |
| Bana | P | Ett rör med böjar: klicka vid varje böj, dubbelklicka eller tryck Enter i slutet |
| Ring | R | En cirkel eller en båge |
| Lodrät | U | Ett rör som hänger rakt nedåt. För en DMX-armatur med en ljuskälla heter verktyget **Placera**: ett klick |

Börja där lysdiod 0 sitter. Visar Peka ut lysdiod 0 i andra änden trycker du på **Vänd**. Höjder ställs in i detaljerna till höger. Tryck på **Spara placeringen** när alla slingor är ritade.

### Placera en DMX-armatur

En armatur med en ljuskälla (en par, ett rörligt huvud) är en punkt. Välj den och verktyget **Placera** (tangenten U, där Lodrät finns för slingor), och klicka där den är monterad. **Position** till höger har x, y och z. En armatur med flera celler (en LED-bar) ritas i stället som en slinga.

**Montering** anger hur den hänger och åt vilket håll den är vänd, i grader:

| Fält | Vad det vrider |
|---|---|
| Vridning | Runt lodlinjen, medurs på planritningen. Tangenterna [ och ] ändrar den 1° (Skift: 5°) |
| Lutning | 0° hängande, 90° med strålen vågrät mot framsidan, 180° stående på golvet. **Hängande** och **Stående** ställer in 0° och 180° |
| Rotation | Runt armaturens egen axel |

Framsidan är sidan strålen lutar mot när tilt är under 0° (Patchen visar graderna). Med alla tre vinklarna på 0° hänger armaturen med framsidan mot planritningens nederkant; **Stående** vänder den upp och ned, med framsidan mot överkanten. På en hängande armatur vrider fler grader pan huvudet moturs på planritningen.

z är höjden under taket, även för en armatur som står på golvet: i ett rum som är 4 m högt är dess z 4.

**Använd monteringen för alla … med den här profilen** kopierar de tre vinklarna till de andra med samma profil. När några av dem hänger och några står kopierar en andra knapp dem bara till dem som är monterade på samma sätt.

**Vart den pekar** anger punkten där strålens mitt träffar och hur långt det är från linsen. Planritningen ritar en linje dit från armaturen: en fylld prick på golvet, en ring i taket. Pan och tilt är värdena som hålls i Patchen, eller profilens hemvärden; **Ändra i Patchen** öppnar armaturen där. Rummets höjd avgör var golvet är.

Så får du ritningen att stämma med den riktiga armaturen, med projektet på lamporna:

1. Tryck på **Peka ut** så att armaturen lyser (igen efter 20 sekunder). Håll pan i mitten och tilt på ungefär tre fjärdedelar i Patchen. (Med båda i mitten går strålen rakt ned, vilken Vridning som än är inställd.)
2. Ändra **Vridning** i Placering tills strålen går åt samma håll i 3D-vyn som i rummet.
3. Flytta pan ungefär 90° (Patchen visar graderna bredvid värdet). Går den riktiga strålen åt andra hållet byter du plats på de två ändarna för pan i profilen, under **Rörelse och stråle**. En inbyggd profil kan inte ändras: **Kopiera** den och välj kopian för armaturen.
4. Kopiera monteringen till de andra armaturerna som hänger likadant.

3D-vyerna ritar armaturen med sin stråle och ljuset den kastar på golvet eller i taket. **Visningsinställningar > Dis** anger hur mycket av strålen som syns i luften, **Drivande dis** hur ojämnt diset är, och **Ljus i rummet** hur mycket av lampornas färg som rummet och armaturerna tar. En armatur med CO2, cryo eller jet i namnet ritar en CO2-stråle medan knappen **CO2 (bara en bild)** i vyn hålls inne. Bilden öppnar ingen ventil. En riktig CO2-kanon som är patchad som dimmer är en annan sak: effekter, cues och reglage på den öppnar den, så patcha den som dimma, eller håll den utanför grupperna som effekter använder. När fördröjningarna mäts hålls en sådan armatur mörk. Gobon, prismor, skuggor och färghjulets egna färger ritas inte, och väggar stoppar inte en stråle.

Tre inställningar till visar vad riggen gör med ett rum fullt av människor. De ändrar bara bilden, även i filmer:

- **Publik** ställer några eller många människor på golvet framför riggen. De är mörka tills ljuset träffar dem och rör sig lugnt i takt. De står stilla om ditt system är inställt på minskad rörelse. DJ:n i Demo room är alltid där.
- **UV-glöd** målar former på golv och väggar som lyser upp när riggen är blå.
- **Verklig rörelsehastighet** ritar ett rörligt huvud på väg till en ny plats, så fort som det kan vrida sig. Det behöver **Panhastighet** och **Tilthastighet** i armaturens [profil](#docs/outputs); huvuden utan dem ritas som om de vore framme direkt.

## Rätta små fel i 3D

Ett rör som är några centimeter eller grader fel kan flyttas i **3D-vyn**, bredvid planritningen.

1. Välj röret: i listan med slingor, på planritningen eller genom att klicka på det i 3D-vyn. 3D-vyn ritar en streckad linje runt det och visar tre pilar: x, y och z.
2. Dra i en pil för att flytta röret längs den axeln, i steg om 1 cm. Håll ned Skift för 10 cm, Alt för att flytta utan steg.
3. Eller använd tangenterna, med 3D-vyn markerad. Medan det går att flytta listar en rad överst i 3D-vyn dem. På planritningen gör piltangenterna och [ ] samma sak för ett skannat rör; för ett ritat rör väljer och flyttar de dess punkter.

| Tangent | Flyttar det valda röret |
|---|---|
| Piltangenterna | 1 cm i x eller y (Skift: 10 cm). I 3D-vyn längs den axel som ligger närmast pilens riktning på skärmen |
| PageUp, PageDown | 1 cm upp eller ned, i 3D-vyn (Skift: 10 cm) |
| [ och ] | Vrider det 1° runt mitten, ] medurs på planen (Skift: 5°) |
| Ctrl+Z, Ctrl+Y | Ångra, gör om. Ett drag är ett steg; tryck på samma tangent med mindre än en sekund emellan är ett steg. Ångra väljer slingan den ändrade |

**Flyttat från skanningen** i detaljerna visar hur långt ett skannat rör har flyttats och vridits, och tar emot inskrivna värden. **Tillbaka till skanningen** tar bort rättelsen. Ett ritat rör flyttar sin form.

### En låst placering

I en installation med projektet **Vårt kontor** är det projektets placering låst. **Lås upp för att justera** under Placering tillåter små rättelser av de skannade rören:

- Ett rör flyttas högst 1 m och vrids högst 45° från där skanningen satte det. De skannade positionerna behålls, och rättelsen sparas bredvid dem.
- Rör kan inte ritas eller tas bort, och rummets storlek kan inte ändras.
- Första sparningen efter upplåsningen behåller en kopia av filen som den var, `mapping/layout.before-<datum>.json` (de fem senaste kopiorna sparas), och lamporna följer med direkt om projektet är på dem.
- **Lås** låser den igen med ett klick. Att ladda om sidan låser den också.

Duplicera projektet och ändra kopian för att prova större ändringar. I ett annat projekt tar ett skannat rör som flyttas mer än 1 m eller 45° de nya positionerna som sin skanning.
