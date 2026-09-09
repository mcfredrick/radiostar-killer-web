import {
  Input,
  Output,
  Mp4OutputFormat,
  BufferTarget,
  BlobSource,
  CanvasSource,
  AudioBufferSource,
  CanvasSink,
  EncodedVideoPacketSource,
  EncodedPacketSink,
  ALL_FORMATS,
  QUALITY_HIGH,
  QUALITY_MEDIUM,
  QUALITY_LOW,
  canEncodeAudio,
} from 'mediabunny';
import initBeatTrack, { analyze_beats } from './wasm/beat-track-wasm/beat_track_wasm.js';
import initClipfx, { apply_effect } from './wasm/clipfx-wasm/clipfx_wasm.js';

/**
 * Different browsers/OSes support different AAC encoder configurations (a
 * specific bitrate/sample-rate/channel combo can be rejected even though
 * AAC itself is supported). Probe a few real candidates rather than
 * hardcoding one, falling back to Opus and finally uncompressed PCM (which
 * can never fail to "encode", just costs more space).
 */
async function pickAudioConfig(numberOfChannels, sampleRate) {
  const candidates = [
    { codec: 'aac', quality: QUALITY_HIGH },
    { codec: 'aac', quality: QUALITY_MEDIUM },
    { codec: 'aac', quality: QUALITY_LOW },
    { codec: 'opus', quality: QUALITY_HIGH },
    { codec: 'opus', quality: QUALITY_MEDIUM },
  ];
  for (const candidate of candidates) {
    if (await canEncodeAudio(candidate.codec, { numberOfChannels, sampleRate, quality: candidate.quality })) {
      return candidate;
    }
  }
  return { codec: 'pcm-s16', quality: undefined };
}

/**
 * Thrown when the (fast) audio-muxing step fails after the (slow) video
 * build already succeeded. Carries the already-built video-only buffer so
 * callers can retry just the mux step instead of rebuilding every clip.
 */
export class AudioMuxError extends Error {
  constructor(cause, videoOnlyBuffer, audioBuffer) {
    super(`Audio muxing failed after the video was already built: ${cause && cause.message ? cause.message : cause}`);
    this.cause = cause;
    this.videoOnlyBuffer = videoOnlyBuffer;
    this.audioBuffer = audioBuffer;
  }
}

let wasmReady = null;
function ensureWasm() {
  if (!wasmReady) wasmReady = Promise.all([initBeatTrack(), initClipfx()]);
  return wasmReady;
}

// Mirrors radiostar-killer's effects.py: one random effect roll per clip
// (not per frame), with the same parameter ranges as the Python version.
const EFFECT_NAMES = [
  'gamma', 'brightness', 'contrast', 'black_and_white', 'invert',
  'mirror_x', 'mirror_y', 'color_tint', 'painting', 'blur', 'zoom_in',
];

function pickEffectForClip(rng) {
  const name = EFFECT_NAMES[Math.floor(rng() * EFFECT_NAMES.length)];
  switch (name) {
    case 'gamma':
      return { name, p0: 0.5 + rng() * 1.0 };
    case 'brightness':
      return { name, p0: 0.7 + rng() * 0.7 };
    case 'contrast':
      return { name, p0: -20 + rng() * 40, p1: -50 + rng() * 100 };
    case 'color_tint':
      return { name, p0: 0.7 + rng() * 0.6, p1: 0.7 + rng() * 0.6, p2: 0.7 + rng() * 0.6 };
    case 'painting':
      return { name, p0: 1.0 + rng() * 1.0, p1: 0.003 + rng() * 0.007 };
    case 'blur':
      return { name, p0: 1.0 + rng() * 2.0 };
    case 'zoom_in':
      return { name, endZoom: 1.1 + rng() * 0.2 }; // progress is computed per-frame
    default:
      return { name }; // black_and_white, invert, mirror_x, mirror_y take no params
  }
}

