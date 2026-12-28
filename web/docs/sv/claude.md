Berätta för din egen Claude hur ljuset ska se ut, så gör den effekten i Lightshaders. Effekten kan sedan återanvändas och ändras som alla andra. Att göra och spara en effekt ändrar ingenting på lamporna.

## Anslut din Claude

Du behöver vara på samma nätverk som Lightshaders och ha Claude Code eller Claudes skrivbordsapp på datorn. Det här görs en gång. claude.ai i webbläsaren och telefonappen kan inte ansluta.

{{connect}}

Fråga sedan Claude: "Vilka effekter finns i Lightshaders?" Svarar den med en lista fungerar anslutningen.

## Vad du skriver

Beskriv vad som ska synas, var i rummet och hur fort. Några exempel:

- Gör en långsam soluppgång i rummet: djupt rött i ena änden som går över i varmt gult på 40 sekunder. Kalla den Soluppgång.
- Gör en effekt med några mjuka blå ljus som vandrar runt i rummet. Mest mörkt.
- Ändra Soluppgång: gör den svagare och mer orange.
- Gör en som Soluppgång, fast långsammare.
- Spela Soluppgång på lamporna. Och senare: Sätt tillbaka det som var på innan.

"Ändra den" ändrar samma effekt. "Som den, fast långsammare" gör en ny och lämnar den första som den är.

När Lugnt är på tar allt i effekten ungefär 1,7 gånger så lång tid: 40 sekunder blir 67. En förhandsvisning täcker högst 60 sekunder.

Claude provar effekten i en förhandsvisning: bilder av rummet ovanifrån vid åtta tillfällen, varje rör över tid och en mätning av ljusstyrka och flimmer. Du kan be att få se förhandsvisningen eller ändra något innan den sparar. Att spara tar oftast 5 till 40 sekunder, eftersom effekten mäts först. Det kan också ta så lång tid första gången en effekt spelas.

Claude sparar effekten under ditt namn, så säg ditt förnamn om den frågar. Använd samma namn nästa gång: en effekt kan bara ändras av en Claude som anger namnet den sparades under. Namnet är ingen inloggning. Vem som helst kan skriva vilket namn som helst, och det visas på sajten.

## Var effekten hamnar

- **I Biblioteket**, under **Dina**, i det projekt som är på lamporna. Där Musiksynk finns: den ligger inte i musikpoolen, så Musiksynk väljer den inte. Om någon slår på **I poolen** turas den om med de andra effekterna till alla låtar, eftersom den [saknar genrer](#docs/library/the-music-pool).
- **I editorn.** Länken du får av din Claude öppnar effekten i [nodstudion](#docs/editor), där allt går att ändra för hand.
- **Som en `.ledshader`-fil** på datorn som kör Lightshaders. Filen uppdateras när effekten ändras, byter namn när effekten gör det och finns kvar om effekten tas bort ur Biblioteket. Claude kan ge dig filen, och den kan [importeras igen](#docs/library/share-as-a-file).

Om namnet är upptaget får den nya effekten en siffra efter sig. Det kan finnas högst 200 effekter gjorda på det här sättet. Därefter måste någon ta bort några i Biblioteket.

## Vad Claude kan och inte kan göra

| | |
|---|---|
| Läsa | Guiden, noderna, effekterna och vad som är på just nu |
| Förhandsvisa | Alla effekter utom dem med livedata, utan att visa dem på lamporna |
| Spara | Nya effekter, och ändringar i effekter den har gjort under samma namn |
| Spela | En effekt ur Biblioteket, när du ber om det, och sätta tillbaka det som var på innan |
| Inte alls | Ta bort effekter. Ändra ljusstyrka, Lugnt, inställningar, enheter, projekt, shower eller utgångar |

Det är servern som ser till att reglerna följs.

### När en ändring blir en kopia

Originalet lämnas som det är, och ändringen sparas som en ny effekt, om originalet:

- inte är gjort via Claude, eller är gjort under ett annat namn
- senast sparades på sajten under ett annat namn, eller utan namn i **Inställningar**
- är på lamporna just nu
- ligger i musikpoolen, i ett lager, i en show eller spelas av en knapp i [Ingångar](#docs/inputs).

På så sätt syns en ändring från Claude aldrig på lamporna av sig själv.

Om du har ändrat effekten på sajten under samma namn måste Claude hämta den nya versionen innan den kan spara. Dina egna ändringar går inte förlorade.

### När en effekt inte spelas

- En show spelas, ljuset är släckt, det är natt eller WLED styr.
- Mätningen säger att effekten blinkar. Den omfattar det som bilden visar, och 60 sekunder av effekten innan den spelas. Effekten sparas, men måste göras lugnare innan Claude kan spela den medan projektets Lugnt är på. Med Lugnt av kan Claude spela den. Gränserna står i [Vad som fungerar på de här lamporna](#docs/calm/check-it).
- Det är en av de inbyggda effekterna Bloom, Embers, Confetti och Comets, som ligger över gränserna, eller en effekt med livevideo (NDI), som inte går att mäta. De kan spelas från [Biblioteket](#library).
- Mätningen kunde inte slutföras, för att datorn var upptagen eller effekten är tung. Be Claude försöka igen eller göra effekten enklare.

Medan en effekt som en Claude har startat är på lamporna begränsar Lightshaders också hur fort varje lysdiod får ändras, ifall mätningen har missat något. Samma effekt spelad från sajten begränsas inte.

### Sätta tillbaka

Claude kan sätta tillbaka det som var på före den första effekten den spelade. Det går inte längre om en person har valt något annat under tiden, eller om Lightshaders har startat om. Välj i stället det du vill ha i [Live](#live) eller Biblioteket. Där Musiksynk finns är det det vanliga valet.

## När det inte fungerar

| Vad som händer | Orsak och åtgärd |
|---|---|
| Claude når inte Lightshaders | Datorn är inte på samma nätverk som Lightshaders, eller så döljer ett VPN det lokala nätverket. Öppna adressen ovan i webbläsaren: om sajten inte öppnas där kan Claude inte heller ansluta |
| Sajten öppnas inte för någon | Datorn som kör Lightshaders är avstängd eller startar om. Då visar styrenheterna sitt eget ljus |
| Du använder claude.ai i webbläsaren eller telefonappen | De ansluter från Anthropics servrar och når inte ditt lokala nätverk. Använd Claude Code eller skrivbordsappen. Effekterna går ändå att spela från telefonen i [Biblioteket](#library) |
| Claude säger att den saknar verktyg för Lightshaders | Starta en ny konversation efter anslutningen. I Claude Code visar `/mcp` anslutningen. Kontrollera i skrivbordsappen att tillägget är påslaget |
| Du frågar i en molntjänst | Den når inte datorn. Fråga din egen Claude |
| Det fungerade förut men inte nu | Adressen kan ha ändrats. Jämför med den ovan, och ändra den i tilläggets inställningar eller lägg till den på nytt i Claude Code |
