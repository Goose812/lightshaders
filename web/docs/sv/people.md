Effekter kan följa personer i rummet. Här står var positionerna kommer ifrån, hur man bygger ett ljus som följer någon och hur man ansluter en annan sensor.

## Var positionerna kommer ifrån

| Källa | Hur den fungerar |
|---|---|
| Shellys närvarosensor | En radarsensor. Lightshaders läser den på egen hand i en installation som har en. Den rapporterar en gång i sekunden, så ljuset ligger 1 till 2 sekunder efter |
| Kinect | En djupkamera på en dator som kör `kinect_sender.py`, som laddas ner i [Ingångar](#inputs) under **Personer**. 12 rapporter i sekunden |
| Simulerade personer | **+ Person** i nodstudions förhandsvisning |
| Egen sensor | Vilket program som helst på samma nätverk, se nedan |

Effekterna får bara positioner, och ingen identifieras. Inga kamerabilder skickas till Lightshaders. Kinectens sändare skickar också en grov höjdkarta ovanifrån en gång i sekunden, till vyn i Ingångar. Högst 4 personer följs samtidigt. En sensor i taget fungerar: Shellysensorn pausar medan en annan rapporterar.

En ny person räknas efter två rapporter från Shellysensorn och är kvar i 4 sekunder efter den sista. Om en sensor slutar sända tas dess personer bort efter 1,5 sekunder.

## Noden Person

| Utgång | Värde |
|---|---|
| `distance` | Meter från varje lysdiod till personen, mätt på planritningen |
| `present` | 0 till 1. Stiger på 0,6 sekunder när någon kommer och faller på 1,2 sekunder när personen går |
| `position` | Punkten ovanför personen |
| `speed` | Meter i sekunden |
| `count` | Hur många personer det finns |

**Index** väljer person: 0 är den som kom först. Alla behåller sitt nummer tills de går.

## Ett ljus som följer någon

1. Tryck på **Ny i nodstudion** i [Biblioteket](#library), och välj **Tom graf (bara Output)** i **Börja från…**.
2. Lägg till noderna **Person**, **Remap** och **Multiply**.
3. Koppla Person **distance** till Remap **X**. Ställ in Remap på In min `0`, In max `1.5`, Out min `1`, Out max `0` och slå på **Clamp**. En lysdiod rakt ovanför personen får 1, och en som är 1,5 m bort får 0.
4. Koppla Remap till Multiply **A**, och Person **present** till Multiply **B**. Nu tonar ljuset in och ut i stället för att hoppa.
5. Koppla Multiply till Output **Brightness**.
6. Tryck på **+ Person** i förhandsvisningen och dra runt personen.

Rummet är mörkt när ingen är där. Lägg till ett svagt ljus med en **Add**-nod före Output om du inte vill ha det så.

## Anslut en annan sensor

Skicka positionerna till `/api/people/sensor`, ungefär 10 gånger i sekunden, från en dator eller mikrokontroller på samma nätverk som Lightshaders:

```json
{"source": "my-sensor",
 "people": [{"id": "1", "f": 2.4, "r": -0.6}]}
```

- `f` är meter framåt från sensorn och `r` meter åt höger, längs golvet.
- Behåll samma `id` för samma person.
- Skicka en tom lista när ingen är där.

Lightshaders behöver också veta var sensorn sitter. Spara det en gång med `PUT /api/projects/<projektets id>/sensors`, under samma namn som `source`. Id:t för projektet på lamporna är `project.id` i `GET /api/state`:

```json
{"sensors": {"my-sensor":
  {"x": 4.8, "y": 1.95, "look_at": [0, 1.95], "mirror": false}}}
```

- `x` och `y` är meter i rummet, från hörnet där båda är 0.
- `look_at` är en punkt som sensorn tittar mot. `yaw` kan användas i stället: 0 grader är längs x och 90 längs y.
- Sätt `mirror` till true om personer rör sig åt fel håll i sidled.

Utan position, eller om namnet är felstavat, används Kinectens position. Andra sensorers positioner behålls. Ett projekt har högst 8. **Var kameran står** i [Ingångar](#inputs) ställer bara in Kinecten.

Kontrollera genom att ställa dig under ett rör du känner till och jämföra med `GET /api/people`. Om en person alltid hamnar vid rummets kant är sensorns plats eller riktning oftast fel. Positioner mer än 1 m utanför rören flyttas till den gränsen.

> **Obs:** Shellysensorn pausar av sig själv medan din sänder, och kommer tillbaka 2 sekunder efter den sista rapporten. Två andra sensorer ersätter varandras personer: stoppa Kinectens sändare innan du startar din.
