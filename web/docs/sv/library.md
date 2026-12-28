I Biblioteket finns alla effekter som lamporna kan visa. Här spelar du dem, bestämmer vilka Musiksynk får använda och delar dem som filer.

## Spela en effekt

1. Öppna [Biblioteket](#library).
2. Tryck på **Spela**. Lamporna tonar över till effekten på 0,3 sekunder, eller 0,5 från Musiksynk eller ett annat läge.

Effekten visas tills någon spelar en annan eller slår på Musiksynk. Med filtren högst upp visar du effekterna i poolen, de som är **3D** (de utgår från var varje lysdiod hänger), **Dina** (gjorda här) och **Livedata**.

| Sort | Effekter |
|---|---|
| Klassiska | Glow, Aurora, Fireflies, Bloom, Rain, Embers, Confetti, Comets |
| 3D | Ripples, Sweep, Radar, Inward, Spiral, Orbit, Bounce, Corners, Curtains, Breathe, Lanterns, Tide |
| Livedata | Weather (väder, uppdateras var 10:e minut), Northern lights (norrsken, 15), Electricity price (elpris, 5), Daylight (dagsljus, 2) |

## Musikpoolen

Poolen är till för Musiksynk, så den finns bara i en installation som har Musiksynk.

Musiksynk väljer bara effekter som ligger i poolen. Reglaget **I poolen** på varje effekt lägger till eller tar bort den, och [Musikpoolen](#library/pool) visar hela listan.

För varje låt gör Musiksynk en lista och väljer en effekt ur den:

1. När Lugnt är på deltar bara effekter märkta **lugn**, så länge det finns några.
2. Listan är den klassiska effekten för låtens genre, alla effekter som har genren och alla effekter utan genrer som personer eller Claude har gjort. Inbyggda effekter utan genrer, som Glow och Confetti, står inte på den.
3. Bara om listan är tom används vad som helst i poolen.

Effekterna på listan turas om, låt för låt: ett tal som räknas fram ur låtens id väljer en av dem. En egen effekt utan genrer står på varje låts lista och väljs därför lika ofta som genrens egna effekter.

För en snabbeffekt väljer du genrer i dess editor. Nodstudion har inget fält för genrer, och det har inte Claude heller, så de effekterna har inga. En utvecklare kan ange dem med [API:et](#docs/api/genres). Livedataeffekter kan inte ligga i poolen.

## Gör en snabbeffekt

En snabbeffekt är en färdig animation med dina inställningar. Tryck på **Ny snabbeffekt**.

> **Varning:** Varje ändring i snabbeffekten syns direkt på lamporna. Vill du arbeta utan att visa något använder du [nodstudion](#docs/editor).

1. Välj en **Grundanimation**.
2. Välj **Färger**: skivomslaget, dina egna eller livedata (uppdateras var 10:e minut).
3. Ställ in **Hastighet** och **Energi**. Hastighet 0 till 100 är 40 till 180 slag i minuten när du spelar effekten. I Musiksynk bestämmer låten tempot: Hastighet 50 är låtens eget, 0 är 60 % av det och 100 är 140 %.
4. **Reagera på ljud** gör att effekten följer [mikrofonen](#docs/inputs/people-and-music) när du spelar den. Det gör ingenting medan Musiksynk spelar effekten.
5. **Musiksynken får välja den** är av från början, så en ny effekt spelas bara för hand. Slå på det och välj vilka genrer den passar, eller lämna genrerna tomma så att den deltar till alla låtar.
6. Skriv ett namn och tryck på **Spara i biblioteket**.

Kopieringsknappen på en inbyggd effekt, **Gör en egen**, öppnar samma editor med den effektens inställningar. Även det syns på lamporna.

## Ändra och ta bort

**Ändra** öppnar en egen effekt i den editor den gjordes i. Inbyggda effekter kan tas ur poolen men inte ändras eller tas bort.

Alla kan ändra och ta bort effekter som någon har gjort. Om en show använder effekten frågar sajten först. Klippen blir då kvar i showen som "Effekten saknas" och är mörka.

## Dela som fil

En effekt kan sparas som en `.ledshader`-fil och öppnas i en annan Lightshaders-installation.

- **Exportera:** nedladdningsknappen, **Exportera som .ledshader**.
- **Importera:** **Importera en effekt…**, från samma nätverk som Lightshaders. Effekten läggs till som en ny. Den börjar inte spela och hamnar inte i poolen.

Filen är JSON, högst 256 kB, med en effekt och namnen på de grupper och kontroller den använder. Vid importen paras de ihop efter namn. De som inte finns räknas upp och märks "Saknas: …" i editorn. En video följer inte med i filen, bara en hänvisning till den. Livedataeffekter kan inte exporteras.
