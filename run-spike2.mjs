import { chromium } from 'playwright';
import { spawn } from 'node:child_process';

const PORT = 8788;
const url = process.argv[2] || '/spike2.html?core=core-mt&clip=tiny-clip.mp4';
const timeoutMs = Number(process.argv[3] || 30000);

function waitForServer(proc) {
  return new Promise((resolve, reject) => {
    let buf = '';
    const onData = (d) => {
      buf += d.toString();
      process.stdout.write(d);
      if (buf.includes('Ready on')) resolve();
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    setTimeout(() => resolve(), 8000);
    proc.on('exit', (code) => reject(new Error(`wrangler exited early (${code})`)));
  });
}

async function main() {
  const server = spawn(
    'npx',
    ['wrangler', 'pages', 'dev', 'public', '--port', String(PORT), '--compatibility-date', '2026-05-07'],
    { cwd: import.meta.dirname }
  );
  try {
    await waitForServer(server);
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      page.on('console', (msg) => console.log('[page]', msg.text()));
      page.on('pageerror', (err) => console.log('[pageerror]', err));

      await page.goto(`http://localhost:${PORT}${url}`);

      await page.waitForFunction(
        () => document.getElementById('status').textContent.includes('DONE') ||
              document.getElementById('status').textContent.includes('ERROR'),
        undefined,
        { timeout: timeoutMs }
      );
      console.log('\n=== FINAL STATUS ===\n' + (await page.textContent('#status')));
    } catch (e) {
      console.log('\n=== TIMED OUT, STATUS SO FAR ===\n' + (await page.textContent('#status')));
      throw e;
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
    console.error(e.message);
    process.exit(1);
  });
