# Sakso

Sakso è un'app web in italiano per incollare uno o più link YouTube, uno per riga, e scaricare l'audio. Funziona con `youtube.com/watch`, `youtu.be`, Shorts e YouTube Music. Dopo l'anteprima di copertina, titolo e canale (quando c'è un solo link) puoi esportare:

- **WAV 16 bit / 44,1 kHz**, qualità CD, PCM tramite ffmpeg (`pcm_s16le`)
- **WAV 24 bit / 48 kHz**, PCM tramite ffmpeg (`pcm_s24le`)
- **FLAC lossless**, convertito direttamente dal miglior flusso audio originale
- **MP3 320 kbps**
- **MP3 256 kbps**

YouTube fornisce audio compresso (Opus a 48 kHz). Il WAV 24 bit / 48 kHz evita il ricampionamento, ma non aggiunge qualità. Il WAV 16 bit / 44,1 kHz ricampiona a qualità CD.

Puoi incollare più link, uno per riga. Le righe vuote vengono ignorate, i duplicati vengono rimossi e le righe non valide vengono segnalate senza bloccare i link corretti. Il formato scelto vale per tutta la coda. Il limite è 50 link per volta. Quando almeno due file sono pronti puoi scaricarli insieme in uno ZIP.

Il file include titolo e artista quando YouTube li fornisce, e la copertina quando è possibile incorporarla. Il WAV riceve i metadati disponibili; la copertina non viene incorporata in quel formato.

Licenza: GNU AGPL v3 (SPDX: `AGPL-3.0-only`). Copyright (C) 2026 ANIMA Industrie Cibernetiche SRLS <anima@industriecibernetiche.it>.

## Avvio come server senza Docker (one-liner)

Copia e incolla un solo comando: se mancano, installa Git e Node.js 22, poi clona `mikeminer/sakso` (o aggiorna la cartella se è già presente), scarica gli strumenti audio in `.runtime` e avvia Sakso come server locale su `http://localhost:7890`. Non serve Docker. Il comando è autonomo: non scarica script da questo repository prima che Git sia disponibile.

Il repository è privato. Al clone Git può chiedere l'autenticazione GitHub. Su Windows, Git Credential Manager apre il browser. Su macOS e Linux esegui `gh auth login` prima del clone, oppure inserisci un token personale quando Git chiede username e password.

Su Windows serve `winget` (App Installer). L'installazione di Git e Node.js 22 può chiedere i privilegi di amministratore. Su Linux il comando usa `apt`, `dnf`, `yum`, `pacman` o `zypper` e `sudo` se non sei root. Su macOS, se Homebrew è presente installa `git` e `node@22`; se manca, prova a installare Homebrew in modo non interattivo. Se Git non è ancora disponibile, avvia `xcode-select --install` e va rieseguito il one-liner al termine. Se Node.js 22 manca ancora, scarica l'ultimo `.pkg` da `https://nodejs.org/dist/latest-v22.x/` e lo installa con `sudo installer`.

Al primo avvio lo script installa le dipendenze npm, scarica `yt-dlp`, `ffmpeg`, `ffprobe` e Deno per il sistema in uso, compila l'app e la avvia. I download successivi saltano gli strumenti già presenti. `start-server.cmd`, `start-server.ps1` e `start-server.sh` installano Git e Node.js 22 se mancano, così un nuovo avvio funziona anche dopo un riavvio del terminale.

**Windows (`cmd.exe`)**

```cmd
where git >nul 2>&1 || winget install -e --id Git.Git --accept-source-agreements --accept-package-agreements --silent & where node >nul 2>&1 && node -e "process.exit(+process.versions.node.split('.')[0]>=22?0:1)" || winget install -e --id OpenJS.NodeJS.22 --accept-source-agreements --accept-package-agreements --silent & set "PATH=%PATH%;%ProgramFiles%\Git\cmd;%ProgramFiles%\nodejs;%ProgramFiles(x86)%\Git\cmd;%LocalAppData%\Programs\Git\cmd;%LocalAppData%\Microsoft\WinGet\Links" & (if exist sakso (cd /d sakso && git pull) else (git clone https://github.com/mikeminer/sakso.git && cd /d sakso)) && call start-server.cmd
```

**Windows (PowerShell)**

