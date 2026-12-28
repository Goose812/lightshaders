I nodstudion byggs effekter av noder. Den här sidan beskriver arbetsytan, förhandsvisningen, inställningarna och hur man sparar. Är det första gången börjar du med [Din första effekt](#docs/first-effect).

## Delarna

- **Raden högst upp:** namnet, **Börja från…** (en tom graf eller åtta exempel) och **Spara i biblioteket**. Reglagen finns i samma rad, eller under **Alternativ** när fönstret är smalare.
- **Börja från…** ersätter grafen i effekten du har öppen. Det börjar ingen ny effekt. För det trycker du på **Ny i nodstudion** i [Biblioteket](#library).
- **Arbetsytan:** noderna och deras kopplingar. Signalerna går från vänster till höger, in i **Output**.
- **Förhandsvisningen:** rummet med effekten som den är nu, ungefär 12 bilder i sekunden. Den följer Lugnt och har en simulerad takt på 110 BPM till ljudnoderna. Den ändrar aldrig lamporna.
- **Detaljpanelen:** inställningarna för den markerade noden, eller för hela grafen när inget är markerat.

| Reglage | Vad det gör |
|---|---|
| 3D-förhandsvisning | Visar eller döljer förhandsvisningen. Dra i kanterna eller hörnet för att ändra storleken; pilen i den fäller ihop den till en list |
| Visa på lamporna | Visar utkastet på lamporna och följer varje ändring. Av från början. Utkastet är kvar på lamporna när du stänger av eller lämnar editorn; spela något annat för att ersätta det |
| Lugnt | Märker effekten som lugn, så att Musiksynk kan använda den när Lugnt är på. Av från början |
| Musiksynk får välja den | Lägger effekten i musikpoolen när den sparas. Av från början, även för en kopia. Effekter gjorda med noder har inga genrer, så Musiksynk [väljer dem till alla låtar](#docs/library/the-music-pool) och turas om med de andra |

## Noder och kopplingar

- **Lägg till en nod:** högerklicka på en tom yta eller tryck Tab, och skriv en del av namnet.
- **Lägg till en som redan är kopplad:** dra från en pinne till en tom yta. Menyn visar bara noder som passar.
- **Koppla ihop två noder:** dra från den ena pinnen till den andra.
- **Ta bort en koppling:** Alt-klicka på den eller dess pinne.

Pinnens färg visar typen: grön för ett tal (float), blågrön för två tal (vec2), gul för tre (vec3) och rosa för en färg. Ett tal kan gå in i alla och används då för varje del. En vec2 och en vec3 går inte att blanda.

## Tangenter och mus

| Tangent | Gör |
|---|---|
| Högerklick eller Tab | Lägg till en nod |
| Högerdra eller mittendra, scrollhjul | Panorera, zooma |
| Home | Visa hela grafen |
| F | Visa de markerade noderna, eller hela grafen om ingen är markerad |
| Ctrl+Z, Ctrl+Y | Ångra, gör om |
| Ctrl+D | Duplicera |
| Delete, Ctrl+Delete | Ta bort, ta bort men behåll kopplingarna genom noden |
| Ctrl+S | Spara |
| Alt-klick, Ctrl-dra en pinne | Ta bort dess kopplingar, flytta dem till en annan pinne |
| Dubbelklick på en koppling | Lägg till en Reroute-punkt |
| C | Kommentar runt de markerade noderna |
| Q, Shift+W/A/S/D | Räta ut kopplingarna, rada upp noderna |
| \[ och \] | Föregående och nästa nod |

Håll en tangent och klicka på arbetsytan för att placera en nod:

| Tangent | Nod | Tangent | Nod |
|---|---|---|---|
| `1` | Constant | `O` | One Minus |
| `3` | Vector | `E` | Power |
| `V` | Colour | `I` | If |
| `S` | Parameter | `N` | Normalize |
| `A` | Add | `P` | Panner |
| `D` | Divide | `U` | TexCoord |
| `M` | Multiply | `R` | Reroute |
| `L` | Lerp | | |

## Var i rummet

Klicka på en tom yta för att se grafens inställningar.

- **Rum: Världen.** Koordinaterna är meter från origo, som är rummets mitt vid taket om du inte väljer **Egen**. x och y går längs planritningen och z nedåt. Ett mönster rör sig då genom rummet som en enda bild.
- **Rum: UV.** Koordinaterna följer varje rör: u går från 0 i början till 1 i slutet. Alla rör visar samma mönster längs sin längd.
- **Vilka LED.** Alla, eller en [grupp](#docs/projects/groups). Resten är mörka.

![Ett rum med fem rör ovanifrån, med x- och y-axeln i meter, den första lysdioden i varje rör och rummets mitt](img/room-sv.svg)

## Prova med personer

**+ Person** sätter en simulerad person i förhandsvisningen. Dra i personen, eller tryck på **Gå runt** så går den av sig själv. **Rensa** tar bort alla. Det kan finnas fyra samtidigt. De försvinner när du lämnar studion, eller efter 15 minuter.

> **Obs:** Förhandsvisningen och lamporna delar på samma personer. Om en effekt som reagerar på personer spelas på lamporna reagerar den även på dina simulerade.

## Video och livevideo

Noden **Video / Image** lägger en bild eller film över planritningen, och varje lysdiod tar färgen på den plats där den hänger. Ett rör visar därför bara en tunn linje av bilden. Långsamt, mjukt material med stora färgytor fungerar bäst. Text och ansikten går inte att känna igen.

- Den tar mp4, mov, webm, mkv, avi, gif, jpg, png, webp, avif och bmp, högst 500 MB. De första 3 minuterna används.
- Filen görs om till högst 128 pixlar och 20 bilder i sekunden. Originalet sparas inte.
- Noden **NDI** gör samma sak med livevideo från nätverket. Det kan ta ungefär 5 sekunder att ansluta, och högst 4 källor kan användas samtidigt.

Båda fungerar bara från samma nätverk som Lightshaders.

## Spara och utkast

**Spara i biblioteket** lägger till effekten. Därefter heter knappen **Spara ändringar**. En effekt som utgår från ett exempel behöver ett eget namn.

Webbläsaren sparar ett utkast av det du inte har sparat, för varje projekt och effekt. Det finns bara i den webbläsaren. **Exportera** laddar ner grafen som en `.ledshader`-fil och **Importera…** öppnar en. De ligger under **Alternativ** när fönstret är smalare.

## Gränser

En graf har högst 96 noder och 192 kopplingar. Varje nod har en kostnad, och noderna som leder till Output får kosta 100 enheter tillsammans, ungefär 15 ms av de 25 ms som varje bild har. När något är fel ersätts texten "Grafen fungerar" högst upp av en text om problemet, och noden med felet blir röd.

Om en effekt ändå är för långsam när den spelas stoppar Lightshaders den och visar ett svagt ljus i stället, med ett meddelande om att den är för långsam för lamporna.