/** Apply `effect` to the current contents of `ctx` (mutates it in place). */
function applyEffectToCanvas(ctx, width, height, effect, progress) {
  const imageData = ctx.getImageData(0, 0, width, height);
  const view = new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.length);
  let p0 = effect.p0 ?? 0;
  const p1 = effect.p1 ?? 0;
  const p2 = effect.p2 ?? 0;
  if (effect.name === 'zoom_in') {
    p0 = progress;
  }
  apply_effect(effect.name, view, width, height, p0, effect.name === 'zoom_in' ? effect.endZoom : p1, p2);
  ctx.putImageData(imageData, 0, 0);
}

let vhsOverlayCache = null;

/** A scanlines + vignette overlay, rendered once per resolution and reused every frame. */
function getVhsOverlay(width, height) {
  if (vhsOverlayCache && vhsOverlayCache.width === width && vhsOverlayCache.height === height) {
    return vhsOverlayCache;
  }
  const overlay = document.createElement('canvas');
  overlay.width = width;
  overlay.height = height;
  const octx = overlay.getContext('2d');

  octx.fillStyle = 'rgba(0,0,0,0.18)';
  for (let y = 0; y < height; y += 3) {
    octx.fillRect(0, y, width, 1);
  }

  const grad = octx.createRadialGradient(
    width / 2, height / 2, height * 0.35,
    width / 2, height / 2, height * 0.75
  );
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.45)');
  octx.fillStyle = grad;
  octx.fillRect(0, 0, width, height);

  vhsOverlayCache = overlay;
  return overlay;
}

/**
 * Draw `srcCanvas` onto `ctx` with a VHS tape look baked into the pixels:
 * desaturated/warm color grade + slight softness (native canvas filters,
 * GPU-accelerated), a cheap red/cyan fringing pass to fake chromatic
 * aberration, and a scanline+vignette overlay.
 */
function drawVhsFrame(ctx, srcCanvas, width, height) {
  ctx.filter = 'saturate(0.8) contrast(1.08) sepia(0.12) blur(0.4px)';
  ctx.drawImage(srcCanvas, 0, 0, width, height);
  ctx.filter = 'none';

  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = 0.22;
  ctx.filter = 'brightness(0.6) sepia(1) hue-rotate(-50deg) saturate(6)';
  ctx.drawImage(srcCanvas, -1.5, 0, width, height);
  ctx.filter = 'brightness(0.6) sepia(1) hue-rotate(150deg) saturate(6)';
  ctx.drawImage(srcCanvas, 1.5, 0, width, height);
  ctx.filter = 'none';
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  ctx.drawImage(getVhsOverlay(width, height), 0, 0);
}

/**
 * Re-render a finished video-only MP4 with the VHS look baked into every
 * frame, then mux in the given audio. Reuses the already-built video
 * (no re-decoding of source clips), so this is fast relative to the
 * original build.
 */
export async function applyVhsLook(videoOnlyBuffer, audioBuffer, resolution = [1920, 1080], fps = 30, onProgress = () => {}) {
  const [width, height] = resolution;
  const input = new Input({
    source: new BlobSource(new Blob([videoOnlyBuffer], { type: 'video/mp4' })),
    formats: ALL_FORMATS,
  });

  try {
    const videoTrack = await input.getPrimaryVideoTrack();
    const sink = new CanvasSink(videoTrack, { width, height, fit: 'cover' });

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');

    const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
    const videoSource = new CanvasSource(canvas, { codec: 'avc', bitrate: QUALITY_HIGH });
    output.addVideoTrack(videoSource, { frameRate: fps });
    await output.start();

    let globalTime = 0;
    const frameDuration = 1 / fps;
    onProgress('Applying VHS look...');
    for await (const { canvas: frameCanvas } of sink.canvases()) {
      drawVhsFrame(ctx, frameCanvas, width, height);
      await videoSource.add(globalTime, frameDuration);
      globalTime += frameDuration;
    }

    onProgress('Finalizing VHS video...');
    await output.finalize();
    const vhsVideoOnly = output.target.buffer;

    return await muxAudio(vhsVideoOnly, audioBuffer, onProgress);
  } finally {
    input.dispose();
  }
}

