Live visar vad lamporna gör just nu och har det man behöver till vardags: ljusstyrka, Lugnt och natt, och Musiksynk med egna färger där Musiksynk finns.

## Vad du ser

Förhandsvisningen högst upp visar rummet i 3D med de färger lysdioderna har just nu. Dra för att snurra, högerdra för att flytta, håll Ctrl och scrolla för att zooma. Under den står den senaste ändringen och vem som gjorde den, om personen har fyllt i sitt namn i **Inställningar**.

Här visas också ett meddelande när något påverkar ljuset: en styrenhet är offline, WLED styr, ett nätaggregat väntar, en show spelas eller det är natt.

## Musiksynk

Slå på **Musiksynk** så följer ljuset låten som spelas i rummet. Musiksynk behöver en tjänst som talar om vad som spelas. En installation utan en sådan visar inte Musiksynk, och då gäller inte det som står här om den och om **Egna färger**.

- **Scen.** Låtens genre avgör. Musiksynk väljer bland de effekter i [musikpoolen](#docs/library/the-music-pool) som passar genren. Samma låt får samma effekt så länge poolen är oförändrad.
- **Färger.** Upp till fem starka färger hämtas från skivomslaget.
- **Tempo.** Taktslagen räknas fram ur låtens tempo (BPM) i Deezers katalog, eller 100 BPM om det saknas. Effektens **Hastighet** höjer eller sänker det, och vid 50 är det låtens eget. Musiksynk lyssnar inte på ljudet i rummet. Takten har alltså rätt fart men ligger inte exakt på trummorna.

Musiksynk frågar efter aktuell låt var femte sekund, så en ny låt syns inom några sekunder. Låtar från före 1985 får en varmare ton. Innan någon låt har spelats lyser lamporna svagt och varmt. När musiken tystnar är den senaste låtens effekt kvar.

För att stoppa Musiksynk spelar du en effekt i [Biblioteket](#library) eller trycker på **Släck**. Detaljerna står i [Hur det fungerar](#docs/how-it-works).

## Egna färger

Slå på **Egna färger** för att behålla scen och tempo från Musiksynk men bara visa färger du själv väljer, 1 till 5 stycken. Svart går inte att välja. Under **Snabbpaletter** finns färdiga uppsättningar.

Varje lysdiod får den av dina färger som ligger närmast, och scenen bestämmer hur starkt den lyser. En mörk färg lyser därför med full styrka: mörkrött ser likadant ut som rött.

Reglaget startar inte Musiksynk. Om en annan effekt spelas används färgerna nästa gång Musiksynk är på.

## Tap-tempo

Utan mikrofon, eller när den hör takten fel, kan du trycka fram tempot själv. Tryck på **Tryck** i Live på varje slag, med musen, ett finger, eller mellanslag eller Enter medan knappen är markerad. Det första trycket är det första slaget i en takt.

- **Från det andra trycket** finns det ett tempo, från 40 till 240 slag i minuten, och varje tryck gör det mer exakt. Rutan på knappen lyser på varje slag.
- **Ett tryck till lite senare** hjälper mest. Raden under knappen säger hur länge slagen däremellan räknas rätt. Tryck sedan en gång till efter en minut.
- **En ny låt:** tryck bara igen. Två eller tre tryck räcker ofta för att det gamla tempot ska försvinna, fler om det nya ligger nära.
- **Halva** och **Dubbla** är till för när ljuset rör sig dubbelt så fort som musiken, eller hälften så fort.
- **Lyssna igen** glömmer trycken, och takten kommer från mikrofonen. Det händer också när ett annat projekt läggs på lamporna och när Lightshaders startar om.

Effekter med **Reagera på ljud** på, effekter gjorda med ljudnoder och Musiksynk följer trycken. Andra behåller sin egen **Hastighet**. Så länge ett framtryckt tempo gäller hittar Lightshaders på ljudstyrka, bas och trummor som passar det, och mikrofonen används inte. Knappar och paddar kan också trycka: [Vad en kontroll kan göra](#docs/inputs/what-a-control-can-do).

## Lager

**Lager** visas i Live när projektet på lamporna har grupper (Demo room har det). Ett lager spelar en effekt från biblioteket på en grupp, ovanpå det som Live spelar.

- **Lägg till ett lager** lägger till en rad med en grupp som inte har något lager än (den första gruppen när alla har ett) och effekten som spelas nu (Glow när ingen spelas). Varje rad har en grupp, en effekt, ett reglage för **nivå**, en på/av-knapp och knappar för att flytta upp, flytta ned eller ta bort. Raderna går också att dra.
- **Ordning:** den översta raden är det översta lagret. Ett lager täcker lagren och utseendet under det i proportion till sin nivå: vid 100 % syns bara lagret på sin grupp, vid 50 % blandas de till hälften var.
- **Toningar:** ett lager tonar in och ut på en halv sekund, när det läggs till, tas bort, slås på eller av. När dess effekt byts tonar den nya effekten in över den gamla; när dess grupp byts tonar lagret ut på den gamla gruppen medan det tonar in på den nya.
- **Högst 8 lager** per projekt. Varje projekt har sina egna lager, även medan ett annat projekt är på lamporna.
- **Pausade:** lager ritas inte medan en show spelas, medan lamporna är släckta eller medan WLED visar sitt eget utseende. På natten blir de mörka som allt annat, och avsnittet säger det.
- Ett lager vars grupp eller effekt har tagits bort markeras med rött och visar ingenting.
- **Tunga lager:** när lamporna går under 30 bilder per sekund i några sekunder visar avsnittet den uppmätta takten. Färre eller lättare lager tar den tillbaka till 40.
- I **Biblioteket** lägger lagerknappen på en effekt (**Spela på en grupp…**) till effekten som ett lager på gruppen du väljer.

Lager kan bara ändras från samma nätverk som Lightshaders. Musiksynkens val av effekt, **Spela** i Biblioteket och Claudes **lämna tillbaka** låter lagren vara som de är.

## Ljusstyrka och släckt

- **Ljusstyrka** gäller allt, även shower (och ljuskuben, där det finns en). Sänk den när ni ska se på film. Den är kvar där tills någon ändrar den.
- **Var den finns:** längst ner i menyn på en dator. På telefonen ligger den ovanför flikarna längst ner på skärmen, tillsammans med Lugnt och Släck. Den är dold där i Editor och Dokumentation.
- **Släck** släcker lamporna. Tryck igen, **Tänd**, för att tända.
- **Lämna tillbaka till WLED**, i **Inställningar**, gör att Lightshaders slutar sända. Styrenheterna visar då sitt eget sparade ljus tills någon väljer något i Lightshaders.

## Lugnt

**Lugnt** är en inställning i varje projekt, på från början och tänkt för arbetstid. Knappen slår av och på det för projektet på lamporna. Det tar bort blixtar och sänker farten:

- Musiksynk väljer bara effekter som är märkta som lugna, om det finns några i poolen.
- Effekter gjorda med noder går i 60 % av farten, och ingen lysdiod kan ljusna med mer än 25 % av full styrka på en tiondels sekund, eller mörkna med mer än 20 %.
- Fem klassiska effekter visas som lugnare, även när du spelar dem själv: Bloom och Confetti som Fireflies, Embers och Rain som Glow, och Comets som Aurora.
- 3D-effekterna går i ungefär 60 % av farten.

Ett tidsfönster under **Inställningar** > **Lugnt**, eller showen som spelas, kan slå på eller av Lugnt en stund; fliken Live säger det då och till när. Vad Lugnt av tillåter står i [Vad som fungerar på de här lamporna](#docs/calm/with-calm-off).

## Natt

På natten tonar lamporna ner till svart på ungefär 20 sekunder, och en ljuskub stängs av. På morgonen kommer allt tillbaka som det var. Tiderna ställs in under **Inställningar** > **Natt** och är 22:00 till 08:00 från början. I en installation utan projektet **Vårt kontor** är Natt av tills du slår på det.

Är du i rummet på natten trycker du på **Tänd en timme** i Live. **Släck igen** avbryter i förtid.

## Inställningar

**Hjälp vid pekaren**: håll pekaren stilla över en inställning, knapp, flik eller nodpinne, så säger en ruta vad den gör. Med tangentbordet: gå dit med Tab. Reglaget under **Utseende** stänger av rutorna i den här webbläsaren.

Kugghjulet längst ner i menyn öppnar **Inställningar**:

| Del | Vad den gör |
|---|---|
| Ditt namn | Visas vid ändringar du gör |
| Lämna tillbaka till WLED | Låter styrenheterna visa sitt eget ljus |
| På en telefon eller en annan dator | Adressen att öppna där (visas inte i en installation med projektet **Vårt kontor**) |
| Ljus / kontroller | Styrenheterna, med **Blinka** (en limegrön puls i 3 sekunder) och **Sök igen**. De läggs till i [Rummet](#setup) > **Enheter**, och de i **Vårt kontor** här, under **Hittade i nätverket** |
| Natt | Timmarna då ljuset är släckt |
| Plats och el | Används av effekterna för väder, dagsljus, norrsken och elpris |
