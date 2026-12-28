Allt sajten gör går via ett HTTP-API, så skript och andra program kan göra samma sak. Här finns reglerna, hur man gör en effekt och de vanligaste anropen. Vill du bara att Claude ska göra en effekt använder du [Claude-anslutningen](#docs/claude) i stället.

## Var du kan läsa mer

Adresserna nedan är sökvägar på Lightshaders-servern: sätt adressen till den här sajten, öppnad på samma nätverk som Lightshaders, framför dem.

| Adress | Innehåll |
|---|---|
| `/llms.txt` | Guiden för utvecklare och deras Claude, med fler exempel än den här sidan |
| `/guide/node-graph.md` | Formatet för effekter |
| `/guide/inputs.md`, `/guide/outputs.md`, `/guide/projects.md`, `/guide/timeline.md` | De andra delarna i detalj |
| `/docs` | Alla anrop, på en sida där de kan läsas och provas. Ett anrop som provas där är på riktigt |
| `/openapi.json` | Samma lista för program |

Guiderna är på engelska och öppnas bara på samma nätverk som Lightshaders.

## Regler

1. Det kan vara folk under lamporna. Använd förhandsvisningen tills effekten fungerar, och fråga innan du spelar något på lamporna.
2. Effekter är [lugna](#docs/calm): inget blinkande och inga snabba blixtar.
3. Ändra och ta bort bara effekter du själv har gjort. Alla delar på ett Bibliotek.
4. Låt inställningar, enheter och projekt vara om du inte har kommit överens om det med den som sköter lamporna.
5. Skicka aldrig direkt till LED-styrenheterna, och skicka aldrig pixlar som broadcast eller multicast på WiFi-nätet.
6. Skicka ditt namn som `by` i anrop som tar emot det.

## Gör en effekt

1. `GET /api/nodes` ger alla nodtyper, och `GET /api/graph/examples` hela grafer att utgå från.
2. `POST /api/graph/validate` kontrollerar en graf och svarar med `ok` och `errors`.
3. `POST /api/graph/frame` räknar ut en bild utan att röra lamporna. Svaret har 120 färger för varje rör. Skicka samma `client` i varje anrop, så att noder med minne fungerar.
4. `POST /api/fx` sparar den. Skicka `"pool": false`: annars hamnar effekten i musikpoolen och Musiksynk kan börja spela den.
5. `POST /api/fx/{id}/play` spelar den på lamporna.

Det här är innehållet för steg 2 och en hel effekt, vit dimma som driver genom rummet:

```json
{"graph": {"version": 1,
  "nodes": [
    {"id": "c", "type": "code", "params": {"source":
      "float main() { return pow(noise(pos + time * 0.1), 3); }"}},
    {"id": "out", "type": "output"}],
  "links": [
    {"from": ["c", "result"], "to": ["out", "brightness"]}]}}
```

För att spara den skickar du samma `graph` till `/api/fx` tillsammans med det här:

```json
{"name": "Fog", "scene": "graph", "pool": false,
 "by": "ditt namn", "graph": {}}
```

### Genrer

Musiksynk [föredrar effekter med genrer](#docs/library/the-music-pool), och effekter gjorda med noder eller av Claude har inga. Så här anger du dem:

1. Ta effektens hela objekt ur `fx` i `GET /api/state`.
2. Ange `genres`, till exempel `["jazz", "soul"]`. En effekt passar en låt om något av orden finns i låtens genre. Högst 12.
3. Skicka hela objektet till `POST /api/fx`. Fält du utelämnar får sina standardvärden, utom `pool`.

## Vanliga anrop

| Anrop | Innehåll | Ändrar lamporna |
|---|---|---|
| `GET /api/state` | | Nej. Läge, effekter, ljusstyrka, enheter |
| `POST /api/mode` | `{"mode": "music"}`. Även `weather`, `aurora`, `price`, `daylight`, `off`, `wled` | Ja |
| `POST /api/brightness` | `{"value": 80}`, 0 till 100 | Ja |
| `POST /api/calm` | `{"on": true}` | Ja |
| `POST /api/music/colors` | `{"on": true, "colors": ["#ff1a1a", "#14c828"]}` | När Musiksynk är på |
| `POST /api/fx/{id}/play` | `{"by": "ditt namn"}` | Ja |
| `GET /api/fx/{id}/ledshader` | | Nej. Effekten som fil |
| `GET /api/layout` | | Nej. Varje lysdiods position i meter |

Ett felaktigt innehåll ger 400 med en text om vad som är fel.

## WebSocket

Anslut till `/ws`. Servern skickar:

- `{"type": "state", ...}` när du ansluter och efter varje ändring
- `{"type": "live", "strips": [...], "level", "bpm", "beat"}` 10 gånger i sekunden, med 120 färger för varje rör som hexadecimal text.

## MCP

`POST /mcp` är servern som Claude ansluter till. Den svarar med JSON-RPC, ett meddelande i taget, och stöder protokollversionerna 2026-07-28 och 2025-11-25 samt tre äldre. `GET /room-lights.mcpb` ger tillägget till Claudes skrivbordsapp. Det här är verktygen:

| Verktyg | Gör |
|---|---|
| `read_guide`, `list_nodes` | Hur effekter görs, och noderna |
| `list_effects`, `get_effect` | Biblioteket, och en effekt som graf eller fil |
| `preview_effect` | Kontrollerar en graf, HLSL-kod eller en sparad effekt, och ger en bild och mätvärden |
| `save_effect` | Lägger till en effekt i Biblioteket, eller ändrar en som är gjord under samma `by`-namn och inte används. Annars sparas en kopia. Om effekten har ändrats på sajten sedan den lästes måste den läsas igen först |
| `import_effect` | Lägger till innehållet i en `.ledshader`-fil |
| `lights_now` | Vad som är på |
| `play_effect`, `put_back` | De enda två som ändrar lamporna |

Reglerna för kopior och för när en effekt inte spelas står i [Vad Claude kan och inte kan göra](#docs/claude/what-claude-can-and-cant-do).

## Från internet

Anrop som ändrar läge, effekter, ljusstyrka, Lugnt och färger fungerar också över internet. Inställningar, enheter, projekt, shower, ingångar, utgångar, uppladdningar, import, guiderna och MCP svarar med 403 där. De anropen svarar också med 403 till en webbsida på en annan sajt, även på samma nätverk.
