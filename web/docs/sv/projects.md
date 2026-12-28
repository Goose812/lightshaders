Ett projekt är ett rum eller en lokal: dess enheter, var lysdioderna hänger, grupper, effekter och shower. Den här sidan är till för dig som ska ställa i ordning ett rum, verkligt eller planerat. Projekt kan bara öppnas och ändras från samma nätverk som Lightshaders.

## Öppet eller på lamporna

Två saker är lätta att blanda ihop:

| | Vad det betyder | Flikar |
|---|---|---|
| Det öppna projektet | Det som står i projektväljaren högst upp i menyn. Att öppna ett projekt ändrar aldrig ljuset | Rummet, Ingångar, Utgångar, Tidslinje |
| Projektet på lamporna | Det vars enheter får ljus | Live, Bibliotek, Editor |

För att byta projekt på lamporna öppnar du det och trycker på **Kör på lamporna…** i [Rummet](#setup). Bara ett projekt kan köras. Under tiden får de andra projektens lampor ingenting från Lightshaders och visar styrenheternas eget ljus. För att gå tillbaka öppnar du projektet du hade innan och kör det på samma sätt. I en installation med projektet **Vårt kontor** gör **Sätt tillbaka Vårt kontor** det med ett klick.

## Prova Demo room

**Demo room** är en påhittad liten klubb på 10 × 8 m: en låg scen med DJ-bås, ett dansgolv och en bar. Den har LED-rör, tio rörliga strålkastare, parlampor, upplights, blinders, stroboskop, rökmaskiner och CO2-kanoner. Allt den skickar går till den här datorn själv, så inget kan störas.

1. Öppna [Tidslinjen](#timeline) och tryck på **GO**. Showen "Club night" spelas i 3D-förhandsvisningen och väntar vid Warm-up tills du trycker på **GO** igen.
2. Öppna **Visningsinställningar** i förhandsvisningen, sätt **Publik** till **Många** och välj **Från golvet** i kameramenyn.
3. Tryck på **GO** på cuelistan "Night" i [Live](#live) för att köra samma kväll för hand, ett ljusläge i taget.
4. Öppna [Utgångar](#outputs) för att se hur armaturerna är patchade. Tryck på pennan på en effekt under **Dina** i [Biblioteket](#library) för att ändra den.

På en telefon: börja med steg 3. Tidslinjen där är en fjärrkontroll utan förhandsvisning.

**Nytt Demo room** i projektmenyn gör ett nytt, till exempel när du har ändrat mycket i ditt, eller om det är det äldre, mindre rummet från före version 0.19. Det du har blir kvar som det är.

## Gör ett projekt

1. Öppna projektväljaren och välj **Nytt projekt…**.
2. Lägg till lamporna under **Enheter**:
   - **Hitta enheter på nätverket** hittar WLED-styrenheter.
   - **Lägg till en virtuell enhet** för ett rum som inte är byggt än: 1 till 8 slingor med 1 till 2 000 lysdioder var.
   - **Lägg till en Art-Net- eller sACN-styrenhet** för andra pixelstyrenheter och DMX-noder, se [Utgångar](#docs/outputs/pixels-with-art-net-and-sacn).
3. Rita var varje slinga hänger under **Placering**.
4. Namnge de delar du vill styra för sig under **Grupper**.
5. Tryck på **Kör på lamporna…** när projektet ska visas på riktiga lampor.

Ett projekt kan ha 128 slingor och 20 000 lysdioder. **Duplicera** kopierar ett projekt, och **Exportera till en fil** sparar det som en `.roomlights`-fil på högst 5 MB. En import blir alltid ett nytt projekt. Adresserna till enheter, OSC-mål och strömbrytare följer inte med.

## Placering

Placeringen talar om för Lightshaders var varje lysdiod hänger, i meter. En slinga utan placering läggs som en rak linje.

| Verktyg | Tangent | Användning |
|---|---|---|
| Välj | V | Flytta slingor och deras punkter |
| Linje | L | En rak slinga |
| Bana | P | En slinga med böjar |
| Ring | R | En cirkel |
| Lodrät | U | En slinga som hänger nedåt |

Lysdiod 0 är där du börjar rita. Går ljuset åt fel håll trycker du på **Vänd**. Avsluta med **Spara placeringen**.

[Placera ett rum](#docs/mapping) förklarar kameraskanningar, en låst placering, Peka ut och flyttarna i 3D.

## Grupper

En grupp är en namngiven uppsättning lysdioder: hela slingor eller en del av en. Grupper används:

- i Live, som [Lager](#docs/live/layers): en effekt från Biblioteket på en grupp, ovanpå det som Live spelar
- i nodstudion, som **Vilka LED** på Output eller i noden **Group**
- i Tidslinjen, så att ett spår bara täcker en del av rummet
- i Utgångar, för OSC, strömbrytare och budgetar.

Tryck på **Ny grupp**, lägg till **Hela slingan** eller **Några av lysdioderna** och tryck på **Spara grupperna**. Ett projekt har högst 64 grupper.

## Spärrade områden

Ett spärrat område är en del av rummet som inget rörligt huvud får lysa på, till exempel publikens platser. Ett huvud vars stråle skulle träffa området släcks direkt, vad som än ber det att peka dit: en effekt, Programmeringen, ett ljusläge eller en show. Det tänds mjukt igen 1 till 3 sekunder efter att strålen har lämnat området. Andra lampor påverkas inte.

Det är för trivsel, mot bländning. Det är **ingen säkerhetsfunktion**: det fungerar bara om huvudena är rätt placerade under [Placering](#docs/mapping/place-a-dmx-fixture). Lasrar, och annat som kan skada någon, behöver ett eget skydd.

1. Öppna Rummet och välj **Spärrade områden**. Tryck på **Nytt område**: en kvadrat på 2 × 2 m dyker upp på planritningen.
2. Dra den till sin plats, och dra i hörnen tills formen stämmer. Dubbelklicka på en sida för ett hörn till. Samma sak går att göra med siffrorna under **Hörn**.
3. Ställ in **Höjd över golvet**. 0 till 2,2 m täcker människor som står. Strålar får gå ovanför området.
4. Tryck på **Spara områdena**. Om projektet är på lamporna gäller områdena direkt.

Ett huvud kan inte kontrolleras så länge dess plats i rummet är okänd; sidan namnger sådana huvuden. **Håll även huvuden släckta som inte kan kontrolleras** håller dem släckta tills de är placerade.

Live säger vilka huvuden som är släckta på grund av ett område, och Patch märker dem **Släckt: spärrat**. **Går inte att släcka** märker ett huvud som borde vara släckt, men som inte har något som kan släcka det (ingen dimmer, inga färger och ingen slutare som stänger i profilen): det kan lysa på området. När projektet har satts på lamporna kan dess rörliga huvuden vara släckta några sekunder medan det räknas ut. Om ett område i projektets fil inte går att läsa hålls de rörliga huvudena släckta tills du har gått igenom områdena och sparat dem. Ett projekt har högst 16 områden, vart och ett med 3 till 24 hörn.

## Effekter i ett annat projekt

Varje projekt har sitt eget Bibliotek. För att flytta en effekt exporterar du den som en [`.ledshader`-fil](#docs/library/share-as-a-file) och importerar den när det andra projektet är på lamporna.
