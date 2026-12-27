# Futurelight MH-660 — 3D Szimulátor & DMX512 Virtuális Konzol

Böngészőben futó, **méretarányos Futurelight MH-660 mozgófejes robotlámpa szimulátor** és teljes értékű **DMX512 virtuális világításkonzol**, natív ES modulokkal, Three.js r164 WebGL motorral, **build lépés és `npm install` nélkül**.

---

## Főbb funkciók

- **Méretarányos 3D gép & fizika (`1..16` lámpa):**
  - Valós méretek, valós idejű **ease-in / ease-out tehetetlenségi Pan/Tilt motorok**, finomhangolható fizika és mentett beállítások (`localStorage`).
  - **Belső 3D röntgen (X-Ray) optika** élő nézettel (`Gép belseje`), `EZND21 (PCB4)` 7-szegmenses kijelzővel, menürendszerrel és hibaszimulációval (`LAEr`, `HEAt`, `CoEr`, `GoEr`, `PrEr`, `PAnE`, `TilE`).
- **Optikai lánc & GPU renderelés:**
  - **32-es gobo katalógus** (18 fém, 9 dikroikus üveg, 5 textúrált üveg) interaktív **6+1 Drag & Drop gobo tárcsa szerkesztővel**.
  - Sima optikai átmenetek a fény útjában (színkerék, görbült ívű gobokerék, 3-oldalú prizma, motoros fókusz, shutter/strobe, dimmer).
  - Egységes 1-sampler `512×512` / lámpa **GPU optikai atlasz**, volumetrikus ködsugarak (`24` ray-march lépés, opcionális `0.65×` turbó mód, IGN dithering), **24-bit RGBA8 lineáris mélységi takarás** és kamera-szög alapú **objektív glare**.
  - **Dirty-flag `Shadow Atlas` (`256×256` / lámpa):** valódi vetített 5-tap PCF lágy árnyékok és volumetrikus *god rays* (nyugalomban 0 shadow GPU pass/frame).
- **Konzol & Automatizálás:**
  - `16CH` (16-bit) és `14CH` (8-bit) DMX512 pult, **2D Pan/Tilt pad**, gyors szín- és gobo paletták, `Auto Fókusz`, `LOCATE`, `BLACKOUT`, `RESET`.
  - **FX Engine (`⚡ FX Engine`):** `Kör`, `Nyolcas`, `Pan/Tilt hullám`, `Ballyhoo`, `Dimmer hullám/pulzus`, `Szín hullám` — `Méret`, `Sebesség`, `Fázis`, **`Wings (1/2/4)`** tükörszimmetria és `BPM Sync`.
  - **Fade-es Cue List (`Show / Cue List`):** `▶ GO` léptetés, per-cue `Fade` idő (`0.0–8.0s`), élő progress csík, `Chase` (`Fade`/`Snap`, `BPM`), több lámpás per-fixture cue mentés és **kézi felülírás** (fade közben elmozdított fader mindig nyer).
  - **JSON Showfile Export / Import:** teljes show (fizika, lámpaszám, FX, cue-k, gobótárcsa, Audio/MIDI/Bridge beállítások, kameranézetek) mentése és visszatöltése **szigorú séma-validációval**.
- **Élő I/O (`🎵 Live I/O`):**
  - **Web Audio Sound-to-Light & BPM detektor:** 🎤 Mikrofon (visszahallgatás nélkül), 🎵 Hangfájl (`.mp3/.wav/...` + némítás), és **⚡ 124 BPM 3-sávos Teszt Beat** (Bass kick + Mid snare/szinti + High hi-hat).
  - **🎛️ 3-sávos Hangvezérlési Sáv-mátrix:** a **Mély (`20–180 Hz`)**, **Közép (`180–2000 Hz`)** és **Magas (`2–12 kHz`)** sávokhoz külön rendelhető 11 effekt (`Dimmer`, `Flash`, `Pan lengés`, `Tilt bólintás`, `Színkerék eltolás`, `Gobo forgás`, `3× Prizma`, `Stroboszkóp`, `FX sebesség`, `FX méret`, `Fókusz pulzus`), erősséggel, invertálással és sablonokkal.
  - **Web MIDI & MIDI Learn:** CC / Note On / Note Off támogatás, él-érzékeny gomb-triggerekkel és mentett leképezésekkel.
  - **Art-Net / sACN WebSocket híd:** kétirányú (`KI` / `BE` / `KI/BE`) 512 bájtos DMX szinkron (`U0–U15`, max `30 Hz` dirty-flag TX), mellékelt **függőségmentes Node.js híddal** (`tools/dmx-bridge.mjs`).

