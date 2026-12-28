import { runPipeline, muxAudio, applyVhsLook, AudioMuxError } from './pipeline.js';
import { pickFiles } from './filepicker.js';
import { FORMATS, PRO_PRICE, isPro, savedKey, activate, recheck, claimFromUrl, openCheckout, proConfigured, track } from './pro.js';

const log = document.getElementById('log');
const screenFrame = document.getElementById('screen-frame');
const demoVideo = document.getElementById('demo-video');
const demoBadge = document.querySelector('.demo-badge');
const resultVideo = document.getElementById('result');
const downloadLink = document.getElementById('download');
const generateVhsBtn = document.getElementById('generate-vhs');
const downloadVhsLink = document.getElementById('download-vhs');
const buildBtn = document.getElementById('build');
const retryBtn = document.getElementById('retry-audio');
const effectsEnabled = document.getElementById('effects-enabled');
const effectRate = document.getElementById('effect-rate');
const effectRateValue = document.getElementById('effect-rate-value');
const crtPreview = document.getElementById('crt-preview');

effectRate.addEventListener('input', () => {
  effectRateValue.textContent = effectRate.value;
});

// The CRT/scanline look on the preview is just a CSS overlay over the
// .screen element; it never touches the actual video pixels (that's what
// applyVhsLook / "Download (VHS look)" is for). This only affects viewing.
crtPreview.addEventListener('change', () => {
  screenFrame.classList.toggle('crt-off', !crtPreview.checked);
});

// --- Pro ---
const proStatus = document.getElementById('pro-status');
const proBuyRow = document.getElementById('pro-buy-row');
const proKeyRow = document.getElementById('pro-key-row');
const proKey = document.getElementById('pro-key');

function renderPro() {
  if (isPro()) {
    proStatus.textContent = `Pro is on. Thanks for supporting Radiostar Killer. Your Pro key, to use Pro on another computer: ${savedKey()}`;
    proBuyRow.hidden = true;
    proKeyRow.hidden = true;
  } else if (!proConfigured()) {
    proStatus.innerHTML = 'Pro (vertical, square and 4K videos) is coming soon. <a href="/pro/" id="pro-more">See what Pro adds</a>';
    proBuyRow.hidden = true;
    proKeyRow.hidden = true;
  } else {
    document.getElementById('pro-price').textContent = PRO_PRICE + '.';
  }
}
renderPro();
claimFromUrl()
  .then((key) => { if (key) renderPro(); })
  .catch(() => { proStatus.textContent = "Your payment went through, but the Pro key didn't load. Reload this page to try again."; })
  .then(recheck)
  .then(renderPro);

document.getElementById('pro-buy').addEventListener('click', () => openCheckout('pro_panel'));
document.getElementById('pro-activate').addEventListener('click', async () => {
  if (!proKey.value.trim()) return;
  try {
    const ok = await activate(proKey.value);
    if (ok) renderPro();
    else proStatus.textContent = "That key wasn't accepted. Check it and try again.";
  } catch (e) {
    proStatus.textContent = `Couldn't check the key: ${e.message}`;
  }
});

function selectedFormat() {
  const v = document.querySelector('input[name="format"]:checked')?.value || 'wide';
  return { id: v, ...FORMATS[v] };
}

document.querySelectorAll('input[name="format"]').forEach((el) => {
  el.addEventListener('change', () => {
    const f = selectedFormat();
    if (f.pro && !isPro()) track('pro_clicked', { from: 'format_' + f.id });
  });
});

let clipFiles = [];
let audioFile = null;

document.getElementById('pick-clips').addEventListener('click', async () => {
  const files = await pickFiles({
    id: 'radiostar-killer-clips',
    multiple: true,
    description: 'Video clips',
    accept: { 'video/*': ['.mp4', '.mov', '.avi', '.webm', '.mkv'] },
  });
  if (files) {
    clipFiles = files;
    document.getElementById('clips-summary').textContent = `${files.length} clip${files.length === 1 ? '' : 's'} selected`;
  }
});

document.getElementById('pick-audio').addEventListener('click', async () => {
  const files = await pickFiles({
    id: 'radiostar-killer-audio',
    multiple: false,
    description: 'Audio track',
    accept: { 'audio/*': ['.mp3', '.wav', '.m4a', '.flac', '.ogg'] },
  });
  if (files && files.length > 0) {
    audioFile = files[0];
    document.getElementById('audio-summary').textContent = audioFile.name;
  }
});

// Automation-only: let Playwright drive real <input type=file> elements
// directly, since it can't operate the native File System Access dialog.
document.getElementById('clips-test-hook').addEventListener('change', (e) => {
  clipFiles = Array.from(e.target.files);
  document.getElementById('clips-summary').textContent = `${clipFiles.length} clip(s) selected (test hook)`;
});
document.getElementById('audio-test-hook').addEventListener('change', (e) => {
  audioFile = e.target.files[0] ?? null;
  document.getElementById('audio-summary').textContent = audioFile ? `${audioFile.name} (test hook)` : 'none selected';
});