/** Partition beat timestamps into groups of 4 (port of radiostar-killer's group_beats). */
export function groupBeats(beatTimes, duration, minBeats = 2) {
  const n = beatTimes.length;
  if (n === 0) return [[0, duration]];

  const groupSize = 4;
  const groups = [];
  let i = 0;

  while (i < n) {
    const remaining = n - i;
    if (remaining < groupSize) {
      if (remaining < minBeats && groups.length > 0) {
        const [prevStart] = groups.pop();
        groups.push([prevStart, duration]);
      } else {
        groups.push([beatTimes[i], duration]);
      }
      break;
    }
    const start = beatTimes[i];
    const end = i + groupSize < n ? beatTimes[i + groupSize] : duration;
    groups.push([start, end]);
    i += groupSize;
  }

  if (groups.length > 0 && groups[0][0] > 0) groups[0][0] = 0;
  return groups;
}

/** Decode an audio File to a mono Float32Array + sample rate, for beat analysis. */
async function decodeAudioForAnalysis(file) {
  const arrayBuffer = await file.arrayBuffer();
  const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);

  const channels = audioBuffer.numberOfChannels;
  const mono = new Float32Array(audioBuffer.length);
  for (let c = 0; c < channels; c++) {
    const data = audioBuffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) mono[i] += data[i] / channels;
  }

  return { mono, sampleRate: audioBuffer.sampleRate, audioBuffer, audioCtx };
}

function shuffle(arr, rng) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Run the full pipeline client-side: analyze beats, assign clips to beat
 * groups, build a composed video, and mux the original audio. Returns an
 * MP4 ArrayBuffer.
 */
export async function runPipeline({
  clipFiles,
  audioFile,
  seed = 1,
  resolution = [1920, 1080],
  fps = 30,
  effects = false,
  effectRate = 0.75,
  onProgress = () => {},
}) {
  await ensureWasm();

  onProgress('Decoding audio for beat analysis...');
  const { mono, sampleRate, audioBuffer } = await decodeAudioForAnalysis(audioFile);

  onProgress('Analyzing beats...');
  const beatResult = analyze_beats(mono, sampleRate);
  const tempo = beatResult.tempo_bpm;
  const beatTimes = Array.from(beatResult.beat_times);
  const duration = audioBuffer.duration;
  onProgress(`Tempo: ${tempo.toFixed(1)} BPM, ${beatTimes.length} beats, duration ${duration.toFixed(1)}s`);

  const beatGroups = groupBeats(beatTimes, duration, 2);
  onProgress(`${beatGroups.length} beat groups`);

  // Probe each unique clip's duration.
  const rng = mulberry32(seed);
  const durations = new Map();
  for (const file of clipFiles) {
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    durations.set(file, await input.computeDuration());
    input.dispose();
  }

  const shuffled = shuffle(clipFiles, rng);
  const assignments = beatGroups.map(([start, end], i) => ({
    file: shuffled[i % shuffled.length],
    targetDuration: end - start,
    originalDuration: durations.get(shuffled[i % shuffled.length]),
  }));

  const [width, height] = resolution;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  // willReadFrequently: effects call getImageData every frame; without
  // this hint the browser optimizes for write-only canvases and readback
  // becomes much slower.
  const ctx = canvas.getContext('2d', { willReadFrequently: effects });

  // Video-only output first: this is the expensive part (one decode per
  // clip). Finalizing it as its own checkpoint means a later failure while
  // muxing audio (a fast, separate step) doesn't throw away this work.
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  const videoSource = new CanvasSource(canvas, { codec: 'avc', bitrate: QUALITY_HIGH });
  output.addVideoTrack(videoSource, { frameRate: fps });

  await output.start();

  let globalTime = 0;
  const frameDuration = 1 / fps;

  for (let idx = 0; idx < assignments.length; idx++) {
    const a = assignments[idx];
    // One roll per clip (not per frame), matching the Python pipeline.
    const activeEffect = effects && rng() < effectRate ? pickEffectForClip(rng) : null;
    onProgress(
      `Clip ${idx + 1}/${assignments.length}: ${a.file.name} (${a.targetDuration.toFixed(2)}s)` +
        (activeEffect ? ` [effect: ${activeEffect.name}]` : '')
    );

    const input = new Input({ source: new BlobSource(a.file), formats: ALL_FORMATS });
    const videoTrack = await input.getPrimaryVideoTrack();
    const sink = new CanvasSink(videoTrack, { width, height, fit: 'cover' });

    let start;
    if (a.originalDuration > a.targetDuration) {
      const maxStart = a.originalDuration - a.targetDuration;
      start = rng() * maxStart;
    } else {
      start = 0;
    }

    let elapsed = 0;
    while (elapsed < a.targetDuration) {
      const segStart = start + (elapsed % Math.max(a.originalDuration, frameDuration));
      const segEnd = Math.min(segStart + (a.targetDuration - elapsed), a.originalDuration);
      for await (const { canvas: frameCanvas } of sink.canvases(segStart, segEnd)) {
        ctx.drawImage(frameCanvas, 0, 0, width, height);
        if (activeEffect) {
          applyEffectToCanvas(ctx, width, height, activeEffect, elapsed / a.targetDuration);
        }
        await videoSource.add(globalTime, frameDuration);
        globalTime += frameDuration;
        elapsed += frameDuration;
        if (elapsed >= a.targetDuration) break;
      }
      if (segEnd - segStart < frameDuration) break; // avoid infinite loop on tiny/failed reads
    }

    // Free this clip's decoder resources before moving to the next one.
    // Without this, long pipelines (dozens of clips) can exhaust the
    // browser's concurrent decoder/encoder budget by the time the final
    // audio encoder needs to spin up.
    input.dispose();
  }

  onProgress('Finalizing video...');
  await output.finalize();
  const videoOnlyBuffer = output.target.buffer;

  onProgress('Video built. Muxing audio...');
  let buffer;
  try {
    buffer = await muxAudio(videoOnlyBuffer, audioBuffer, onProgress);
  } catch (cause) {
    throw new AudioMuxError(cause, videoOnlyBuffer, audioBuffer);
  }

  // videoOnlyBuffer + audioBuffer (+ the resolution/fps used) are returned
  // alongside the finished video so a VHS-look pass can be requested later
  // without redoing the (slow) per-clip build; see applyVhsLook().
  return { buffer, videoOnlyBuffer, audioBuffer, resolution, fps };
}

