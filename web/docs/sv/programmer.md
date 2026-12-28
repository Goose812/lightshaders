I **Programmering** väljer du lampor i rummet och säger vad de ska göra: den här nivån, den här färgen, peka dit. Det läggs över det som spelas. Du ser det på sidan först, och lägger det på lamporna när du vill.

Sidan finns i menyn under Live, och bara på samma nätverk som Lightshaders.

## Välj lampor

Klicka på en lampa i planen eller i 3D-vyn. Skift-klick eller Ctrl-klick lägger till en, eller tar bort den igen. Med **Lasso** på drar du runt lamporna du vill ha; i 3D gör ett drag med Skift samma sak. Esc väljer inga.

- **Alla**, **Samma sort** och **Varannan** väljer bland lamporna. **Varannan** en gång till tar de andra.
- **Nära en punkt…** väljer alla lampor inom så många meter från platsen du klickar på, sett uppifrån.
- **Grupper** väljer en grupp från **Rummet › Grupper**, även en som bara har några av en slingas lysdioder.
- **Lista** har alla lampor med namn och ett sökfält. Där kan allt väljas med tangentbordet.

## Ställ in värden

De valda lampornas värden finns till höger om rummet. Ett värde som du inte har ställt in säger **som det spelas** eller **från Patch**. **olika** betyder att lamporna har olika värden; de behåller dem tills du ändrar det värdet. **×** bredvid ett värde släpper det.

- **Nivå** ensam är en andel av det som spelas: vid 50 % fortsätter effekten med halva styrkan.
- **Färg** tar platsen för det som spelas på de lamporna. Utan en egen nivå är den på 100 %.
- **Armatur** har det som armaturernas profil ger: zoom, gobo, prisma och så vidare. Strobområden och funktioner som omstart eller lampa finns inte där, för programmeringen skickar dem aldrig.

**Toning** högst upp är hur lång tid en ändring tar på lamporna. **Ångra** (Ctrl+Z) tar tillbaka dina ändringar på sidan, den senaste först, även en palett, ett ljusläge du har hämtat eller **Töm allt**. Har någon annan ändrat samma sak sedan dess får det vara kvar, och sidan säger det. I färgväljaren ger **Avbryt** tillbaka det som varje lampa hade.

## Rikta rörliga huvuden

Välj huvudena, tryck på **Rikta** och klicka eller dra i rummet. Alla huvuden pekar på den platsen, hur de än hänger eller står. **Höjd** säger hur högt över golvet platsen är: **1,5 m** är ungefär ett ansikte.

- **Vänd** vrider huvudena åt andra hållet till samma plats. De står kvar så när du flyttar punkten.
- Ett huvud som inte når platsen vrider sig så nära det kan, och nämns under knappen.
- En armatur med flera ljusceller kan inte riktas än. Ställ in dess **Pan** och **Tilt**.
- Ett huvud utan plats i rummet kan inte riktas. Ställ in **Pan** och **Tilt**, eller placera det i **Rummet › Placering**.

Huvuden hoppar aldrig: de rör sig under toningen, på minst en halv sekund, och på två sekunder med Lugnt på.

## Låt huvudena röra sig

**Vart de pekar** har tre sätt att rikta:

- **Punkt:** huvudena står still, som ovan.
- **Bana:** huvudena rör sig av sig själva längs en **Cirkel**, en **Linje** eller **Punkter**. Dra i de runda handtagen på planen för att ändra formen, eller i korset för att flytta den. **Ett varv** är hur lång tid en runda tar. **Spridning** 100 % fördelar huvudena jämnt längs banan, 0 % håller dem ihop.
- **Person:** huvudena följer någon som sensorn ser: den som är **Närmast** en plats, eller den som kom **Först hit**. När personen går väntar huvudena i 4 sekunder och stannar sedan, eller går till en plats du väljer. Sidan säger hur många sensorn ser nu.

I Blind visar sidan var rörelsen börjar. Den startar när du lägger den på lamporna. Alla tre kan sparas som paletter och ljuslägen, så att en cue kan starta en rörelse.

Ett huvud vrider sig bara så fort det kan. Är banan för snabb hamnar det efter och genar i hörnen: ge det ett längre varv. Med Lugnt på vrider sig huvudena med en tredjedel av farten.

