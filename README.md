# Sakso

Sakso è un'app web in italiano per incollare uno o più link YouTube, uno per riga, e scaricare l'audio. Funziona con `youtube.com/watch`, `youtu.be`, Shorts e YouTube Music. Dopo l'anteprima di copertina, titolo e canale (quando c'è un solo link) puoi esportare:

- **WAV non compresso**, PCM tramite ffmpeg
- **FLAC lossless**, convertito direttamente dal miglior flusso audio originale
- **MP3 320 kbps**
- **MP3 256 kbps**

Puoi incollare più link, uno per riga. Le righe vuote vengono ignorate, i duplicati vengono rimossi e le righe non valide vengono segnalate senza bloccare i link corretti. Il formato scelto vale per tutta la coda. Il limite è 50 link per volta. Quando almeno due file sono pronti puoi scaricarli insieme in uno ZIP.

Il file include titolo e artista quando YouTube li fornisce, e la copertina quando è possibile incorporarla. Il WAV riceve i metadati disponibili; la copertina non viene incorporata in quel formato.

Licenza: ANIMA Industrie Cibernetiche SRLS <anima@industriecibernetiche.it>.

## Avvio come server senza Docker (one-liner)

Copia e incolla un solo comando: clona `mikeminer/sakso` (o aggiorna la cartella se è già presente), scarica gli strumenti audio in `.runtime` e avvia Sakso come server locale su `http://localhost:7890`. Non serve Docker e non serve un installer.

Requisiti:

- Git
- Node.js 22 o successivo
- Autenticazione GitHub, perché il repository è privato

Al primo avvio lo script installa le dipendenze npm, scarica `yt-dlp`, `ffmpeg`, `ffprobe` e Deno per il sistema in uso, compila l'app e la avvia. I download successivi saltano gli strumenti già presenti.

**Windows (`cmd.exe`)**

```cmd
(if exist sakso (cd /d sakso && git pull) else (git clone https://github.com/mikeminer/sakso.git && cd /d sakso)) && start-server.cmd
```

**Windows (PowerShell)**

```powershell
if (Test-Path sakso) { Set-Location sakso; git pull } else { git clone https://github.com/mikeminer/sakso.git; Set-Location sakso }; powershell -ExecutionPolicy Bypass -File .\start-server.ps1
```

**macOS / Linux (`bash`/`zsh`)**

```bash
( [ -d sakso ] && cd sakso && git pull || (git clone https://github.com/mikeminer/sakso.git && cd sakso) ) && chmod +x start-server.sh && ./start-server.sh
```

L'app resta in esecuzione nel terminale. Aprila su `http://localhost:7890`. Per fermarla premi `Ctrl+C`.

Di default il server ascolta solo in locale (`127.0.0.1`). Per cambiare porta:

```bash
PORT=8080 npm run serve
```

Su Windows `cmd.exe`:

```cmd
set PORT=8080&& npm run serve
```

Su PowerShell:

```powershell
$env:PORT=8080; npm run serve
```

Per esporre il server sulla rete locale imposta anche `HOST=0.0.0.0`.

Per aggiornare Sakso riesegui lo stesso one-liner: fa `git pull` e riavvia. Per aggiornare solo `yt-dlp` (e gli altri strumenti in `.runtime`):

```bash
npm run fetch-runtime -- --force
```

## Deploy della versione Web in Docker

### Avvio rapido in un solo comando (one-liner)

Copia e incolla un solo comando: clona `mikeminer/sakso` (o lo aggiorna se la cartella è già presente), costruisce l'immagine e avvia Sakso su `http://localhost:7890`. Servono Git e Docker Desktop, e l'autenticazione GitHub perché il repository è privato.

**Windows (`cmd.exe`)**

```cmd
(if exist sakso (cd /d sakso && git pull) else (git clone https://github.com/mikeminer/sakso.git && cd /d sakso)) && docker compose up -d --build
```

**Windows (PowerShell)**

```powershell
if (Test-Path sakso) { Set-Location sakso; git pull } else { git clone https://github.com/mikeminer/sakso.git; Set-Location sakso }; docker compose up -d --build
```

**Linux / macOS (`bash`/`zsh`)**

```bash
( [ -d sakso ] && cd sakso && git pull || (git clone https://github.com/mikeminer/sakso.git && cd sakso) ) && docker compose up -d --build
```

L'immagine include Node.js 22, `ffmpeg`, `ffprobe`, `yt-dlp` e Deno. Non serve installarli sull'host. Python non è richiesto: l'immagine usa il binario standalone di `yt-dlp`.

### Avvio rapido

```bash
docker compose up -d --build
```

L'app è disponibile su `http://localhost:7890`.

### Avvio manuale

```bash
docker build -t sakso:web .
docker run -d --name sakso --restart unless-stopped -p 7890:7890 -e PORT=7890 -e NODE_ENV=production sakso:web
```

### Porta

`PORT` vale `7890` se non la imposti. Con Compose la stessa porta viene pubblicata sull'host:

```bash
PORT=8080 docker compose up -d --build
```

In questo caso Sakso risponde su `http://localhost:8080`.

### Reverse proxy

Le conversioni FLAC o WAV lunghe possono richiedere alcuni minuti. Il proxy deve lasciare aperta la richiesta almeno quanto `POST /api/jobs`, che può durare fino a 300 secondi.

Caddy:

```caddy
sakso.example.com {
  reverse_proxy 127.0.0.1:7890 {
    transport http {
      read_timeout 300s
      write_timeout 300s
    }
  }
}
```

Nginx:

```nginx
server {
  listen 80;
  server_name sakso.example.com;

  location / {
    proxy_pass http://127.0.0.1:7890;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;
    proxy_buffering off;
  }
}
```