/**
 * Mux an AudioBuffer into a video-only MP4 (given as an ArrayBuffer), by
 * remuxing the existing encoded video packets as-is (no re-decode/re-encode)
 * and freshly encoding the audio. This is fast, since it does no video
 * codec work, so it's safe to retry on its own if it fails.
 */
export async function muxAudio(videoOnlyBuffer, audioBuffer, onProgress = () => {}) {
  const videoOnlyInput = new Input({
    source: new BlobSource(new Blob([videoOnlyBuffer], { type: 'video/mp4' })),
    formats: ALL_FORMATS,
  });

  try {
    const videoTrack = await videoOnlyInput.getPrimaryVideoTrack();
    const decoderConfig = await videoTrack.getDecoderConfig();
    const packetSink = new EncodedPacketSink(videoTrack);

    const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
    const videoPacketSource = new EncodedVideoPacketSource(videoTrack.codec);
    output.addVideoTrack(videoPacketSource, { frameRate: videoTrack.frameRate ?? undefined });

    const audioConfig = await pickAudioConfig(audioBuffer.numberOfChannels, audioBuffer.sampleRate);
    onProgress(`Audio codec: ${audioConfig.codec}${audioConfig.quality ? '' : ' (uncompressed fallback)'}`);
    const audioSource = new AudioBufferSource(
      audioConfig.quality ? { codec: audioConfig.codec, quality: audioConfig.quality } : { codec: audioConfig.codec }
    );
    output.addAudioTrack(audioSource);

    await output.start();

    let first = true;
    let packet = await packetSink.getFirstPacket();
    while (packet) {
      await videoPacketSource.add(packet, first ? { decoderConfig } : undefined);
      first = false;
      packet = await packetSink.getNextPacket(packet);
    }

    onProgress('Encoding audio...');
    await audioSource.add(audioBuffer);

    onProgress('Finalizing...');
    await output.finalize();

    onProgress('Done!');
    return output.target.buffer;
  } finally {
    videoOnlyInput.dispose();
  }
}