```powershell
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { winget install -e --id Git.Git --accept-source-agreements --accept-package-agreements --silent }; if (-not (Get-Command node -ErrorAction SilentlyContinue) -or ([int](node -p "process.versions.node.split('.')[0]") -lt 22)) { winget install -e --id OpenJS.NodeJS.22 --accept-source-agreements --accept-package-agreements --silent }; $env:Path = [Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [Environment]::GetEnvironmentVariable("Path","User") + ";$env:ProgramFiles\Git\cmd;$env:ProgramFiles\nodejs;${env:ProgramFiles(x86)}\Git\cmd;$env:LocalAppData\Programs\Git\cmd;$env:LocalAppData\Microsoft\WinGet\Links"; if (Test-Path sakso) { Set-Location sakso; git pull } else { git clone https://github.com/mikeminer/sakso.git; Set-Location sakso }; powershell -ExecutionPolicy Bypass -File .\start-server.ps1
```

**macOS (`zsh`/`bash`)**

```bash
/bin/bash -c 'set -e; have(){ command -v "$1" >/dev/null 2>&1; }; root(){ if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi; }; nodeok(){ have node && [ "$(node -p "process.versions.node.split(\".\")[0]")" -ge 22 ]; }; export PATH="/usr/local/bin:/opt/homebrew/bin:/opt/homebrew/opt/node@22/bin:/usr/local/opt/node@22/bin:$PATH"; if [ -x /opt/homebrew/bin/brew ]; then eval "$(/opt/homebrew/bin/brew shellenv)"; elif [ -x /usr/local/bin/brew ]; then eval "$(/usr/local/bin/brew shellenv)"; fi; if ! have git || ! nodeok; then if ! have brew; then echo "Homebrew non trovato. Provo a installarlo..."; NONINTERACTIVE=1 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)" || true; if [ -x /opt/homebrew/bin/brew ]; then eval "$(/opt/homebrew/bin/brew shellenv)"; elif [ -x /usr/local/bin/brew ]; then eval "$(/usr/local/bin/brew shellenv)"; fi; fi; if have brew; then if ! have git; then brew install git; fi; if ! nodeok; then brew install node@22; export PATH="$(brew --prefix node@22)/bin:$PATH"; hash -r; fi; fi; fi; if ! have git; then echo "Git non è ancora disponibile. Completa l installazione nella finestra di macOS, poi riesegui questo comando."; echo "Per autenticarti su GitHub: gh auth login, oppure usa un token personale quando Git chiede username e password."; xcode-select --install || true; exit 1; fi; if ! nodeok; then pkg=$(curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | awk "/ node-v22[.][0-9.]*[.]pkg$/ { print \$2; exit }"); test -n "$pkg"; curl -fsSL "https://nodejs.org/dist/latest-v22.x/$pkg" -o "/tmp/sakso-$pkg"; root installer -pkg "/tmp/sakso-$pkg" -target /; export PATH="/usr/local/bin:$PATH"; hash -r; fi; have git; nodeok; if [ -d sakso ]; then cd sakso && git pull || exit 1; else git clone https://github.com/mikeminer/sakso.git && cd sakso || exit 1; fi; chmod +x start-server.sh; ./start-server.sh'
```

**Linux (`bash`)**

```bash
/bin/bash -c 'set -e; have(){ command -v "$1" >/dev/null 2>&1; }; root(){ if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi; }; rootE(){ if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo -E "$@"; fi; }; nodeok(){ have node && [ "$(node -p "process.versions.node.split(\".\")[0]")" -ge 22 ]; }; export PATH="/usr/local/bin:$PATH"; if ! have git || ! nodeok; then if have apt-get; then root apt-get update; root env DEBIAN_FRONTEND=noninteractive apt-get install -y git curl ca-certificates gnupg; if ! nodeok; then curl -fsSL https://deb.nodesource.com/setup_22.x | rootE bash -; root env DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs; fi; elif have dnf; then root dnf install -y git curl ca-certificates; if ! nodeok; then root dnf install -y nodejs npm || true; hash -r; if ! nodeok; then curl -fsSL https://rpm.nodesource.com/setup_22.x | root bash -; root dnf install -y nodejs; fi; fi; elif have yum; then root yum install -y git curl ca-certificates; if ! nodeok; then root yum install -y nodejs npm || true; hash -r; if ! nodeok; then curl -fsSL https://rpm.nodesource.com/setup_22.x | root bash -; root yum install -y nodejs; fi; fi; elif have pacman; then root pacman -Sy --noconfirm git curl ca-certificates nodejs npm; elif have zypper; then root zypper --non-interactive install git curl ca-certificates; if ! nodeok; then root zypper --non-interactive install nodejs npm || true; hash -r; if ! nodeok; then curl -fsSL https://rpm.nodesource.com/setup_22.x | root bash -; root zypper --non-interactive install nodejs; fi; fi; else echo "Non trovo apt, dnf, yum, pacman o zypper. Installa Git e Node.js 22, poi riesegui." >&2; exit 1; fi; fi; hash -r; have git; nodeok; if [ -d sakso ]; then cd sakso && git pull || exit 1; else git clone https://github.com/mikeminer/sakso.git && cd sakso || exit 1; fi; chmod +x start-server.sh; ./start-server.sh'
```