function append(msg) {
  console.log(msg);
  log.textContent += msg + '\n';
  log.scrollTop = log.scrollHeight;
}

// Kept around so "Generate VHS look" can reprocess the already-built video
// instead of rebuilding every clip from scratch.
let lastBuild = null; // { videoOnlyBuffer, audioBuffer, resolution, fps }

function showResult(result) {
  const blob = new Blob([result.buffer], { type: 'video/mp4' });
  const url = URL.createObjectURL(blob);

  demoVideo.hidden = true;
  demoBadge.hidden = true;
  resultVideo.src = url;
  resultVideo.hidden = false;

  downloadLink.href = url;
  downloadLink.hidden = false;
  generateVhsBtn.hidden = false;
  downloadVhsLink.hidden = true;

  lastBuild = {
    videoOnlyBuffer: result.videoOnlyBuffer,
    audioBuffer: result.audioBuffer,
    resolution: result.resolution,
    fps: result.fps,
  };

  window.__lastOutput = result.buffer;
  append(`Output ready (${(result.buffer.byteLength / 1024 / 1024).toFixed(2)}MB).`);
}

generateVhsBtn.addEventListener('click', async () => {
  if (!lastBuild) return;
  generateVhsBtn.disabled = true;
  try {
    const buffer = await applyVhsLook(
      lastBuild.videoOnlyBuffer,
      lastBuild.audioBuffer,
      lastBuild.resolution,
      lastBuild.fps,
      append
    );
    const blob = new Blob([buffer], { type: 'video/mp4' });
    downloadVhsLink.href = URL.createObjectURL(blob);
    downloadVhsLink.hidden = false;
    window.__lastVhsOutput = buffer;
    append(`VHS version ready (${(buffer.byteLength / 1024 / 1024).toFixed(2)}MB).`);
  } catch (e) {
    append(`VHS pass failed: ${e && e.stack ? e.stack : e}`);
  } finally {
    generateVhsBtn.disabled = false;
  }
});

let pendingRetry = null; // { videoOnlyBuffer, audioBuffer }

async function runAudioMuxRetry() {
  if (!pendingRetry) return;
  retryBtn.disabled = true;
  retryBtn.hidden = true;
  try {
    const buffer = await muxAudio(pendingRetry.videoOnlyBuffer, pendingRetry.audioBuffer, append);
    showResult({
      buffer,
      videoOnlyBuffer: pendingRetry.videoOnlyBuffer,
      audioBuffer: pendingRetry.audioBuffer,
      resolution: pendingRetry.resolution,
      fps: pendingRetry.fps,
    });
    pendingRetry = null;
  } catch (e) {
    append(`Retry failed: ${e && e.stack ? e.stack : e}`);
    retryBtn.hidden = false;
  } finally {
    retryBtn.disabled = false;
  }
}

retryBtn.addEventListener('click', runAudioMuxRetry);

buildBtn.addEventListener('click', async () => {
  if (clipFiles.length === 0 || !audioFile) {
    append('ERROR: select at least one clip and an audio file');
    return;
  }

  const format = selectedFormat();
  if (format.pro && !isPro()) {
    append(proConfigured()
      ? `${format.label} is a Pro format. Unlock Pro below, or pick Widescreen 1080p.`
      : `${format.label} is coming soon with Pro. Pick Widescreen 1080p for now.`);
    document.getElementById('pro-panel').scrollIntoView({ behavior: 'smooth' });
    return;
  }

  buildBtn.disabled = true;
  retryBtn.hidden = true;
  downloadLink.hidden = true;
  generateVhsBtn.hidden = true;
  downloadVhsLink.hidden = true;
  pendingRetry = null;
  lastBuild = null;
  log.textContent = '';

  try {
    track('video_started', { format: format.id, effects: effectsEnabled.checked });
    const t0 = performance.now();
    const result = await runPipeline({
      clipFiles,
      audioFile,
      seed: 1,
      resolution: format.resolution,
      effects: effectsEnabled.checked,
      effectRate: Number(effectRate.value),
      onProgress: append,
    });
    const elapsed = ((performance.now() - t0) / 1000).toFixed(1);
    append(`Total wall time: ${elapsed}s`);
    track('video_finished', { format: format.id });
    showResult(result);
  } catch (e) {
    if (e instanceof AudioMuxError) {
      append(`ERROR: ${e.message}`);
      append('The video itself was already built successfully. Click "Retry audio mux" to finish without rebuilding it.');
      pendingRetry = { videoOnlyBuffer: e.videoOnlyBuffer, audioBuffer: e.audioBuffer, resolution: format.resolution, fps: 30 };
      retryBtn.hidden = false;
    } else {
      append(`ERROR: ${e && e.stack ? e.stack : e}`);
    }
  } finally {
    buildBtn.disabled = false;
  }
});
