import { chromium } from 'playwright';
import { spawn } from 'node:child_process';

const PORT = 8788;

function waitForServer(proc) {
  return new Promise((resolve, reject) => {
    let buf = '';
    const onData = (d) => {
      buf += d.toString();
      process.stdout.write(d);
      if (buf.includes('Ready on') || buf.includes(`:${PORT}`)) {
        resolve();
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    setTimeout(() => resolve(), 8000); // fallback if the ready string differs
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

      await page.goto(`http://localhost:${PORT}/`);

      await page.waitForFunction(
        () => document.getElementById('status').textContent.includes('DONE') ||
              document.getElementById('status').textContent.includes('ERROR'),
        undefined,
        { timeout: 180000 }
      );

      const finalText = await page.textContent('#status');
      console.log('\n=== FINAL STATUS ===\n' + finalText);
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
