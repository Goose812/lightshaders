I assistentpanelen kan en Claude hjälpa till med hela uppsättningen: grupper, reglage och knappar, lager, shower, armaturer, projektionsscener, ljuslägen och cuelistor, förutom effekter. Du ser varje ändring när den görs och kan ångra den med ett klick.

Öppna den med **Assistent**, sist i menyn. Den ligger kvar bredvid sidan medan du arbetar. Den finns bara på samma nätverk som Lightshaders.

## Anslut Claude

Claude Code är ett eget program från Anthropic. Det behöver ett eget Claude-konto: betalplanerna innehåller det, gratisplanen gör det inte. Det finns två sätt:

- **Din egen Claude.** Öppna panelen, eller **Rummet › Assistent**, och följ stegen under **Anslut Claude**. I dem finns en inställningsnyckel, och det är den som ger Claude de extra verktygen. Claudes skrivbordsapp fungerar också: klistra in nyckeln i tilläggets inställningar. Alla på samma nätverk kan se nyckeln där. **Gör en ny nyckel** i **Rummet › Assistent** stoppar alla Claude som använder den gamla.
- **Terminalen i panelen**, på datorn som kör Lightshaders. Se [nedan](#docs/assistant/the-terminal).

En Claude som är ansluten utan nyckeln kan göra och spela effekter, som det står i [Be din Claude om en effekt](#docs/claude).

## Vad du skriver

- Gör en grupp av vänstra halvan av rummet och kalla den Vänster.
- Gör vänster sida blå och höger sida röd, och låt dem byta plats fram och tillbaka, med farten på reglage 3.
- Gör en show på två minuter som börjar med den effekten och långsamt tonar över till något varmt.
- Lägg till åtta RGBW-armaturer i universumet Front, från adress 1.
- Gör ett ljusläge för ett tal: de två främre rörliga huvudena på talarstolen i varmvitt, och resten av rummet på 20 procent blått.
- Vad används reglage 3 till?

Reglagen räknas som på skärmen: reglage 3 är det tredje på kontrollpanelen på skärmen, om du inte säger att du menar en MIDI-enhet.

## Direkt på lamporna

Den här strömbrytaren högst upp i panelen avgör om Claude får ändra det som lamporna visar. Den är av varje gång Lightshaders startar.

| | Av | På |
|---|---|---|
| Göra något nytt som inget använder än | Ja | Ja |
| Ändra något som inte används | Ja | Ja |
| Ändra något som lamporna använder nu, ett lager, eller armaturer i projektet på lamporna | Nej | Ja |
| Göra ett reglage eller en knapp som gör något av sig själv, till exempel styr ljusstyrkan | Nej | Ja |
| Ställa in lampor i programmeringen när den är i Blind, och spara ljuslägen, paletter och cuelistor | Ja | Ja |
| Spela en effekt, ett ljusläge eller en cuelista, eller lägga programmeringen på lamporna | Nej | Ja |

Andra projekt går alltid att ändra, eftersom inget i dem når lamporna. Med strömbrytaren på gäller fortfarande [reglerna för att spela en effekt](#docs/claude/when-an-effect-isnt-played): inget som blinkar när Lugnt är på, och inget på natten eller under en show.

## Vad den har gjort

Listan i panelen visar vad Claude har ändrat, senaste först, och vad som nekades och varför. Under **Vad den fick veta** ser du det exakta svaret den fick. **Visa** öppnar sidan där det finns. Med **Följ med** på gör sidan det av sig själv, tills du går någon annanstans eller har något osparat.

**Ångra** tar tillbaka det som fanns innan. Det går inte när:

- samma sak har ändrats sedan dess, eftersom den ändringen skulle gå förlorad. Är det Claude som gjorde den, ångra den senare ändringen först
- något använder det som gjordes: en effekt som är på lamporna eller i en show, en grupp eller ett reglage som en effekt använder, eller armaturer som har placerats eller lagts i en grupp
- ändringen är för gammal: listan sparar de senaste 200 raderna.

Claude arbetar i samma [programmering](#docs/programmer) som du. Den måste läsa vad som finns där innan den ändrar något, och listan säger när den har ersatt något som var inställt. **Ångra** tar tillbaka det.

Den kan läsa vilka områden som är spärrade för de rörliga huvudena, men inte ändra dem.

Claude kan inte ta bort något. Fråga den vad som bör tas bort, och gör det själv.

## När ni båda ändrar något

Om Claude sparar en grupp, ett reglage eller en show som du har öppen tar sidan den nya versionen. Har du osparade ändringar i grupperna eller kontrollerna behålls båda när du sparar. Sidan frågar bara när ni har ändrat samma sak, eller samma show: fortsätt redigera, använd deras eller spara din. Claude kan i sin tur inte spara över något som har ändrats sedan den läste det.

## Terminalen

På datorn som kör Lightshaders kan panelen också köra Claude Code, med ditt eget konto. Slå på det under **Rummet › Assistent**, där du också ser vad som saknas. Det är av tills någon slår på det.

> **Obs:** Den som använder terminalen kommer åt lika mycket på datorn som den som är inloggad i Windows. Claude får bara Lightshaders verktyg där, men en rad som du börjar med `!` körs som ett kommando på datorn. Därför går terminalen inte att öppna från en annan dator.

Tangenterna: Ctrl+C kopierar markerad text och avbryter annars, Ctrl+V klistrar in och F6 lämnar terminalen.