Compose monta `/tmp` in memoria, con limite di 1 GB, e limita il container a 2 GB di RAM. Un FLAC o un WAV lungo resta in `/tmp` durante la conversione: se serve più spazio, aumenta `tmpfs` e `mem_limit` in `docker-compose.yml`.

### Aggiornare yt-dlp

`yt-dlp` viene scaricato durante la build. Per aggiornarlo ricostruisci l'immagine:

```bash
docker compose build --no-cache
docker compose up -d
```

YouTube può rifiutare i download dagli indirizzi dei server. In quel caso l'app mostra un errore in italiano. Un proxy per `yt-dlp` si imposta con `YTDLP_PROXY`. Un file di cookie si imposta con `YTDLP_COOKIES_FILE`.

## Sviluppo locale

Requisiti:

- Node.js 22 o successivo
- `ffmpeg` e `ffprobe`
- `yt-dlp`
- Deno, oppure Node come runtime JavaScript per `yt-dlp`

Se mancano, l'avvio scarica `yt-dlp`, `ffmpeg`, `ffprobe` e Deno in `.runtime` su Windows, macOS e Linux.

```bash
npm install
npm run dev
```

L'app di sviluppo ascolta su `http://127.0.0.1:43123`.

Per il server di produzione in locale, senza Docker:

```bash
npm install
npm run serve
```

`npm run serve` usa la porta `7890` e l'indirizzo `127.0.0.1`, salvo `PORT` e `HOST`.

```bash
npm test
npm run build
npm start
```

## App Desktop

Le Release GitHub `v1.1.0` contengono le app portabili:

- Windows: `Sakso-1.1.0-windows-x64.exe`
- macOS Apple Silicon: `Sakso-1.1.0-macos-arm64.zip`
- macOS Intel: `Sakso-1.1.0-macos-x64.zip`
- Ubuntu: `Sakso-1.1.0-linux-x86_64.AppImage` e `Sakso-1.1.0-linux-amd64.deb`

L'app desktop usa la stessa interfaccia della versione web, quindi supporta WAV e i download multipli. Con più link scegli una cartella e i file vengono salvati uno dopo l'altro.

## Windows XP SP3 (32-bit)

Windows XP non può eseguire Electron, Node.js o Deno. L'edizione XP è un programma Win32 nativo, `SaksoXP.exe`, distribuito come zip portatile:

- `Sakso-1.1.0-windows-xp-x86.zip`

Lo zip contiene `SaksoXP.exe`, `LEGGIMI-XP.txt` e la cartella `bin\` con `yt-dlp.exe` per Windows XP, QuickJS 32-bit (`qjs.exe`), `ffmpeg.exe` per XP e le DLL necessarie.

Requisiti: Windows XP Service Pack 3, 32 bit. Estrai tutto lo zip, poi apri `SaksoXP.exe`. Incolla uno o più link YouTube, uno per riga, scegli WAV, FLAC lossless, MP3 320 kbps o MP3 256 kbps, conferma la cartella (di default il Desktop) e premi **Scarica**. I link vengono elaborati in sequenza; alla fine compare il riepilogo `X completati, Y errori`.

Per compilare da Linux servono `g++-mingw-w64-i686`, `mingw-w64-tools`, `p7zip-full`, `zip`, `unzip` e Python 3:

```bash
desktop-xp/build-xp.sh
```

Lo script cross-compila `SaksoXP.exe` con `i686-w64-mingw32-g++` (`-D_WIN32_WINNT=0x0501`, subsystem 5.01), scarica i binari XP, verifica ogni `.exe` / `.dll` con `desktop-xp/verify-xp-pe.py` e crea lo zip più `SHA256SUMS-xp`.

Le app desktop includono già Node, `yt-dlp`, `ffmpeg`, `ffprobe` e Deno.

- Windows: apri l'eseguibile portable. Al primo avvio SmartScreen può mostrare un avviso perché il file non è firmato: scegli **Ulteriori informazioni** e poi **Esegui comunque**.
- macOS: estrai lo zip e apri `Sakso.app`. Al primo avvio Gatekeeper può bloccare l'app perché non è firmata: fai clic destro sull'icona, scegli **Apri**, poi conferma. Se macOS dice che l'app è danneggiata, esegui `xattr -dr com.apple.quarantine Sakso.app`.
- Ubuntu: `chmod +x Sakso-1.1.0-linux-x86_64.AppImage` e avvialo, oppure installa il pacchetto `.deb`.

Se il download segnala che gli strumenti audio non sono disponibili, controlla `sakso-tools.log` nella cartella dati utente di Sakso: il file indica quale programma manca e quali percorsi sono stati verificati.

Per compilare da sorgente servono Node.js 22 e, su Linux, anche `zip`, `unzip` e `tar`.

```bash
npm install
npm run desktop:dist
```

`npm run desktop:dist` crea i pacchetti del sistema corrente. Da Linux, `npm run desktop:dist:all` crea anche l'eseguibile Windows portable e gli zip macOS. Il workflow `.github/workflows/desktop-release.yml` ripete le build native su `windows-latest`, `macos-latest`, `macos-15-intel` e `ubuntu-latest`.

## Uso

1. Incolla uno o più link `youtube.com/watch`, `youtu.be`, `youtube.com/shorts` o `music.youtube.com`, uno per riga.
2. Se c'è un solo link, controlla l'anteprima.
3. Scegli **Scarica WAV**, **Scarica FLAC**, **Scarica MP3 320 kbps** oppure **Scarica MP3 256 kbps**.
4. Segui la coda: ogni file si può riscaricare, e con due o più file pronti compare **Scarica tutto (ZIP)**.

Usa Sakso solo per contenuti che puoi scaricare.

## Licenza

Copyright ANIMA Industrie Cibernetiche SRLS <anima@industriecibernetiche.it>.
