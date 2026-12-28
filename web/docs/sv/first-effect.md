Den här guiden går från en tom graf till en sparad effekt: mjuka ljusfläckar som driver långsamt genom rummet i effektens färger. Den tar ungefär tio minuter. Ingenting syns på lamporna förrän i sista steget.

Ha editorn öppen i ett andra fönster bredvid den här sidan, eller växla mellan flikarna: fliken Dokumentation öppnas där du var.

![Panner går in i Noise. Noise går in i Palette och Smoothstep. Palette går in i Output Color, Smoothstep i Output Brightness.](img/graph.svg)

En graf läses från vänster till höger. Den räknas ut för varje lysdiod, 40 gånger i sekunden, och **Output** ger lysdioden dess färg och ljusstyrka. Noderna har engelska namn även i den svenska editorn.

## Börja med en tom graf

1. Öppna [Biblioteket](#library) och tryck på **Ny i nodstudion**. Då får du en ny effekt, och knappen högst upp till höger heter **Spara i biblioteket**. Heter den **Spara ändringar** håller du på att ändra en effekt som redan finns.
2. Välj **Tom graf (bara Output)** i **Börja från…**. Förhandsvisningen är vit: alla lysdioder lyser fullt.
3. Dra noden **Output** åt höger i dess rubrik, så att det finns plats.

## Gör ljusfläckar

1. Dra från Outputs pinne **Brightness** till en tom yta till vänster. En meny öppnas. Skriv `smoothstep` och tryck Enter. Noden kopplas till Output av sig själv och rummet blir mörkt.
2. Ställ in **Min** till `0.5` och **Max** till `0.8` i detaljpanelen till höger. Värden under 0,5 blir mörka, värden över 0,8 lyser fullt, och däremellan blir kanten mjuk.
3. Dra från Smoothsteps pinne **X** till en tom yta. Skriv `noise` och tryck Enter. Nu syns stillastående vita ljusfläckar.
4. Ställ in **Octaves** till `1`. Fläckarna tappar sina små detaljer och blir mjukare.

Noise ger varje punkt i rummet ett värde mellan 0 och 1, och punkter nära varandra får liknande värden. Smoothstep släpper bara igenom de högsta, så det mesta av rummet är mörkt.

## Få dem att röra sig

1. Dra från Noise pinne **Position** till en tom yta. Skriv `panner` och tryck Enter.
2. Ställ in **Speed** till `0.15`, `0` och `0.1`.

Panner flyttar positionerna innan Noise läser dem. Den första siffran låter mönstret driva längs x i 0,15 m/s, eller 0,09 m/s när Lugnt är på. Den tredje rör sig genom bruset i höjdled, och då ändrar fläckarna form medan de driver.

## Ge dem färg

1. Klicka på en tom yta och tryck **Home** för att se hela grafen.
2. Dra från Outputs pinne **Color** till en tom yta. Skriv `palette` och tryck Enter. Alla fläckar får samma färg.
3. Dra från Noise utgångspinne till Palettes pinne **X**. Nu skiftar färgen inom varje fläck.

Palette har skivomslagets färger, så effekten byter färg med musiken. I en installation utan Musiksynk har den fasta färger. När Musiksynk spelar effekten och **Egna färger** är på används dina färger i stället.

## Spara och spela

1. Skriv ett namn, till exempel `Slow drift`.
2. Slå på **Lugnt** i editorn. Syns det inte trycker du först på **Alternativ**. Det märker effekten som lugn.
3. Slå på **Musiksynk får välja den** om Musiksynk också får spela effekten. Det är av från början. En effekt [utan genrer](#docs/library/the-music-pool) turas om med de andra effekterna i poolen, låt för låt.
4. Tryck på **Spara i biblioteket**.
5. Öppna [Biblioteket](#library), leta upp effekten under **Dina** och tryck på **Spela**. Nu syns den på lamporna.

Märkningen är ett löfte från den som gjorde effekten, inte en mätning. Den här håller det: när Lugnt är på ändras ingen lysdiod med mer än ungefär 10 % av full styrka på en tiondels sekund, och gränsen är 30 %. De andra riktvärdena står i [Vad som fungerar på de här lamporna](#docs/calm).

## Ändra den

Tryck på **Ändra** på effekten i Biblioteket och prova ett värde i taget:

| Ändring | Resultat |
|---|---|
| Smoothstep **Min** `0.4` | Mer av rummet lyser |
| Noise **Scale** `0.5` | Dubbelt så stora fläckar |
| Panner **Speed** `0.05, 0, 0.05` | Långsammare rörelse |
| Noise **Octaves** `3` | Fler detaljer i fläckarna, och snabbare ändringar |
