Riktvärden som gör en effekt behaglig i ett rum där folk arbetar, äter eller väntar, och vad slingor och rör med lysdioder kan och inte kan visa. För en scen eller ett dansgolv gäller annat: ha [Lugnt av](#docs/calm/with-calm-off) där.

## Riktvärden

| Vad | Riktvärde |
|---|---|
| Ändring i en lysdiod | Högst 30 % av full ljusstyrka på 0,1 sekund. Snabbare ser ut som blinkande |
| Rörelse genom rummet | Upp till ungefär 1 m/s. 0,1 till 0,5 m/s känns lugnt |
| Andel av rummet som lyser | Mest mörkt, med några lysande områden. Ett jämnt, lugnt ljus går bra som arbetsljus |
| Kanter | Mjuka, över 0,3 m eller mer |
| Färger | 2 till 4 åt gången, nära varandra i kulör eller med mörker emellan |

## Vad som syns i rören

- **Tunna linjer med inget emellan.** Det mesta av ytan mellan rören är tom. En form behöver vara ungefär så bred som avståndet mellan två rör för att märkas. En liten prick hamnar ofta mellan dem.
- **Rörelse mellan rören** fungerar när ljuset passerar det ena röret efter det andra: en våg, en ring från mitten eller en fläck som vandrar. Använd **Världen** som rum.
- **Text, bilder och fina mönster** går inte att läsa.
- **Mörka färger** finns inte i ljus. Brunt ser orange ut och grått ser vitt ut, bara svagare.
- **De lägsta nivåerna** är få. Varje färg har 256 steg och gammakurvan använder få av dem till mörka värden, så en mycket långsam toning nära svart syns som små steg.

## Vad Lugnt gör

**Lugnt** är en inställning i varje projekt. Det är på från början i varje nytt projekt. Knappen bredvid **Släck** slår av och på det för projektet på lamporna; dess verktygstips namnger projektet. För effekter gjorda med noder eller kod gäller:

- Klockan går i 60 % av farten.
- En lysdiod kan ljusna med högst 25 % av full styrka på 0,1 sekund, och mörkna med högst 20 %. Från mörkt till fullt tar det minst 0,4 sekunder, och från fullt till mörkt minst 0,5.

Fem blixtrande inbyggda effekter [ersätts av lugnare](#docs/live/calm), och de inbyggda 3D-effekterna går i ungefär 60 % av farten.

För dina egna effekter är det ett skyddsnät. Snabba mönster blir suddiga i stället för skarpa, så det är bättre att bygga effekten lugn från början och granska den i förhandsvisningen både med och utan Lugnt.

När Lugnt är på väljer Musiksynk bara effekter märkta som lugna. För en effekt gjord i nodstudion är det reglaget **Lugnt** som avgör.

Med Lugnt på tonar varje klippkant på [tidslinjen](#docs/timeline) i minst 0,3 sekunder, och reglage och knappar på fliken [Ingångar](#docs/inputs) mjukas upp.

## När Lugnt är på

**Inställningar** > **Lugnt**, under **Natt**, har Lugnt för projektet som är öppet i editorn (oftast det på lamporna): reglaget och upp till 4 tidsfönster. Notisen om Lugnt på fliken Live öppnar det. Ett fönster slår på eller av Lugnt från en tid till en annan, till exempel av från 22:00 till 02:00 för en klubbkväll. Ett fönster kan gå över midnatt. Utanför alla fönster gäller reglaget.

- Ett tryck på **Lugnt** inom ett fönster gäller tills fönstret slutar. **Inställningar** > **Lugnt** säger vad som gäller nu och varför, till exempel "Nu: på (gäller till 01:00)".
- En cue i en show kan slå på eller av Lugnt tills showen stoppas: **Lugnt från den här cuen** i cue-redigeraren.
- Byte till ett annat projekt byter till det projektets Lugnt. Förhandsvisningen av ett annat projekt använder dess eget Lugnt.
- Fliken Live säger när ett tidsfönster eller en show bestämmer Lugnt, och till när.

## Med Lugnt av

Inget mjukas upp. Bara för projekt där det är meningen, aldrig där folk arbetar under lamporna.

- Shower: en toning på 0 är ett klipp, och två klipp som möts klipper från det ena till det andra.
- Reglage och knappar kommer fram som de är, utan uppmjukning.
- Musiksynk väljer bland alla effekter i sin pool.
- En knapp kan **blixtra** en färg över alla lampor medan den hålls. En sådan knapp kan bara sparas i ett projekt där Lugnt kan vara av.
- Effekter gjorda med noder eller kod går i full fart utan gräns för hur fort en lysdiod ändras. Nodstudions exempel **Strobe** blixtrar 8 gånger i sekunden.
- Claude kan spela effekter som blixtrar. De mäts och märks fortfarande när de sparas.

## Begränsa blixtarna

**Inställningar** > **Stroboskopgräns** sätter ett tak för hur många blixtar i sekunden som når lamporna, vad som än gör dem: en effekt, ett lager, en cue, en knapp eller ett ljusstyrkereglage. Den är en inställning i det öppna projektet, skild från Lugnt och av från början. 3 i sekunden är den vanliga gränsen för ljuskänsliga.

- En blixt är en synlig ökning (10 % eller mer) efter en lika stor minskning, i en lampa eller i rummet som helhet. Rött, grönt och blått räknas var för sig, och ljuset som helhet också: ett byte mellan färger som aldrig blir mörkt kan därför ske upp till tre gånger så ofta. Slingor som turas om med mörker emellan räknas ihop; ett jämnt löpljus från slinga till slinga går igenom.
- Den första blixten kommer direkt. En som kommer för tätt är mörk tills det är dess tur, och utelämnas om den är över då. Ett stroboskop över gränsen missar därför blixtar, och ett precis vid den en del, mest korta: håll det lite långsammare än gränsen, eller sätt gränsen ett steg högre om lokalen tillåter det. Långsamma ändringar och jämnt ljus går igenom oförändrade.
- Inget kommer efteråt av sig självt: en blackout är svart direkt.
- **Inställningar** säger till medan blixtar hålls tillbaka.

Gränsen gäller det som Lightshaders ritar. Den når inte WLED:s egna effekter, en projektors bild, ett annat ljusbord eller en armaturs eget stroboskop: en stroboskopkanal som hålls i Patch blixtrar i sin egen takt. Tidslinjens förhandsvisning visar blixtarna utan gränsen, en film visar dem med den.

**Strålar som rör sig räknas inte.** Varje gång en stråle sveper förbi en punkt i röken, på en vägg eller i publiken blixtrar det där, även om lampan lyser hela tiden. Flera rörliga huvuden som sveper över samma punkt läggs ihop. Gränsen räknar hur varje lampa och rummet ändras i ljusstyrka, inte vart strålarna pekar, så snabb pan och tilt kan ge fler blixtar än gränsen säger. Med rörliga huvuden: svep långsamt, och håll dem stilla medan de andra lamporna blixtrar.

Gränsen minskar risken men är ingen garanti för en känslig person: sätt upp en skylt också.

## Bygg den lugn

- **Använd Smoothstep i stället för Step eller If** till kanter i rummet.
- **Multiplicera tiden med ett litet tal.** Börja med 0,1 och gå uppåt.
- **Använd Noise med 1 eller 2 oktaver.** Fler oktaver ger små detaljer som flimrar när de rör sig.
- **Sätt Smooth eller Slew Limit efter ljud och sensorer.** Deras värden hoppar.
- **Låt takten ändra storlek eller färg lite** i stället för att tända och släcka.
- **Multiplicera med present** när du använder en Person-nod, så att ljuset tonar när någon kommer eller går.

## Granska den

1. Titta på förhandsvisningen i minst en minut. Ett problem kanske bara kommer en gång per varv.
2. Stäng av Lugnt och titta igen, om det inte stör någon: Lugnt gäller även lamporna för projektet som är på dem.
3. Spela den på lamporna och arbeta under den ett tag. Ljus som ser milt ut på en skärm kan vara starkt i ögonvrån.

En förhandsvisning gjord via [Claude](#docs/claude) mäter effekten utan Lugnt. Den mäter det som bilden visar. Innan en effekt sparas eller spelas för första gången mäts 60 sekunder av den. Över någon av de här gränserna kan Claude spara effekten men, medan projektets Lugnt är på, inte spela den:

| Mått | Vad det räknar | Gräns |
|---|---|---|
| Blinkande | Lysdioder vars ljusstyrka ändras med mer än 30 % inom 0,1 sekund, i genomsnitt över tiden | 2 %, och helst under 1 % |
| Blixt | Lysdioder som ljusnar med 30 % av full styrka eller mer inom samma 0,1 sekund. En gång räcker | 15 % |
| Flimmer | Lysdioder som går upp och ner med 8 % av full styrka eller mer, tre gånger inom en sekund | 10 % |