---

## Követelmények

- **Böngésző:** **Chromium-alapú böngésző erősen ajánlott** (**Google Chrome**, Microsoft Edge, Brave, Arc) a legjobb WebGL teljesítményhez, valamint a **Web MIDI** és a `showSaveFilePicker` API támogatásához. Más böngészőkben (pl. Firefox/Zen/Safari) egy bezárható figyelmeztető sáv jelenik meg, és bizonyos API-k korlátozottak lehetnek.
- **Internetkapcsolat:** szükséges az első betöltéshez (Three.js r164 és Tailwind CSS CDN-ről érkezik).
- **Helyi HTTP szerver:** kötelező (a böngészők CORS biztonsági okokból blokkolják a natív ES modulokat közvetlen `file://` megnyitásnál).
- **Node.js 18+ (opcionális):** kizárólag a helyi **Art-Net / sACN híd** (`tools/dmx-bridge.mjs`) futtatásához szükséges. Magához a szimulátorhoz **nem kell `npm install`**.

---

## Gyors beüzemelés

### 1. Repó klónozása
```bash
git clone https://github.com/placeurtexthere/Moving-head-lamp-virtual-console.git
cd Moving-head-lamp-virtual-console
```

### 2. Helyi HTTP szerver indítása (válassz egyet)

**Python 3 (ajánlott, macOS/Linux/Windows):**
```bash
python3 -m http.server 8080
```

**Node.js:**
```bash
npx serve . -l 8080
```

**VS Code:** *Live Server* kiegészítő → jobb klikk az `index.html` fájlra → **Open with Live Server**.

### 3. Megnyitás böngészőben
Nyisd meg a következőt **Chrome-ban**:
```text
http://localhost:8080
```

> **Tipp:** A `localhost` biztonságos kontextusnak (`Secure Context`) számít, így a **mikrofon**, a **Web MIDI** és a **File System Access** (`Export .json`) API-k teljes értékűen működnek rajta.

---

## Kamerák és irányítás

| Nézet / Vezérlő | Működés |
|---|---|
| **Színpad / Közelről / Vetítés / Felül** | `OrbitControls` — bal gomb: forgatás, jobb gomb: eltolás, görgő: zoom |
| **👤 Néző POV** | Click a 3D térre → **`Pointer Lock`** egérmegragadás (`ESC`: kilépés). `WASD`/Nyilak: séta `1.68 m` szemmagasságban, `Shift`: futás, görgő: FOV |
| **✈️ Fly-By** | Click a 3D térre → **`Pointer Lock`** (`ESC`: kilépés). `WASD`/Nyilak: 3D repülés, `E`/`Space`: fel, `Q`/`Shift`: le, `C`: gyorsítás (`7.5 m/s`), görgő: FOV |
| **↺ Alaphelyzet** | Visszaállítja az Orbit, Néző POV és Fly-By kamerát az alap `stage` + `48°` FOV nézetre *(egyébként mindhárom kamera külön mentődik)* |
| **DMX féderek & csúszkák** | Egérgörgővel és trackpad görgetéssel is állíthatók; **`Shift` lenyomva = finom lépésköz** |

---

## Art-Net / sACN híd indítása (opcionális)

A projekt tartalmaz egy **külső függőség nélküli** Node.js WebSocket ↔ Art-Net / sACN hidat (`node:http`, `node:crypto`, `node:dgram` beépített modulokkal):

```bash
node tools/dmx-bridge.mjs
```

