import { chromium } from 'playwright';
import { spawn } from 'node:child_process';

const PORT = 5173;
const url = process.argv[2];
const timeoutMs = Number(process.argv[3] || 60000);
const headed = process.argv.includes('--headed');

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
    const browser = await chromium.launch({ headless: !headed });
    try {
      const page = await browser.newPage();
      page.on('console', (msg) => console.log('[page]', msg.text()));
      page.on('pageerror', (err) => console.log('[pageerror]', err));

      await page.goto(`http://localhost:${PORT}${url}`);
      try {
        await page.waitForFunction(
          () =>
            document.getElementById('status').textContent.includes('DONE') ||
            document.getElementById('status').textContent.includes('ERROR'),
          undefined,
          { timeout: timeoutMs }
        );
        console.log('\n=== FINAL STATUS ===\n' + (await page.textContent('#status')));

        if (process.env.SAVE_OUTPUT) {
          const b64 = await page.evaluate(() => {
            const buf = window.__outputBuffer;
            if (!buf) return null;
            let binary = '';
            const bytes = new Uint8Array(buf);
            for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
            return btoa(binary);
          });
          if (b64) {
            const { writeFileSync } = await import('node:fs');
            writeFileSync(process.env.SAVE_OUTPUT, Buffer.from(b64, 'base64'));
            console.log(`saved output to ${process.env.SAVE_OUTPUT}`);
          }
        }
      } catch (e) {
        console.log('\n=== TIMED OUT, STATUS SO FAR ===\n' + (await page.textContent('#status')));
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
