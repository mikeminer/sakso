"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { SaksoMark } from "./logo";
import { readJsonResponse } from "@/lib/read-json";
import { parseYoutubeUrl } from "@/lib/youtube";

type VideoInfo = {
  id: string;
  title: string;
  channel: string;
  durationLabel: string | null;
  thumbnail: string | null;
};

type DownloadChoice = "flac" | 320 | 256;

export default function HomePage() {
  const [url, setUrl] = useState("");
  const [info, setInfo] = useState<VideoInfo | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [downloading, setDownloading] = useState<DownloadChoice | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const previewRequest = useRef(0);

  const parsed = useMemo(() => parseYoutubeUrl(url), [url]);
  const canDownload = Boolean(parsed) && downloading === null;

  useEffect(() => {
    if (!parsed) {
      setInfo(null);
      setPreviewError(null);
      setLoadingPreview(false);
      return;
    }

    const requestId = ++previewRequest.current;
    const timer = window.setTimeout(async () => {
      setLoadingPreview(true);
      setPreviewError(null);
      setStatus("Recupero informazioni...");
      try {
        const response = await fetch("/api/info", {
          method: "POST",
          headers: { "content-type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({ url: parsed.canonicalUrl }),
        });
        const data = await readJsonResponse<VideoInfo & { error?: string }>(response);
        if (requestId !== previewRequest.current) return;
        if (!response.ok) {
          setInfo(null);
          setPreviewError(data.error || "Impossibile leggere questo video.");
          setStatus(null);
          return;
        }
        setInfo(data);
        setStatus(null);
      } catch (previewFailure) {
        if (requestId !== previewRequest.current) return;
        setInfo(null);
        setPreviewError(italianClientError(previewFailure, "Impossibile leggere questo video. Controlla la connessione."));
        setStatus(null);
      } finally {
        if (requestId === previewRequest.current) setLoadingPreview(false);
      }
    }, 280);

    return () => window.clearTimeout(timer);
  }, [parsed]);

  async function pasteFromClipboard() {
    setError(null);
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setError("Gli appunti sono vuoti.");
        return;
      }
      setUrl(text.trim());
    } catch {
      inputRef.current?.focus();
      setError("Tocca il campo e incolla il link.");
    }
  }

  function clearAll() {
    previewRequest.current += 1;
    setUrl("");
    setInfo(null);
    setPreviewError(null);
    setStatus(null);
    setError(null);
    setLoadingPreview(false);
    inputRef.current?.focus();
  }

  async function startDownload(choice: DownloadChoice) {
    if (!parsed || downloading) return;
    const flac = choice === "flac";
    setDownloading(choice);
    setError(null);
    setStatus(flac ? "Conversione in FLAC..." : `Conversione in MP3 ${choice} kbps...`);

    try {
      const response = await fetch("/api/jobs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify(
          flac
            ? { url: parsed.canonicalUrl, format: "flac" }
            : { url: parsed.canonicalUrl, format: "mp3", bitrate: choice },
        ),
      });
      const contentType = response.headers.get("content-type") || "";
      if (!response.ok || !contentType.includes("audio/")) {
        const payload = await readJsonResponse<{ error?: string }>(response);
        throw new Error(payload.error || "Download non riuscito. Riprova.");
      }

      const filename = filenameFromDisposition(response.headers.get("content-disposition"))
        || (flac ? "audio-youtube.flac" : "audio-youtube.mp3");
      await saveAudioBlob(response, filename);
      setStatus(flac ? "Download FLAC avviato." : "Download MP3 avviato.");
    } catch (downloadError) {
      setStatus(null);
      setError(italianClientError(downloadError, "Download non riuscito. Riprova."));
    } finally {
      setDownloading(null);
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!parsed) {
      setError("Incolla un link YouTube valido.");
      return;
    }
    setError(null);
  }

  return (
    <main className="page">
      <header className="brand">
        <SaksoMark size={44} />
        <div>
          <p className="wordmark">Sakso</p>
          <p className="kicker">Estrattore audio</p>
        </div>
      </header>

      <section className="panel">
        <h1>Un link. Tre formati.</h1>
        <p className="lead">Incolla un link YouTube e scarica l&apos;audio in FLAC lossless, oppure in MP3 a 320 o 256 kbps.</p>

        <form onSubmit={onSubmit}>
          <label className="label" htmlFor="youtube-url">
            Link YouTube
          </label>
          <div className="input-row">
            <input
              ref={inputRef}
              id="youtube-url"
              name="url"
              type="url"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder="https://youtu.be/..."
              value={url}
              onChange={(event) => {
                setUrl(event.target.value);
                setError(null);
              }}
            />
          </div>
          <div className="quick-actions">
            <button type="button" className="ghost" onClick={pasteFromClipboard}>
              Incolla
            </button>
            <button type="button" className="ghost" onClick={clearAll} disabled={!url && !info}>
              Pulisci
            </button>
          </div>
        </form>

        {parsed && (
          <div className="downloads">
            <button type="button" className="export flac" disabled={!canDownload} onClick={() => startDownload("flac")}>
              <span>{downloading === "flac" ? "Conversione in corso..." : "Scarica FLAC"}</span>
              <span className="export-spec">FLAC · LOSSLESS</span>
            </button>
            <button type="button" className="export mp3" disabled={!canDownload} onClick={() => startDownload(320)}>
              <span>{downloading === 320 ? "Conversione in corso..." : "Scarica MP3 320 kbps"}</span>
              <span className="export-spec">320 KBPS</span>
            </button>
            <button type="button" className="export mp3" disabled={!canDownload} onClick={() => startDownload(256)}>
              <span>{downloading === 256 ? "Conversione in corso..." : "Scarica MP3 256 kbps"}</span>
              <span className="export-spec">256 KBPS</span>
            </button>
          </div>
        )}

        {(loadingPreview || info || previewError) && (
          <article className="preview" aria-live="polite">
            {info?.thumbnail ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={info.thumbnail} alt="" />
            ) : (
              <div className="thumb-placeholder" aria-hidden="true" />
            )}
            <div>
              <h2>{info?.title || (loadingPreview ? "Recupero informazioni..." : "Anteprima non disponibile")}</h2>
              <p>{info ? info.channel : previewError || "Sto leggendo il video."}</p>
              {info && <p className="duration">{info.durationLabel ? `Durata ${info.durationLabel}` : "Durata non disponibile"}</p>}
            </div>
          </article>
        )}

        {status && <p className="status">{status}</p>}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {url && !parsed && <p className="error">Incolla un link YouTube valido: watch, youtu.be, Shorts o YouTube Music.</p>}

        <p className="note">Funziona con youtube.com, youtu.be, Shorts e music.youtube.com. Usa l&apos;app solo per contenuti che puoi scaricare.</p>
      </section>

      <footer className="license">
        Licenza · ANIMA Industrie Cibernetiche SRLS ·{" "}
        <a href="mailto:anima@industriecibernetiche.it">anima@industriecibernetiche.it</a>
      </footer>
    </main>
  );
}

function italianClientError(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : "";
  if (!message) return fallback;
  if (/doctype|unexpected token|is not valid json|failed to fetch|networkerror|load failed|unexpected error/i.test(message)) {
    return "Il server non ha risposto correttamente. Riprova.";
  }
  return message;
}

function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const encoded = header.match(/filename\*=UTF-8''([^;]+)/i);
  if (encoded?.[1]) {
    try {
      return decodeURIComponent(encoded[1]);
    } catch {
      return null;
    }
  }
  const plain = header.match(/filename="([^"]+)"/i);
  return plain?.[1] || null;
}

async function saveAudioBlob(response: Response, filename: string) {
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}
