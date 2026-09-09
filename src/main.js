import { runPipeline, muxAudio, AudioMuxError } from './pipeline.js';

const log = document.getElementById('log');
const resultVideo = document.getElementById('result');
const buildBtn = document.getElementById('build');
const retryBtn = document.getElementById('retry-audio');

function append(msg) {
  console.log(msg);
  log.textContent += msg + '\n';
  log.scrollTop = log.scrollHeight;
}

function showResult(buffer) {
  const blob = new Blob([buffer], { type: 'video/mp4' });
  resultVideo.src = URL.createObjectURL(blob);
  resultVideo.hidden = false;
  window.__lastOutput = buffer;
  append(`Output ready (${(buffer.byteLength / 1024 / 1024).toFixed(2)}MB). Available as window.__lastOutput.`);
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
  const clipFiles = Array.from(document.getElementById('clips').files);
  const audioFile = document.getElementById('audio').files[0];

  if (clipFiles.length === 0 || !audioFile) {
    append('ERROR: select at least one clip and an audio file');
    return;
  }

  buildBtn.disabled = true;
  retryBtn.hidden = true;
  pendingRetry = null;
  log.textContent = '';
  resultVideo.hidden = true;

  try {
    const t0 = performance.now();
    const buffer = await runPipeline({ clipFiles, audioFile, seed: 1, onProgress: append });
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
