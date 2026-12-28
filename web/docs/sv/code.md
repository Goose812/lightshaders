Noden **Code** är en funktion skriven i HLSL. Den räknas ut för varje lysdiod i varje bild och kan vara en hel effekt eller en del av en graf. Här görs först en effekt steg för steg. Sedan står det vad språket innehåller.

## Gör en effekt med kod

Resultatet är ett mjukt ljus, ungefär två meter brett, som vandrar långsamt runt i rummet. Ha editorn öppen i ett andra fönster, eller växla mellan flikarna: fliken Dokumentation öppnas där du var.

1. Öppna [Biblioteket](#library) och tryck på **Ny i nodstudion**. Knappen högst upp till höger ska heta **Spara i biblioteket**: **Spara ändringar** betyder att du ändrar en effekt som redan finns. Välj **Tom graf (bara Output)** i **Börja från…**.
2. Dra **Output** åt höger. Dra från dess pinne **Color** till en tom yta, skriv `code` och tryck Enter. En Code-nod med ett litet exempel läggs till och kopplas.
3. Tryck på **Ändra koden** på noden. Panelen till höger blir bredare.
4. Markera all text och ersätt den med det här:

   ```hlsl
   float3 main(float3 pos, float time,
               float size = 1.2, float speed = 0.3)
   {
       float t = time * speed;
       float2 centre = float2(1.5 * sin(t), 1.1 * cos(t * 0.7));
       float d = length(pos.xy - centre);
       float light = 1.0 - smoothstep(0.0, size, d);
       return palette(d * 0.2) * light;
   }
   ```

5. Förhandsvisningen ändras medan du skriver. `size` och `speed` är nu inställningar på noden, och ingångar som andra noder kan kopplas till.
6. Vill du ha ett svagt ljus i resten av rummet ändrar du slutet av sista raden från `* light` till `* (0.08 + 0.92 * light)`.
7. Skriv ett namn, slå på **Lugnt** och tryck på **Spara i biblioteket**. Reglagen kan ligga under **Alternativ**.

Så här fungerar koden: `centre` är en punkt som rör sig i en vid slinga runt rummets mitt. `d` är avståndet i meter från lysdioden till punkten. `light` är 1 vid punkten och faller mjukt till 0 på avståndet `size`. `palette(d * 0.2)` tar en färg från skivomslaget som ändras lite med avståndet.

## När något är fel

Raden blir röd, och meddelandet säger var felet är. Med `lihgt` i stället för `light` i sista raden blir det:

```
line 8, column 31: unknown name 'lihgt'
```

Förhandsvisningen fortsätter att visa den senaste versionen som fungerade.

## Ingångar och utgångar

- **Varje parameter i `main` är en ingång:** `float`, `float2` eller `float3`, högst 12.
- **Ett tal med standardvärde**, som `float speed = 0.3`, blir en inställning på noden. En `float2` får sitt standardvärde men ingen inställning.
- **Returvärdet är utgången `result`.** `out`-parametrar ger fler, högst 4 sammanlagt. En utgång av typen `float3` är en färg.
- **En parameter med samma namn och typ som ett inbyggt värde**, som `float3 pos` eller `float time`, får det värdet när inget är kopplat till den.

## Inbyggda värden

| Namn | Typ | Värde |
|---|---|---|
| `pos` | float3 | Lysdiodens position: meter från origo, eller UV om Output är inställd på UV |
| `uv` | float2 | 0 till 1 längs röret, och 0 till 1 över rören |
| `time` | float | Sekunder. Går i 60 % av farten när Lugnt är på |
| `beats` | float | Antal taktslag hittills |
| `index`, `leds` | float | Lysdiodens nummer i röret, och hur många röret har |
| `tube`, `tubes` | float | Rörets nummer, från 0, och hur många rör det finns |
| `PI`, `TAU` | float | 3,14159… och det dubbla |

## Funktioner

- **Från HLSL:** `abs acos all any asin atan atan2 ceil clamp cos cosh cross degrees distance dot exp exp2 floor fmod frac length lerp log log10 log2 mad max min normalize pow radians rcp reflect round rsqrt saturate sign sin sinh smoothstep sqrt step tan tanh trunc`
- **`noise(p)`:** ett mjukt slumpvärde mellan 0 och 1, för en `float`, `float2` eller `float3`.
- **`palette(x)`:** skivomslagets färger. 0 till 1 går en gång genom alla.
- **`hsv(h, s, v)`:** en färg från kulör, mättnad och ljushet, alla 0 till 1.

Du kan skriva egna funktioner och använda `if`, `for`, `while`, `?:` och komponentval som `pos.xy`.

Texturer, buffertar, strukturer, arrayer, matriser, `uint`, bitoperatorer, `#define` och rekursion stöds inte.

## Fler exempel

Drivande dimma, kopplad till Outputs **Color**:

```hlsl
float3 main(float3 pos, float time)
{
    float n = noise(float3(pos.xy * 0.5, time * 0.1));
    return palette(n) * smoothstep(0.3, 0.8, n);
}
```

Vågor som går längs varje rör, med olika start i varje:

```hlsl
float3 main(float2 uv, float time)
{
    float x = uv.x * 2.0 - time * 0.1 + uv.y;
    float wave = 0.5 + 0.5 * sin(TAU * x);
    return palette(uv.x) * pow(wave, 3.0);
}
```

Ljus ovanför en person. Koppla `distance` från en **Person**-nod till `d`, `present` till `present`, och resultatet till Outputs **Brightness**:

```hlsl
float main(float d, float present, float reach = 1.5)
{
    return present * (1.0 - smoothstep(0.0, reach, d));
}
```

## Fart och gränser

- Koden får ha högst 8 000 tecken, och en graf högst 16 Code-noder.
- Antalet varv i en loop måste vara fast, högst 64.
- `noise` av en `float3` tar ungefär 1,3 ms per bild, en enkel operation på en `float` ungefär 0,01 ms. Hela grafen har ungefär 15 ms.
- Båda sidorna av en `if` räknas ut, och varje lysdiod behåller sitt resultat. En `if` sparar därför ingen tid.

Koden översätts till numpy-operationer som arbetar med alla lysdioder i ett rör på en gång. Den körs inte på ett grafikkort.
