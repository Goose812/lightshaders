Den här sidan följer signalen från en låt till lysdioderna: vad som räknas ut, var och i vilken ordning.

![Uppgifter om låten går till Musiksynk, som väljer effekt. Sensorer, ljud och kontroller går också till effekten. Färgerna passerar ljusstyrka, natt, gamma och strömbudget och går över DDP till styrenheterna och deras slingor.](img/flow-sv.svg)

## Ett program, 40 bilder i sekunden

Lightshaders är ett program på en dator på ditt nätverk. Var 25:e millisekund räknar det ut en färg för varje lysdiod och skickar alla till styrenheterna. Styrenheterna räknar inte ut något: de visar den senaste bilden de fick.

Bilderna skickas med DDP, ett enkelt protokoll för pixlar över UDP, med upp till 480 lysdioder i ett paket. UDP skickar inte om paket som försvinner. Ett förlorat paket betyder att en del av ett rör behåller sin färg till nästa bild, 25 ms senare.

Om programmet stannar väntar WLED i styrenheterna i ungefär 2 sekunder och går sedan tillbaka till sitt eget sparade ljus.

## Var varje lysdiod hänger

[Placeringen](#docs/mapping) ger en position i meter för varje lysdiod: x och y längs planritningen och z nedåt från taket. Slingorna ritas i Rummet eller skannas med en kamera. En effekt i världskoordinater använder de positionerna. En våg som rör sig längs x passerar därför varje rör där det faktiskt hänger, hur röret än böjer sig.

![Ett rum med fem rör ovanifrån, med x- och y-axeln i meter, den första lysdioden i varje rör och rummets mitt](img/room-sv.svg)

## Från låt till scen

Så här gör Musiksynk, i en installation som har det.

1. **Låten.** Var femte sekund frågar Lightshaders en tjänst vad som spelas i rummet.
2. **Fakta om den.** Genre, år och album kommer från iTunes katalog, tempo och längd från Deezer.
3. **Kandidater.** När Lugnt är på deltar bara poolens lugna effekter, om det finns några. Genren ger en klassisk effekt, till exempel Embers för rock och Aurora för klassiskt. Den är en kandidat om den deltar, och det är även alla effekter med en genre som passar och alla effekter utan genrer som personer eller Claude har gjort (inte inbyggda effekter utan genrer). Bara om det inte ger något används vad som helst i poolen.
4. **Valet.** Ett tal som räknas fram ur låtens id väljer en av dem. Samma låt får samma effekt tills poolen ändras.
5. **Ord i titeln** (eller i albumets namn, om titeln inte har några) går före i två fall: ord om eld ger Embers och ord om vatten ger Rain som klassisk effekt, i stället för genrens. Andra ord lägger detaljer ovanpå, högst två: stjärnor, snö, kärlek, sol eller storm. Lugnt tar bort de tre sista.
6. **Takten.** Tempot flyttas till mellan 70 och 180 BPM genom att dubblas eller halveras. Det multipliceras sedan med 0,6 till 1,4 efter effektens **Hastighet**: 50 behåller låtens tempo. En klocka går i resultatet och ger effekten slag och takter. Lightshaders lyssnar inte på musiken för det.

Låtar tonar över på 1 sekund, och ljuset dämpas under de sista 8 sekunderna av en låt. Om ingen ny låt börjar fortsätter samma effekt i vanlig styrka.

## Från omslag till färger

1. Omslaget krymps till 64 × 64 pixlar.
2. Pixlarna sorteras i 8 grupper med liknande färger (viktad k-means). Färgstarka pixlar räknas mer än grå.
3. Nästan svarta grupper tas bort och grått blir vitt. Resten görs mer mättade, eftersom bleka färger ser vita ut i lysdioder.
4. Upp till 5 färger behålls. Är de färre än 3 läggs närliggande kulörer till. Ett helsvart omslag ger bärnsten.

När **Egna färger** är på räknas scenen ut som vanligt, och sedan flyttas varje lysdiod till den närmaste av dina färger. Mellan två mycket olika färger dämpas den lite, så att gränsen inte blir hård.

## Hur en graf räknas ut

En graf översätts till en lista med numpy-operationer, sorterad så att varje nod kommer efter dem den behöver. Varje operation arbetar med alla lysdioder i ett rör på en gång. Det som bara beror på positionen räknas ut en gång, när effekten startar. Resten räknas ut i varje bild. Noder som inte leder till Output hoppas över.

När du ändrar en graf som är på lamporna fortsätter klockan och noderna med minne där de var, så ljuset hoppar inte.

## De sista stegen före lysdioderna

1. **Lugnt** begränsar hur fort en lysdiod kan ljusna och mörkna, för effekter gjorda med noder.
2. **Övertoning.** Ett byte av läge tar 0,5 sekunder, och från en effekt i Biblioteket till en annan 0,3.
3. **Ljusstyrka och natt** multipliceras med allt. På natten går faktorn till 0 på ungefär 20 sekunder.
4. **Gamma 2,2.** Lysdioder ger ljus i proportion till talet de får, men ögat ser skillnader i mörkt ljus bättre än i starkt. Kurvan gör att halva ljusstyrkan ser ut som hälften.
5. **Strömbudget.** Finns det en räknas strömmen ut och lysdioderna dämpas om den är över gränsen.
6. Värdena avrundas till 8 bitar per färg och skickas.

## Kuben

Vissa installationer har också en ljuskub. Den får inga bilder. Den kör en egen effekt i WLED. Lightshaders byter den effekten till ett långsamt vattenmönster i rummets färger, ställer in ljusstyrkan och tänder och släcker kuben. Dess mikrofon skickar ljudnivåer som effekter kan använda.
