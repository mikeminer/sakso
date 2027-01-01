// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import {
  audioContentType,
  audioFileExtension,
  contentDisposition,
  filenameForChoice,
  formatDuration,
  MAX_BATCH_LINKS,
  parseAudioChoice,
  parseBitrate,
  parseYoutubeBatch,
  parseYoutubeUrl,
  sanitizeFilename,
  wavPostprocessorArgs,
} from "../lib/youtube.ts";
import { buildZipStore, crc32, uniqueZipNames } from "../lib/zip.ts";

test("accepts the supported YouTube URL shapes", () => {
  const samples = [
    "https://www.youtube.com/watch?v=jNQXAC9IVRw",
    "https://youtube.com/watch?v=jNQXAC9IVRw&list=PLtest",
    "https://youtu.be/jNQXAC9IVRw",
    "https://www.youtube.com/shorts/jNQXAC9IVRw",
    "https://music.youtube.com/watch?v=jNQXAC9IVRw&feature=share",
    "youtube.com/watch?v=jNQXAC9IVRw",
    "https://m.youtube.com/watch?v=jNQXAC9IVRw",
  ];

  for (const sample of samples) {
    const parsed = parseYoutubeUrl(sample);
    assert.equal(parsed?.videoId, "jNQXAC9IVRw", sample);
    assert.equal(parsed?.canonicalUrl, "https://www.youtube.com/watch?v=jNQXAC9IVRw");
  }
});

test("rejects non-YouTube and malformed links", () => {
  const samples = [
    "",
    "https://example.com/watch?v=jNQXAC9IVRw",
    "https://youtube.com.evil.test/watch?v=jNQXAC9IVRw",
    "https://www.youtube.com/watch?v=short",
    "javascript:alert(1)",
    "https://www.youtube.com/playlist?list=PLtest",
    "https://user:pass@www.youtube.com/watch?v=jNQXAC9IVRw",
  ];

  for (const sample of samples) {
    assert.equal(parseYoutubeUrl(sample), null, sample);
  }
});

test("sanitizes download filenames and bitrates", () => {
  assert.equal(sanitizeFilename("Canzone: estate / live?.mp3"), "Canzone estate live.mp3");
  assert.equal(sanitizeFilename("Canzone: estate / live?.flac", "flac"), "Canzone estate live.flac");
  assert.equal(sanitizeFilename("Canzone: estate / live?.wav", "wav"), "Canzone estate live.wav");
  assert.equal(sanitizeFilename("   "), "audio-youtube.mp3");
  assert.equal(sanitizeFilename("   ", "flac"), "audio-youtube.flac");
  assert.equal(sanitizeFilename("   ", "wav"), "audio-youtube.wav");
  assert.equal(formatDuration(75), "1:15");
  assert.equal(formatDuration(3661), "1:01:01");
  assert.equal(parseBitrate("320"), 320);
  assert.equal(parseBitrate(128), null);
  assert.deepEqual(parseAudioChoice("flac", undefined), { format: "flac", bitrate: null });
  assert.deepEqual(parseAudioChoice("wav", undefined), { format: "wav16", bitrate: null });
  assert.deepEqual(parseAudioChoice("wav16", undefined), { format: "wav16", bitrate: null });
  assert.deepEqual(parseAudioChoice("wav24", undefined), { format: "wav24", bitrate: null });
  assert.deepEqual(parseAudioChoice("mp3", 256), { format: "mp3", bitrate: 256 });
  assert.deepEqual(parseAudioChoice(undefined, 320), { format: "mp3", bitrate: 320 });
  assert.equal(parseAudioChoice("ogg", 320), null);
  assert.equal(parseAudioChoice("mp3", 128), null);
  assert.equal(audioContentType("wav"), "audio/wav");
  assert.equal(audioContentType("wav16"), "audio/wav");
  assert.equal(audioContentType("wav24"), "audio/wav");
  assert.equal(audioContentType("flac"), "audio/flac");
  assert.equal(audioContentType("mp3"), "audio/mpeg");
  assert.equal(audioFileExtension("wav16"), "wav");
  assert.equal(audioFileExtension("wav24"), "wav");
  assert.equal(filenameForChoice("Canzone estate", { format: "wav16", bitrate: null }), "Canzone estate (16-bit 44.1kHz).wav");
  assert.equal(filenameForChoice("Canzone estate", { format: "wav24", bitrate: null }), "Canzone estate (24-bit 48kHz).wav");
  assert.equal(wavPostprocessorArgs("wav16"), "ExtractAudio:-acodec pcm_s16le -ar 44100");
  assert.equal(wavPostprocessorArgs("wav24"), "ExtractAudio:-acodec pcm_s24le -ar 48000");
  assert.match(contentDisposition("Caffè.mp3"), /filename\*=UTF-8''Caff%C3%A8\.mp3/);
  assert.match(contentDisposition("Caffè.flac"), /filename\*=UTF-8''Caff%C3%A8\.flac/);
  assert.match(contentDisposition("Caffè.wav"), /filename\*=UTF-8''Caff%C3%A8\.wav/);
});

test("parses a batch of YouTube links one per line", () => {
  const parsed = parseYoutubeBatch(`
    https://youtu.be/jNQXAC9IVRw

    https://www.youtube.com/watch?v=jNQXAC9IVRw
    not-a-link
    https://www.youtube.com/shorts/dQw4w9wgGcQ
  `);

  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0]?.videoId, "jNQXAC9IVRw");
  assert.equal(parsed.items[1]?.videoId, "dQw4w9wgGcQ");
  assert.equal(parsed.duplicatesRemoved, 1);
  assert.equal(parsed.invalid.length, 1);
  assert.equal(parsed.invalid[0]?.raw, "not-a-link");
  assert.equal(parsed.overLimit, false);
});

test("caps a batch at the maximum number of unique links", () => {
  const unique = Array.from({ length: MAX_BATCH_LINKS + 3 }, (_, index) => {
    const n = String(index).padStart(11, "0");
    return `https://youtu.be/${n}`;
  });
  const parsed = parseYoutubeBatch(unique.join("\n"));
  assert.equal(parsed.overLimit, true);
  assert.equal(parsed.items.length, MAX_BATCH_LINKS);
});

test("builds a store-only zip with unique names", () => {
  const data = new TextEncoder().encode("sakso");
  assert.equal(crc32(data), 0x66578f59);
  assert.deepEqual(uniqueZipNames(["a.wav", "a.wav", "b.mp3"]), ["a.wav", "a-2.wav", "b.mp3"]);
  const zip = buildZipStore([{ name: "ciao.wav", data }]);
  assert.equal(zip[0], 0x50);
  assert.equal(zip[1], 0x4b);
  assert.ok(zip.length > data.length);
});
