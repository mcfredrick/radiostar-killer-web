import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';

const PORT = 5173;
const timeoutMs = Number(process.env.TIMEOUT_MS || 180000);

// --clips-file <path> lists one clip path per line, avoiding shell
// quoting headaches with spaces in directory names. Last CLI arg is
// still the audio path either way.
let clipPaths, audioPath;
const clipsFileIdx = process.argv.indexOf('--clips-file');
if (clipsFileIdx !== -1) {
  const clipsFile = process.argv[clipsFileIdx + 1];
  clipPaths = readFileSync(clipsFile, 'utf-8').split('\n').map((l) => l.trim()).filter(Boolean);
  audioPath = process.argv[process.argv.length - 1];
} else {
  clipPaths = process.argv.slice(2, -1);
  audioPath = process.argv[process.argv.length - 1];
}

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

async function main() {
  const server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], {
    cwd: import.meta.dirname,
  });
  try {
    await waitForServer(server);
    const browser = await chromium.launch({ headless: false });
    try {
      const page = await browser.newPage();
      page.on('console', (msg) => console.log('[page]', msg.text()));
      page.on('pageerror', (err) => console.log('[pageerror]', err));

      await page.goto(`http://localhost:${PORT}/`);
      await page.setInputFiles('#clips-test-hook', clipPaths);
      await page.setInputFiles('#audio-test-hook', audioPath);
      if (process.env.EFFECTS) await page.check('#effects-enabled');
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
        console.log('\n=== TIMED OUT ===');
      }

      console.log('\n=== LOG ===\n' + (await page.textContent('#log')));

      const saveBuffer = async (windowVar, path) => {
        const b64 = await page.evaluate((v) => {
          const buf = window[v];
          if (!buf) return null;
          let binary = '';
          const bytes = new Uint8Array(buf);
          for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
          return btoa(binary);
        }, windowVar);
        if (b64) {
          writeFileSync(path, Buffer.from(b64, 'base64'));
          console.log(`saved output to ${path}`);
        }
      };

      await saveBuffer('__lastOutput', '/tmp/browser_pipeline_output.mp4');

      if (process.env.VHS) {
        await page.click('#generate-vhs');
        await page.waitForFunction(
          () => document.getElementById('log').textContent.includes('VHS version ready') ||
                document.getElementById('log').textContent.includes('VHS pass failed'),
          undefined,
          { timeout: timeoutMs }
        );
        console.log('\n=== LOG (after VHS) ===\n' + (await page.textContent('#log')));
        await saveBuffer('__lastVhsOutput', '/tmp/browser_pipeline_output_vhs.mp4');
      }
    } finally {
      await browser.close();
    }
  } finally {
    server.kill();
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
