import { runPipeline, muxAudio, AudioMuxError } from './pipeline.js';
import { pickFiles } from './filepicker.js';

const log = document.getElementById('log');
const resultVideo = document.getElementById('result');
const screenFrame = document.getElementById('screen-frame');
const downloadLink = document.getElementById('download');
const buildBtn = document.getElementById('build');
const retryBtn = document.getElementById('retry-audio');
const effectsEnabled = document.getElementById('effects-enabled');
const effectRate = document.getElementById('effect-rate');
const effectRateValue = document.getElementById('effect-rate-value');

effectRate.addEventListener('input', () => {
  effectRateValue.textContent = effectRate.value;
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

function showResult(buffer) {
  const blob = new Blob([buffer], { type: 'video/mp4' });
  const url = URL.createObjectURL(blob);
  resultVideo.src = url;
  screenFrame.hidden = false;
  downloadLink.href = url;
  downloadLink.hidden = false;
  window.__lastOutput = buffer;
  append(`Output ready (${(buffer.byteLength / 1024 / 1024).toFixed(2)}MB).`);
}

let pendingRetry = null; // { videoOnlyBuffer, audioBuffer }

async function runAudioMuxRetry() {
  if (!pendingRetry) return;
  retryBtn.disabled = true;
  retryBtn.hidden = true;
  try {
    const buffer = await muxAudio(pendingRetry.videoOnlyBuffer, pendingRetry.audioBuffer, append);
    showResult(buffer);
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

  buildBtn.disabled = true;
  retryBtn.hidden = true;
  downloadLink.hidden = true;
  pendingRetry = null;
  log.textContent = '';
  screenFrame.hidden = true;

  try {
    const t0 = performance.now();
    const buffer = await runPipeline({
      clipFiles,
      audioFile,
      seed: 1,
      effects: effectsEnabled.checked,
      effectRate: Number(effectRate.value),
      onProgress: append,
    });
    const elapsed = ((performance.now() - t0) / 1000).toFixed(1);
    append(`Total wall time: ${elapsed}s`);
    showResult(buffer);
  } catch (e) {
    if (e instanceof AudioMuxError) {
      append(`ERROR: ${e.message}`);
      append('The video itself was already built successfully. Click "Retry audio mux" to finish without rebuilding it.');
      pendingRetry = { videoOnlyBuffer: e.videoOnlyBuffer, audioBuffer: e.audioBuffer };
      retryBtn.hidden = false;
    } else {
      append(`ERROR: ${e && e.stack ? e.stack : e}`);
    }
  } finally {
    buildBtn.disabled = false;
  }
});
