import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const PORT = 5173;

function waitForServer(proc) {
  return new Promise((resolve, reject) => {
    let buf = '';
    proc.stdout.on('data', (d) => {
      buf += d.toString();
      process.stdout.write(d);
      if (buf.includes('Local:')) resolve();
    });
    proc.stderr.on('data', (d) => process.stdout.write(d));
    setTimeout(() => resolve(), 8000);
    proc.on('exit', (code) => reject(new Error(`vite exited early (${code})`)));
  });
}

async function runBuild(page, clipPaths, audioPath, timeoutMs) {
  await page.setInputFiles('#clips-test-hook', clipPaths);
  await page.setInputFiles('#audio-test-hook', audioPath);
  await page.click('#build');
  try {
    await page.waitForFunction(
      () => {
        const t = document.getElementById('log').textContent;
        return t.includes('Total wall time') || t.includes('ERROR');
      },
      undefined,
      { timeout: timeoutMs }
    );
  } catch (e) {
    console.log('=== TIMED OUT ===');
  }
  return page.textContent('#log');
}

async function main() {
  const smallClips = [
    '/Users/matt/Code/radiostar-killer/.videos/vitamin d/10329065-uhd_2160_3840_25fps.mp4',
    '/Users/matt/Code/radiostar-killer/.videos/vitamin d/11903624_1920_1080_24fps.mp4',
    '/Users/matt/Code/radiostar-killer/.videos/vitamin d/11928167-hd_1080_1920_25fps.mp4',
  ];
  const bigClips = readFileSync('/tmp/vitamin_d_clips.txt', 'utf-8').split('\n').map((l) => l.trim()).filter(Boolean);
  const song = '/Volumes/home/Music_and_Songwriting/SongAWeek/41 vitamin d.wav';
  const shortSong = '/tmp/short_song.wav';

  const server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: import.meta.dirname });
  try {
    await waitForServer(server);
    const browser = await chromium.launch({ headless: false });
    try {
      const page = await browser.newPage();
      page.on('console', (msg) => console.log('[page]', msg.text()));
      page.on('pageerror', (err) => console.log('[pageerror]', err));

      await page.goto(`http://localhost:${PORT}/`);

      console.log('\n--- RUN 1: small test (3 clips, short song) ---');
      const log1 = await runBuild(page, smallClips, shortSong, 60000);
      console.log(log1.includes('Total wall time') ? 'RUN 1: OK' : 'RUN 1: FAILED\n' + log1);

      console.log('\n--- RUN 2: full test, SAME PAGE, no reload (36 clips, full song) ---');
      const log2 = await runBuild(page, bigClips, song, 240000);
      console.log(log2.includes('Total wall time') ? 'RUN 2: OK\n' + log2.slice(-500) : 'RUN 2: FAILED\n' + log2);
    } finally {
      await browser.close();
    }
  } finally {
    server.kill();
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
