# Avvisi di terze parti

Sakso è distribuito con licenza AGPL-3.0-only. I programmi seguenti non fanno parte del codice di Sakso: vengono scaricati o inclusi nei pacchetti desktop e restano soggetti alle rispettive licenze.

## yt-dlp

- Progetto: [yt-dlp/yt-dlp](https://github.com/yt-dlp/yt-dlp)
- Uso: download dell'audio dai link YouTube nelle edizioni web e desktop
- Licenza del codice sorgente: [The Unlicense](https://unlicense.org/)
- Note: i binari standalone delle release (`yt-dlp.exe`, `yt-dlp_linux`, `yt-dlp_linux_aarch64`, `yt-dlp_macos`) sono pacchetti PyInstaller. Secondo il progetto, quei file includono codice GPLv3+ e l'opera combinata è quindi GPLv3+. Vedere `THIRD_PARTY_LICENSES.txt` nelle release di yt-dlp.

## Fork yt-dlp per Windows XP

- Progetto: [nicolaasjan/yt-dlp](https://github.com/nicolaasjan/yt-dlp)
- Uso: `yt-dlp.exe` nell'edizione Windows XP (`yt-dlp_x86_winXP.zip`)
- Licenza del codice sorgente: The Unlicense, come il progetto upstream
- Note: anche questo fork documenta che gli eseguibili PyInstaller delle release sono GPLv3+.

## FFmpeg e ffprobe

- Progetto: [FFmpeg](https://ffmpeg.org/)
- Uso: conversione in WAV, FLAC e MP3
- Licenza: FFmpeg è LGPL-2.1-or-later. Se la build include componenti GPL (per esempio libx264), si applica la GPL. La licenza dipende quindi dalla build.
- Build usate da Sakso:
  - Desktop e server senza Docker: binari statici scaricati tramite [ffmpeg-static b6.1.1](https://github.com/eugeneware/ffmpeg-static/releases/tag/b6.1.1). Le fonti dichiarate sono [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) (Windows, GPLv3), [John Van Sickle](https://johnvansickle.com/ffmpeg/) (Linux, GPLv3), [evermeet.cx](https://evermeet.cx/ffmpeg/) (macOS Intel, compilato con `--enable-gpl --enable-version3`) e [osxexperts.net](https://osxexperts.net/) (macOS Apple Silicon; la licenza dipende da quella build).
  - Immagine Docker: pacchetto `ffmpeg` della distribuzione Debian, la cui licenza dipende da quella build.
  - Edizione Windows XP: build statica a 32 bit per XP (`ffmpeg-win32-XP-static-latest.7z`, con fallback a [tumagonx/XPitory](https://github.com/tumagonx/XPitory)). Anche in questo caso vale LGPL oppure GPL a seconda della build.

## Deno

- Progetto: [denoland/deno](https://github.com/denoland/deno)
- Uso: runtime JavaScript per yt-dlp nelle edizioni web e desktop
- Licenza: MIT
- Copyright: 2018-2026 the Deno authors

## QuickJS

- Progetto: [QuickJS](https://bellard.org/quickjs/)
- Uso: `qjs.exe` a 32 bit come runtime JavaScript nell'edizione Windows XP
- Licenza: MIT
- Copyright: Fabrice Bellard e Charlie Gordon, salvo diversa indicazione nei sorgenti

Questi avvisi non sostituiscono i testi di licenza originali. Per i dettagli, consultare i progetti elencati sopra.