### Használható CLI kapcsolók
```bash
node tools/dmx-bridge.mjs --port 8088 --target 127.0.0.1 --broadcast
```
- `--port <szám>`: WebSocket szerver portja (alapértelmezett: `8088`, cím: `ws://127.0.0.1:8088`).
- `--target <IP>`: cél IP-cím a kimenő UDP csomagoknak (alapértelmezett: `127.0.0.1`).
- `--broadcast`: UDP broadcast engedélyezése Art-Nethez (pl. `--target 255.255.255.255 --broadcast`).

### Protokoll adatok
- **Art-Net 4:** `UDP 6454` (OpDmx `0x5000`, 18 bájtos fejléc + 512 DMX byte)
- **sACN (E1.31):** `UDP 5568` (126 bájtos Root/Framing/DMP fejléc + 512 DMX byte; 1-től indexelt univerzum)
- **Böngészős bináris drótprotokoll (515 byte):** `[0x44, proto (0=Art-Net, 1=sACN), universe (0..15), ...512 DMX byte]`

Indítás után a konzolban válassz **`🎵 Live I/O → Art-Net / sACN Híd → 🔌 Csatlakozás`**, majd állítsd be a protokollt (`Art-Net` / `sACN`), az irányt (`KI` / `BE` / `KI/BE`) és az univerzumot (`U0–U15`).

---

## Futurelight MH-660 — DMX512 Csatornakiosztás

Alapértelmezett mód: **16-bit (`16CH`)**. A **8-bit (`14CH`)** mód az `EZND21` menüjéből kapcsolható (kihagyja a `CH03` és `CH04` finomcsatornákat).

| CH (16-bit) | Szerep | Tartomány / Funkció |
|---:|---|---|
| **01** | Pan (8-bit) | `0–255`: `-265° .. +265°` (`128 = 0°`) |
| **02** | Tilt (8-bit) | `0–255`: `-140° .. +140°` (`128 = 0°`) |
| **03** | Pan Fine | `0–255`: `0.00° .. +2.07°` *(csak 16-bit)* |
| **04** | Tilt Fine | `0–255`: `0.00° .. +1.09°` *(csak 16-bit)* |
| **05** | P/T Sebesség | `0`: Max \| `1–249`: Gyors→Lassú \| `250–255`: Max + BO mozgáskor |
| **06** | Control | `0–127`: Ventilátor \| `128–139`: Izzó BE+Reset \| `230–239`: Izzó KI |
| **07** | Színkerék | `0–127`: 12 szín & fél-szín \| `128–189`: CW szivárvány \| `194–255`: CCW |
| **08** | Tartalék | Nincs funkció |
| **09** | Prizma | `0–95`: Nyitott \| `96–159`: 3-oldalú prizma \| `160–255`: Prizma/Gobo makrók |
| **10** | Prizma forgás | `0`: Áll \| `1–126`: CW \| `127–128`: Stop \| `129–255`: CCW |
| **11** | Gobokerék | `0–31`: Nyitott \| `32–223`: Gobo 1–6 \| `224–255`: Folytonos scroll |
| **12** | Gobo forgás | `0–127`: Indexelés `0°–360°` \| `128–190`: CW \| `193–255`: CCW |
| **13** | Tartalék | Nincs funkció |
| **14** | Fókusz | `0–255`: Motoros optikai fókusz (`Auto Fókusz` támogatással) |
| **15** | Shutter / Strobe | `0–31`: Zárt \| `32–63`: Nyitva \| `64–95`: Strobe \| `128–159`: Pulzus \| `192–223`: Random |
| **16** | Dimmer | `0–255`: `0% – 100%` mechanikus dimmer |

---

## Könyvtárstruktúra