Se hai già Git e Node.js 22:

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

Se le conversioni falliscono con un errore sugli strumenti audio, controlla che `/tmp` nel container sia montato con `exec`. Il binario standalone di `yt-dlp` estrae le librerie in una cartella temporanea e, con `noexec`, non riesce ad avviarsi. Compose usa `/tmp:exec,size=1g,mode=1777`. L'immagine imposta anche `SAKSO_TOOL_TMPDIR=/opt/sakso/tmp`, così `yt-dlp` può estrarsi anche se `/tmp` è `noexec`.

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

L'app desktop usa la stessa interfaccia della versione web, quindi supporta WAV 16 bit / 44,1 kHz, WAV 24 bit / 48 kHz e i download multipli. Con più link scegli una cartella e i file vengono salvati uno dopo l'altro.

## Windows XP SP3 (32-bit)

Windows XP non può eseguire Electron, Node.js o Deno. L'edizione XP è un programma Win32 nativo, `SaksoXP.exe`, distribuito come zip portatile:

- `Sakso-1.1.0-windows-xp-x86.zip`

Lo zip contiene `SaksoXP.exe`, `LEGGIMI-XP.txt` e la cartella `bin\` con `yt-dlp.exe` per Windows XP, QuickJS 32-bit (`qjs.exe`), `ffmpeg.exe` per XP e le DLL necessarie.

Requisiti: Windows XP Service Pack 3, 32 bit. Estrai tutto lo zip, poi apri `SaksoXP.exe`. Incolla uno o più link YouTube, uno per riga, scegli WAV 16 bit 44,1 kHz, WAV 24 bit 48 kHz, FLAC lossless, MP3 320 kbps o MP3 256 kbps, conferma la cartella (di default il Desktop) e premi **Scarica**. I link vengono elaborati in sequenza; alla fine compare il riepilogo `X completati, Y errori`.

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
3. Scegli **Scarica WAV 16 bit 44,1 kHz**, **Scarica WAV 24 bit 48 kHz**, **Scarica FLAC**, **Scarica MP3 320 kbps** oppure **Scarica MP3 256 kbps**.
4. Segui la coda: ogni file si può riscaricare, e con due o più file pronti compare **Scarica tutto (ZIP)**.

Usa Sakso solo per contenuti che puoi scaricare.

## Licenza

Sakso è software libero rilasciato con licenza **GNU Affero General Public License v3** (`AGPL-3.0-only`).

Copyright (C) 2026 ANIMA Industrie Cibernetiche SRLS <anima@industriecibernetiche.it>

Questo programma è software libero: puoi ridistribuirlo e/o modificarlo secondo i termini della GNU Affero General Public License, versione 3, pubblicata dalla Free Software Foundation.

Il testo completo è nel file [`LICENSE`](LICENSE). Il titolare del copyright è indicato anche in [`COPYRIGHT`](COPYRIGHT). Gli strumenti di terze parti inclusi o scaricati a runtime (yt-dlp, FFmpeg, Deno, QuickJS e il fork yt-dlp per Windows XP) restano soggetti alle rispettive licenze, riassunte in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

Chi offre Sakso come servizio di rete deve mettere a disposizione degli utenti il codice sorgente corrispondente della propria versione, come richiesto dall'articolo 13 della AGPL. L'URL del codice sorgente mostrato nell'interfaccia si imposta con `SAKSO_SOURCE_URL` (valore predefinito: `https://github.com/mikeminer/sakso`).
