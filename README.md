# radiostar-killer-web

Client-side (browser-only, no server) proof of concept for the radiostar-killer
pipeline: beat detection, clip assignment, and video composition, all running
in the browser via WebAssembly and the WebCodecs API.

## Status

Working end-to-end. Real audio decode (Web Audio API), real beat detection
(`beat-track-rs` compiled to `wasm32` via a small wrapper crate,
[`beat-track-wasm`](../beat-track-wasm)), real clip trim/loop/resize/crop and
concatenation (WebCodecs via [Mediabunny](https://mediabunny.dev)), real
audio muxing. Validated against real 1080p/4K stock clips and a real song: a
15s test video built from 3 real clips (including a 4K one) completed in
7.7s total, entirely in-browser.

## Why WebCodecs instead of ffmpeg.wasm

Both were tested against the same real 4K clip. `ffmpeg.wasm`'s
multi-threaded core crashed with an out-of-memory error on the first frame
(filed upstream: [ffmpegwasm/ffmpeg.wasm#946](https://github.com/ffmpegwasm/ffmpeg.wasm/issues/946)),
and its single-threaded core completed but at roughly 0.01x realtime.
WebCodecs uses the OS's native hardware video codec instead of software
decoding in a fixed WASM heap, and converted the same clip in 2.4 seconds.
Browser support: Chrome/Edge 94+, Firefox 130+ desktop (not Firefox for
Android), Safari 26+.

The `run-spike*.mjs` / `spike2.js` files are kept as a record of the
`ffmpeg.wasm` investigation that led to this decision.

## Architecture

| Piece | Role |
|---|---|
| `beat-track-wasm` (sibling repo) | `wasm-bindgen` wrapper exposing `beat-track-rs`'s `analyze_samples` to JS |
| `src/pipeline.js` | Orchestration: decode audio, detect beats, group beats, assign clips, build composed video via Mediabunny's `CanvasSink`/`CanvasSource`/`AudioBufferSource` |
| `src/main.js` | Minimal UI: file inputs, build button, progress log, video preview |

## Run it

```
npm install
npm run dev
```

Open the printed local URL, select clips + an audio file, click "Build video".

## Automated test

`run-pipeline-test.mjs` drives the whole flow via Playwright with real local
files and saves the output to `/tmp/browser_pipeline_output.mp4`:

```
node run-pipeline-test.mjs <clip1> <clip2> ... <audioFile>
```

## Not yet done

- Visual effects (`clipfx-rs`) aren't wired in yet — frames are drawn as-is.
- No UI polish, error handling for unsupported browsers, or progress bar
  (just a scrolling text log).
- Not deployed anywhere yet (Cloudflare Pages project `radiostar-killer` was
  created but nothing has been pushed to it).
- Only tested with a 15s/3-clip subset; not yet run against a full-length
  real song with a full clip library.