```text
.
├── index.html               # Fő alkalmazás, 3D nézet, DMX pult és modális ablakok
├── css/
│   └── styles.css           # Egyedi sötét stúdió stílusok, féderek és scrollbarok
├── js/
│   ├── main.js              # Belépési pont, eseménykezelők, 60 FPS render ciklus
│   ├── config.js            # MH-660 színek, DMX protokoll, alapértelmezett konfigurációk
│   ├── state.js             # Központi állapot és 1..16 lámpás rig tömb
│   ├── stage3d.js           # Three.js színtér, Shadow Atlas, volumetrikus sugarak, kamerák
│   ├── optics.js            # GPU optikai atlasz (512×512/lámpa) + szeparábilis blur
│   ├── simulation.js        # Fizikai motor (ease-in/out), DMX dekódolás, FX/Audio/Bridge
│   ├── gobos.js             # 32-es gobo katalógus és procedurális 2D canvas rajzoló
│   ├── goboEditor.js        # 6+1 gobo tárcsa szerkesztő (Drag & Drop)
│   ├── consoleUI.js         # DMX pult, 2D XY pad, fade-es Cue List motor, telemetria
│   ├── fxEngine.js          # Shape generátor (Kör, Nyolcas, Hullám, Ballyhoo, Wings/Phase)
│   ├── audioEngine.js       # Web Audio DSP, BPM detektor, 3-sávos Sáv-mátrix, Teszt Beat
│   ├── midiEngine.js        # Web MIDI vezérlő és MIDI Learn
│   ├── dmxBridge.js         # WebSocket ↔ Art-Net / sACN kliens (512 byte pack/unpack)
│   ├── eznd21.js            # EZND21 (PCB4) 7-szegmenses kijelző és menürendszer
│   ├── internalView.js      # Élő belső optikai nézet (2D rajz)
│   ├── environment.js       # Tér presetek, köd/atmoszféra, X-Ray, húzható ablakok
│   ├── simConfigUI.js       # Szimuláció & fizika konfigurációs ablak
│   └── persistence.js       # localStorage auto-mentés + szigorúan validált JSON Showfile
├── tools/
│   └── dmx-bridge.mjs       # Függőségmentes Node.js WebSocket ↔ Art-Net / sACN híd
└── archive/                 # Korábbi standalone archív fájlok (nincsenek aktív használatban)
```

---

## Hibaelhárítás

- **Üres oldal vagy ES modul hiba a konzolban:** ne közvetlenül dupla kattintással (`file://`) nyisd meg az `index.html`-t — mindig helyi HTTP szerverről (`http://localhost:8080`) indítsd!
- **Alacsony FPS 8–16 lámpánál:** nyisd meg a **`🎛️ Szimuláció`** ablakot, és kapcsold be a **`0.65×` turbó volumetrikus buffert**, csökkentsd a **`Ray-march lépésszámot`** (pl. `16`-ra), vagy kapcsold ki a **`Valódi árnyékok`** opciót.
- **Nincs hang vagy mikrofon nem működik:** ellenőrizd a böngésző mikrofon-engedélyét `localhost`-on, vagy teszteld elsőként a beépített **`⚡ Teszt Beat`** gombbal (nem igényel mikrofont sem fájlt).
- **Art-Net/sACN híd hibaüzenet:** ellenőrizd, hogy fut-e a terminálban a `node tools/dmx-bridge.mjs` parancs, és nem foglalja-e másik program a `8088`, `6454` vagy `5568` portot.
- **Elállítódott beállítások visszaállítása:** **`🎛️ Szimuláció → 🗑 Összes mentés törlése`** (törli a `localStorage` mentéseket és a saját gobo tárcsát).

---

## Verzió- és mentési pontok (Git tagek)

| Tag | Tartalom |
|---|---|
| `v0-baseline` | Méretarányos MH-660 + sima optikai átmenetek |
| `v1-volumetric-glare` | Volumetrikus sugarak, RGBA8 mélységi takarás, glare, Fly-By & Pointer Lock |
| `v2-shadow-atlas` | Dirty-flag Shadow Atlas (PCF + god rays) & Chromium figyelmeztető sáv |
| `v3-fx-cuelist` | FX Engine (Shape/Phase/Wings), fade-es Cue List & szigorú JSON Showfile |
| `v4-audio-midi-artnet` | Web Audio 3-sávos Sáv-mátrix/BPM, Web MIDI Learn & Art-Net/sACN híd *(aktuális stabil állapot)* |