En effekt kan också rikta huvuden, med noden **Aim** i editorn. Den rör bara huvuden som har **Effekter får rikta den** påslaget i **Utgångar › Patch**.

## Blind och på lamporna

Raden högst upp säger vilket som gäller. I **Blind** visar bara den här sidan vad du gör. **Lägg det på lamporna** tonar in det över det som spelas, och därefter syns varje ändring direkt. **Tillbaka till Blind** ger tillbaka lamporna till det som spelas; dina värden är kvar på sidan.

Det börjar i Blind, varje gång Lightshaders startar och varje gång ett annat projekt läggs på lamporna. **Släck**, natt, ljusstyrkan och Peka ut bestämmer fortfarande över det.

Det finns en programmering för varje projekt. Andra som har sidan öppen ser och ändrar samma värden, och högst upp på sidan står vem som ändrade något senast. Den är tom efter en omstart: spara det du vill ha kvar som ett ljusläge.

**Töm de valda** släpper de valda lamporna, **Töm allt** släpper allt. **Behåll i Patch…** gör pan, tilt och de andra armaturvärdena till armaturernas egna, och de håller dem vad som än spelas.

## Paletter

En palett är en färg, en position eller en stråle (zoom, gobo och så vidare) med ett namn. Välj lampor som har värdet och tryck på **Spara** i dess kolumn. Klicka på en palett för att ge den till lamporna du har valt. Lamporna du sparade den från använder den därefter.

Det som använder en palett följer med när den ändras. Rikta huvudena mot den nya platsen, välj **Uppdatera från de valda** i menyn för positionen ”Sångaren”, så pekar alla ljuslägen som använder den dit. Är ett av dem på lamporna frågar sidan först.

## Ljuslägen

Ett ljusläge är allt som finns i programmeringen, med ett namn. **Spara** under **Ljuslägen** gör ett, och spelaknappen lägger det på lamporna med sin egen toning. Ett ljusläge spelas åt gången, tills du stoppar det. Det kommer tillbaka efter en omstart.

- Det du har i programmeringen ligger över ljusläget.
- Medan en show spelas väntar ljuslägets nivå och färg. Positionerna är kvar.
- För att ändra ett ljusläge: **Hämta till programmeringen** i dess meny, ändra det och välj **Spela in igen…**. Det tar platsen för det som fanns i programmeringen; **Ångra** ger tillbaka det.
- **Live** säger när ett ljusläge eller programmeringen ligger över det du väljer där, och kan stänga av det.
- Bara projektet som är på lamporna kan spela ett ljusläge.

## Cuelistor

En cuelista spelar ljuslägen i ordning, ett **GO** i taget. Du gör dem under fliken **Cuelistor** och spelar dem på **Live**. De två raderna bredvid flikarna har en ruta för varje lampa: **Nu** är det som är på lamporna, **Nästa** är det som nästa GO ger. Ju fullare ruta, desto starkare ljus. Peka på en ruta för att se lampans namn, färg och nivå.

**Vrid huvuden i mörkret** är för rörliga huvuden. Ett huvud som är mörkt i en cue vrider sig till sin nästa cue i listan innan den kommer, så att ingen ser det svänga. Det är av tills du slår på det för en lista.

- Ett huvud som en cue tonar ner står stilla tills det är mörkt, utom när cuen har en position för det.
- Huvudet går när cuen har tonat in och huvudet har varit mörkt i en halv sekund, och långsammare när Lugnt är på. Ett helt märke under rutan i **Nästa** betyder att det är på plats, ett halvt att det är på väg.
- Position, zoom, gobo och färghjul går i förväg. En färg som blandas av rött, grönt och blått kommer med sin cue.
- Ett huvud som en annan lista eller programmeringen använder lämnas i fred.
- Om något annat tänder ett huvud som har gått i förväg, eller ett som fortfarande tonas ner, vrider det sig först tillbaka i mörkret. Det ljuset kan komma några sekunder sent, en gång för varje cue, så en kort blixt kanske inte syns alls. En streckad ruta i **Nu** är ett sådant huvud, eller ett som är mörkt på grund av ett spärrat område.
- Om du trycker på GO innan huvudet är på plats fortsätter det därifrån, och resten av vridningen syns.
