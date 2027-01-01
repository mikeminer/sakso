// SPDX-License-Identifier: AGPL-3.0-only
"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { SaksoMark } from "./logo";
import { readJsonResponse } from "@/lib/read-json";
import {
  MAX_BATCH_LINKS,
  parseYoutubeBatch,
  parseYoutubeUrl,
  type AudioChoiceFormat,
} from "@/lib/youtube";
import { buildZipStore, uniqueZipNames } from "@/lib/zip";

type VideoInfo = {
  id: string;
  title: string;
  channel: string;
  durationLabel: string | null;
  thumbnail: string | null;
};

type DownloadChoice = "wav16" | "wav24" | "flac" | 320 | 256;

type QueueStatus = "attesa" | "corso" | "completato" | "errore";

type QueueItem = {
  id: string;
  url: string;
  label: string;
  status: QueueStatus;
  progress: string | null;
  error: string | null;
  filename: string | null;
  blob: Blob | null;
};

declare global {
  interface Window {
    saksoDesktop?: {
      isDesktop: true;
      chooseOutputFolder: () => Promise<string | null>;
      clearOutputFolder: () => Promise<void>;
    };
  }
}

export function SaksoApp({ sourceUrl }: { sourceUrl: string }) {
  const [text, setText] = useState("");
  const [info, setInfo] = useState<VideoInfo | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [downloading, setDownloading] = useState<DownloadChoice | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const previewRequest = useRef(0);
  const cancelBatch = useRef(false);

  const batch = useMemo(() => parseYoutubeBatch(text), [text]);
  const singleUrl = batch.items.length === 1 && batch.invalid.length === 0 && !batch.overLimit
    ? batch.items[0]!.canonicalUrl
    : null;
  const single = singleUrl ? parseYoutubeUrl(singleUrl) : null;
  const canDownload = batch.items.length > 0 && !batch.overLimit && downloading === null;

  useEffect(() => {
    if (!singleUrl) {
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
          body: JSON.stringify({ url: singleUrl }),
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
  }, [singleUrl]);

  async function pasteFromClipboard() {
    setError(null);
    try {
      const clipboard = await navigator.clipboard.readText();
      if (!clipboard.trim()) {
        setError("Gli appunti sono vuoti.");
        return;
      }
      setText(clipboard.replace(/^\uFEFF/, "").replace(/\s+$/g, "").replace(/^\s+/g, ""));
    } catch {
      inputRef.current?.focus();
      setError("Tocca il campo e incolla i link.");
    }
  }

  function clearAll() {
    previewRequest.current += 1;
    cancelBatch.current = true;
    setText("");
    setInfo(null);
    setPreviewError(null);
    setStatus(null);
    setError(null);
    setLoadingPreview(false);
    setQueue([]);
    inputRef.current?.focus();
  }

  async function startDownload(choice: DownloadChoice) {
    if (!canDownload) return;
    const parsedBatch = parseYoutubeBatch(text);
    if (parsedBatch.overLimit) {
      setError(`Puoi scaricare al massimo ${MAX_BATCH_LINKS} link per volta.`);
      return;
    }
    if (parsedBatch.items.length === 0) {
      setError("Incolla almeno un link YouTube valido.");
      return;
    }

    const desktop = window.saksoDesktop;
    if (desktop) {
      if (parsedBatch.items.length > 1) {
        const folder = await desktop.chooseOutputFolder();
        if (!folder) {
          setError("Scegli una cartella per salvare i file.");
          return;
        }
      } else {
        await desktop.clearOutputFolder();
      }
    }

    cancelBatch.current = false;
    setDownloading(choice);
    setError(null);
    setStatus(conversionLabel(choice, parsedBatch.items.length));

    const nextQueue: QueueItem[] = parsedBatch.items.map((item, index) => ({
      id: `${item.videoId}-${index}`,
      url: item.canonicalUrl,
      label: item.canonicalUrl,
      status: "attesa",
      progress: null,
      error: null,
      filename: null,
      blob: null,
    }));
    setQueue(nextQueue);

    const completed: QueueItem[] = [];
    for (let index = 0; index < nextQueue.length; index += 1) {
      if (cancelBatch.current) break;
      const current = nextQueue[index]!;
      updateQueueItem(current.id, { status: "corso", progress: conversionLabel(choice, 1) });
      setStatus(`Conversione ${index + 1} di ${nextQueue.length}...`);

      try {
        const result = await convertWithRetry(current.url, choice);
        if (cancelBatch.current) break;
        const finished: QueueItem = {
          ...current,
          status: "completato",
          progress: null,
          filename: result.filename,
          blob: result.blob,
        };
        updateQueueItem(current.id, finished);
        completed.push(finished);
        await saveAudioBlob(result.blob, result.filename);
      } catch (downloadError) {
        const message = italianClientError(downloadError, "Download non riuscito. Riprova.");
        updateQueueItem(current.id, { status: "errore", progress: null, error: message });
      }
    }

    const failed = nextQueue.length - completed.length;
    if (completed.length === 0) {
      setStatus(null);
      setError(failed > 0 ? "Nessun file è stato convertito. Controlla i link e riprova." : null);
    } else if (failed > 0) {
      setStatus(`${completed.length} completati, ${failed} errori.`);
    } else {
      setStatus(completed.length === 1 ? downloadStartedLabel(choice) : `${completed.length} file pronti.`);
    }
    if (desktop) await desktop.clearOutputFolder();
    setDownloading(null);
  }

  function updateQueueItem(id: string, patch: Partial<QueueItem>) {
    setQueue((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  async function downloadItem(item: QueueItem) {
    if (!item.blob || !item.filename) return;
    await saveAudioBlob(item.blob, item.filename);
  }

  async function downloadZip() {
    const ready = queue.filter((item) => item.status === "completato" && item.blob && item.filename);
    if (ready.length < 2) return;
    const names = uniqueZipNames(ready.map((item) => item.filename!));
    const entries = [];
    for (let index = 0; index < ready.length; index += 1) {
      const data = new Uint8Array(await ready[index]!.blob!.arrayBuffer());
      entries.push({ name: names[index]!, data });
    }
    const zip = buildZipStore(entries);
    const bytes = new Uint8Array(zip.byteLength);
    bytes.set(zip);
    const blob = new Blob([bytes.buffer], { type: "application/zip" });
    await saveAudioBlob(blob, "sakso-audio.zip");
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (batch.items.length === 0) {
      setError("Incolla almeno un link YouTube valido.");
      return;
    }
    setError(null);
  }

  const readyCount = queue.filter((item) => item.status === "completato").length;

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
        <h1>Uno o più link. Scegli il formato.</h1>
        <p className="lead">
          Incolla uno o più link YouTube, uno per riga, e scarica l&apos;audio in WAV 16 bit / 44,1 kHz, WAV 24 bit / 48 kHz, FLAC lossless, oppure in MP3 a 320 o 256 kbps.
        </p>

        <form onSubmit={onSubmit}>
          <label className="label" htmlFor="youtube-url">
            Link YouTube, uno per riga
          </label>
          <div className="input-row">
            <textarea
              ref={inputRef}
              id="youtube-url"
              name="url"
              rows={5}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder={"https://youtu.be/...\nhttps://www.youtube.com/watch?v=..."}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setError(null);
              }}
            />
          </div>
          <div className="quick-actions">
            <button type="button" className="ghost" onClick={pasteFromClipboard} disabled={downloading !== null}>
              Incolla
            </button>
            <button type="button" className="ghost" onClick={clearAll} disabled={!text && !info && queue.length === 0}>
              Pulisci
            </button>
          </div>
        </form>

        {batch.items.length > 0 && !batch.overLimit && (
          <div className="downloads">
            <button type="button" className="export wav" disabled={!canDownload} onClick={() => startDownload("wav16")}>
              <span>{downloading === "wav16" ? "Conversione in corso..." : "Scarica WAV 16 bit 44,1 kHz"}</span>
              <span className="export-spec">WAV · CD</span>
            </button>
            <button type="button" className="export wav" disabled={!canDownload} onClick={() => startDownload("wav24")}>
              <span>{downloading === "wav24" ? "Conversione in corso..." : "Scarica WAV 24 bit 48 kHz"}</span>
              <span className="export-spec">WAV · 24 BIT</span>
            </button>
            <p className="note wav-hint">
              YouTube fornisce audio compresso (Opus a 48 kHz). Il WAV 24 bit / 48 kHz evita il ricampionamento, ma non aggiunge qualità.
            </p>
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

        {single && (loadingPreview || info || previewError) && (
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

        {batch.overLimit && (
          <p className="error" role="alert">
            Puoi scaricare al massimo {MAX_BATCH_LINKS} link per volta.
          </p>
        )}
        {batch.invalid.length > 0 && (
          <div className="error" role="alert">
            <p>Alcune righe non sono link YouTube validi e verranno saltate:</p>
            <ul className="invalid-lines">
              {batch.invalid.map((item) => (
                <li key={`${item.lineNumber}-${item.raw}`}>
                  Riga {item.lineNumber}: {item.raw}
                </li>
              ))}
            </ul>
          </div>
        )}
        {batch.duplicatesRemoved > 0 && (
          <p className="note">
            {batch.duplicatesRemoved === 1 ? "1 link duplicato ignorato." : `${batch.duplicatesRemoved} link duplicati ignorati.`}
          </p>
        )}
        {text.trim() && batch.items.length === 0 && batch.invalid.length === 0 && (
          <p className="error">Incolla un link YouTube valido: watch, youtu.be, Shorts o YouTube Music.</p>
        )}

        {queue.length > 0 && (
          <ol className="queue" aria-live="polite">
            {queue.map((item, index) => (
              <li key={item.id} className={`queue-item ${item.status}`}>
                <div>
                  <p className="queue-title">
                    {index + 1}. {item.filename || item.label}
                  </p>
                  <p className="queue-status">
                    {statusLabel(item)}
                    {item.progress ? ` · ${item.progress}` : ""}
                    {item.error ? ` · ${item.error}` : ""}
                  </p>
                </div>
                {item.status === "completato" && (
                  <button type="button" className="ghost queue-download" onClick={() => downloadItem(item)}>
                    Scarica
                  </button>
                )}
              </li>
            ))}
          </ol>
        )}

        {readyCount >= 2 && downloading === null && (
          <button type="button" className="export zip" onClick={() => downloadZip()}>
            <span>Scarica tutto (ZIP)</span>
            <span className="export-spec">{readyCount} FILE</span>
          </button>
        )}

        {status && <p className="status">{status}</p>}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        <p className="note">
          Funziona con youtube.com, youtu.be, Shorts e music.youtube.com. Massimo {MAX_BATCH_LINKS} link per volta. Usa l&apos;app solo per contenuti che puoi scaricare.
        </p>
      </section>

      <footer className="license">
        <span>© 2026 ANIMA Industrie Cibernetiche SRLS</span>
        <span aria-hidden="true">·</span>
        <a href="mailto:anima@industriecibernetiche.it">anima@industriecibernetiche.it</a>
        <span aria-hidden="true">·</span>
        <a href="https://www.gnu.org/licenses/agpl-3.0.html" rel="noreferrer">
          Licenza AGPL-3.0
        </a>
        <span aria-hidden="true">·</span>
        <a href={sourceUrl} rel="noreferrer">
          Codice sorgente
        </a>
      </footer>
    </main>
  );
}

function conversionLabel(choice: DownloadChoice, count: number): string {
  const format = choice === "wav16"
    ? "WAV 16 bit / 44,1 kHz"
    : choice === "wav24"
      ? "WAV 24 bit / 48 kHz"
      : choice === "flac"
        ? "FLAC"
        : `MP3 ${choice} kbps`;
  return count > 1 ? `Conversione in ${format}...` : `Conversione in ${format}...`;
}

function downloadStartedLabel(choice: DownloadChoice): string {
  if (choice === "wav16") return "Download WAV 16 bit / 44,1 kHz avviato.";
  if (choice === "wav24") return "Download WAV 24 bit / 48 kHz avviato.";
  if (choice === "flac") return "Download FLAC avviato.";
  return "Download MP3 avviato.";
}

function statusLabel(item: QueueItem): string {
  if (item.status === "attesa") return "In attesa";
  if (item.status === "corso") return "In corso";
  if (item.status === "completato") return "Completato";
  return "Errore";
}

function requestBody(url: string, choice: DownloadChoice): { url: string; format: AudioChoiceFormat; bitrate?: number } {
  if (choice === "wav16") return { url, format: "wav16" };
  if (choice === "wav24") return { url, format: "wav24" };
  if (choice === "flac") return { url, format: "flac" };
  return { url, format: "mp3", bitrate: choice };
}

function fallbackFilename(choice: DownloadChoice): string {
  if (choice === "wav16") return "audio-youtube (16-bit 44.1kHz).wav";
  if (choice === "wav24") return "audio-youtube (24-bit 48kHz).wav";
  if (choice === "flac") return "audio-youtube.flac";
  return "audio-youtube.mp3";
}

async function convertWithRetry(url: string, choice: DownloadChoice): Promise<{ blob: Blob; filename: string }> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      const response = await fetch("/api/jobs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify(requestBody(url, choice)),
      });
      const contentType = response.headers.get("content-type") || "";
      if (response.status === 429) {
        const payload = await readJsonResponse<{ error?: string }>(response);
        if ((payload.error || "").includes("due conversioni") && attempt < 7) {
          await delay(1500 + attempt * 500);
          continue;
        }
        throw new Error(payload.error || "Troppe conversioni. Riprova tra qualche minuto.");
      }
      if (!response.ok || !contentType.includes("audio/")) {
        const payload = await readJsonResponse<{ error?: string }>(response);
        throw new Error(payload.error || "Download non riuscito. Riprova.");
      }
      const filename = filenameFromDisposition(response.headers.get("content-disposition")) || fallbackFilename(choice);
      const blob = await response.blob();
      return { blob, filename };
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : "";
      if (message.includes("due conversioni") && attempt < 7) {
        await delay(1500 + attempt * 500);
        continue;
      }
      throw error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Download non riuscito. Riprova.");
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

async function saveAudioBlob(blob: Blob, filename: string) {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}
