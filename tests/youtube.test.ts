import assert from "node:assert/strict";
import test from "node:test";
import {
  contentDisposition,
  formatDuration,
  parseAudioChoice,
  parseBitrate,
  parseYoutubeUrl,
  sanitizeFilename,
} from "../lib/youtube.ts";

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
  assert.equal(sanitizeFilename("   "), "audio-youtube.mp3");
  assert.equal(sanitizeFilename("   ", "flac"), "audio-youtube.flac");
  assert.equal(formatDuration(75), "1:15");
  assert.equal(formatDuration(3661), "1:01:01");
  assert.equal(parseBitrate("320"), 320);
  assert.equal(parseBitrate(128), null);
  assert.deepEqual(parseAudioChoice("flac", undefined), { format: "flac", bitrate: null });
  assert.deepEqual(parseAudioChoice("mp3", 256), { format: "mp3", bitrate: 256 });
  assert.deepEqual(parseAudioChoice(undefined, 320), { format: "mp3", bitrate: 320 });
  assert.equal(parseAudioChoice("wav", 320), null);
  assert.equal(parseAudioChoice("mp3", 128), null);
  assert.match(contentDisposition("Caffè.mp3"), /filename\*=UTF-8''Caff%C3%A8\.mp3/);
  assert.match(contentDisposition("Caffè.flac"), /filename\*=UTF-8''Caff%C3%A8\.flac/);
});
