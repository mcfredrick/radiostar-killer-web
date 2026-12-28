# radiostar-killer-web

Client-side (browser-only, no server) proof of concept for the radiostar-killer
pipeline: beat detection, clip assignment, video composition, and visual
effects, all running in the browser via WebAssembly and the WebCodecs API.

## Status

Working end-to-end, validated against a full real song (140s, 71 beat
groups) and a full real clip library (36 clips, 1080p through 4K, portrait
and landscape). Real audio decode (Web Audio API), real beat detection
(`beat-track-rs` compiled to `wasm32`, [`beat-track-wasm`](../beat-track-wasm)),
real clip trim/loop/resize/crop and concatenation (WebCodecs via
[Mediabunny](https://mediabunny.dev)), real visual effects (`clipfx-rs`
compiled to `wasm32`, [`clipfx-wasm`](../clipfx-wasm)), real audio muxing.
Video-only build finalizes first as a checkpoint; audio is muxed as a
separate, fast, independently-retryable remux step, so a failure there
doesn't discard the (much slower) video work. Full-song build: ~40s without
effects, ~250s with effects enabled on every eligible clip (effects call
`getImageData`/`putImageData` per frame, which has real cost).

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
| `clipfx-wasm` (sibling repo) | `wasm-bindgen` wrapper exposing `clipfx-rs`'s 11 per-frame effects to JS |
| `src/pipeline.js` | Orchestration: decode audio, detect beats, group beats, assign clips, build composed video (with effects) via Mediabunny, checkpoint + remux audio separately |
| `src/filepicker.js` | File pickers via the File System Access API, which remembers the last-used directory per picker `id` in Chromium browsers; falls back to a plain `<input type=file>` elsewhere |
| `src/main.js` | UI: file pickers, effect toggle/rate, build button, retry-audio-mux button, VHS-look pass button, progress log, video preview, download links |

Retro VHS/CRT theme throughout (scanlines, chromatic-aberration title, tape-deck
buttons). A "VHS look" pass is also a real feature, not just page styling: it
re-decodes the built video and bakes scanlines, vignette, a warm/desaturated
color grade, and a cheap chromatic-aberration pass into the actual frames
(canvas filters + a cached overlay canvas, no per-pixel JS needed), then
remuxes the original audio back in. Offered as a separate download alongside
the clean version, generated on demand from the already-built video (no
clip re-processing). Analytics: self-hosted Plausible.

## Run it

```
npm install
npm run dev
```

Open the printed local URL, select clips + an audio file, click "Build video".

## Automated test

`run-pipeline-test.mjs` drives the whole flow via Playwright with real local
files (using hidden `#clips-test-hook`/`#audio-test-hook` inputs, since
Playwright can't drive the native File System Access picker or its OS
dialog) and saves the output to `/tmp/browser_pipeline_output.mp4`:

```
node run-pipeline-test.mjs [--clips-file <path-list.txt>] <clip1> <clip2> ... <audioFile>
EFFECTS=1 node run-pipeline-test.mjs ...   # exercise the effects path
```

## Not yet done

- No error handling for unsupported browsers (e.g. no WebCodecs, no
  File System Access API beyond the picker fallback).
- Effect selection is random-per-clip only (mirroring the Python version's
  `--effects --effect-rate`); no UI to force a specific named effect yet.
- Not yet ported from the Python version: transitions, split screen, climax
  burst, generated visualizer clips, title card/info overlay, shorts
  generation.

## Pro

Widescreen 1080p stays free. Vertical 9:16, square and 4K output are Pro
(`src/pro.js`). Pro is a $39 one-time unlock sold with a Stripe Payment Link
with Managed Payments turned on, so Stripe is the seller of record and handles
sales tax and VAT.

How a sale works:

1. The Payment Link's "after payment" redirect is
   `https://radiostar-killer.dayjob.dev/?session_id={CHECKOUT_SESSION_ID}`.
2. The page posts the session id to `/api/claim` (`functions/api/claim.js`, a
   Cloudflare Pages Function). It checks with Stripe that the session is paid,
   came from the Pro Payment Link and isn't refunded, then returns a Pro key.
3. The key is the session id plus an HMAC of it (`lib/license.js`), so no
   database is needed. The page stores it and shows it for use on another
   computer; `/api/verify` rechecks it weekly, so a refund turns Pro off.

Settings:

| Where | Name | What |
|---|---|---|
| `.env.production` | `VITE_PRO_CHECKOUT_URL` | the Payment Link URL (public). Unset = Pro shows "coming soon". |
| GitHub secret | `STRIPE_KEY` | restricted key, Read on Checkout Sessions, Payment Intents and Charges |
| GitHub secret | `LICENSE_SECRET` | random string that signs keys; never change it, or old keys stop working |
| GitHub secret | `STRIPE_PAYMENT_LINK_ID` | the Payment Link's id (`plink_...`) |

The deploy workflow copies the three GitHub secrets to the Cloudflare Pages
project as Function secrets. Tests: `node --test tests/license.test.mjs`.
Until `VITE_PRO_CHECKOUT_URL` is set, Pro shows as coming soon and links to
`/pro/` (`public/pro/index.html`, not indexed). Its page views in Plausible are the
main demand signal; no goal setup is needed to see them.

Plausible events: `video_started`, `video_finished`, `pro_clicked`, `pro_purchased`
(custom events show in Plausible once a goal with the same name is added).
