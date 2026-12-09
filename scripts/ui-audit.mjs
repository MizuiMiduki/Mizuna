#!/usr/bin/env node
/**
 * Mobile Viewport UI Audit Script (360x800)
 *
 * Serves the built `dist/` bundle locally and drives headless Chrome over CDP
 * (zero external npm dependencies) to verify real CSS layout invariants:
 *   1. No horizontal overflow on the main app shell at 360px width
 *   2. Drive file detail modal actions keep キャンセル & 保存 side-by-side
 *   3. Inline folder creator row fits inside the modal without overflowing
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const SAVE_SCREENSHOT = process.argv.includes('--screenshot');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  return null;
}

function collectDistFiles(dir, prefix = '', map = new Map()) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    const urlPath = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      collectDistFiles(fullPath, urlPath, map);
    } else if (entry.isFile()) {
      map.set(urlPath, fullPath);
    }
  }
  return map;
}

function startStaticServer() {
  const indexHtmlPath = path.join(DIST_DIR, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) {
    throw new Error('dist/index.html not found. Run `vite build` before running ui-audit.');
  }
  const distFiles = collectDistFiles(DIST_DIR);
  const server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    const lookupPath = reqPath === '/' ? '/index.html' : reqPath;
    const filePath = distFiles.get(lookupPath) ?? indexHtmlPath;
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

function launchChrome(chromePath, userDataDir) {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      chromePath,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--remote-debugging-port=0',
        `--user-data-dir=${userDataDir}`,
        'about:blank',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );

    let stderrBuf = '';
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error(`Timed out waiting for Chrome DevTools.\n${stderrBuf}`));
    }, 15000);

    proc.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString();
      const match = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve({ proc, browserWsUrl: match[1] });
      }
    });

    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early with code ${code}.\n${stderrBuf}`));
    });
  });
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }

  async open() {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.ws.close();
  }
}

async function runAudit() {
  const chromePath = findChromeBinary();
  if (!chromePath) {
    throw new Error('Google Chrome / Chromium binary not found. Set CHROME_PATH to run ui-audit.');
  }

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mizuna-ui-audit-'));
  const { server, port } = await startStaticServer();
  let proc;
  let client;

  try {
    const launched = await launchChrome(chromePath, userDataDir);
    proc = launched.proc;

    const httpBase = launched.browserWsUrl
      .replace(/^ws:/, 'http:')
      .replace(/\/devtools\/browser\/.*$/, '');
    const targetsRes = await fetch(`${httpBase}/json/list`);
    const targets = await targetsRes.json();
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error('No page target found in Chrome DevTools.');
    }

    client = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await client.open();

    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 360,
      height: 800,
      deviceScaleFactor: 2,
      mobile: true,
    });

    await client.send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
    await new Promise((r) => setTimeout(r, 1200));

    const evalRes = await client.send('Runtime.evaluate', {
      returnByValue: true,
      expression: `(() => {
        const failures = [];
        const docOverflow = document.documentElement.scrollWidth - window.innerWidth;
        if (docOverflow > 1) {
          failures.push('Horizontal overflow on app shell: scrollWidth=' + document.documentElement.scrollWidth + ', innerWidth=' + window.innerWidth);
        }

        // Probe real compiled CSS layout for Drive modal actions & inline folder row at 360px
        const backdrop = document.createElement('div');
        backdrop.className = 'mizuna-drive-modal-backdrop';
        backdrop.innerHTML = \`
          <form class="mizuna-drive-modal">
            <h3>ファイルの詳細</h3>
            <div class="mizuna-drive-field">
              <span>移動先フォルダ</span>
              <select><option>マイドライブ（最上位）</option></select>
              <div class="mizuna-drive-inline-folder-row">
                <input type="text" value="新しいフォルダ" />
                <button type="button" class="mizuna-btn mizuna-btn-primary">作成</button>
                <button type="button" class="mizuna-btn mizuna-btn-outline">取消</button>
              </div>
            </div>
            <div class="mizuna-drive-modal-actions mizuna-drive-modal-actions-split">
              <div class="mizuna-drive-modal-actions-group">
                <button type="button" class="mizuna-btn mizuna-btn-danger-outline mizuna-btn-sm">削除</button>
                <button type="button" class="mizuna-btn mizuna-btn-outline mizuna-btn-sm"><span>加工して保存</span></button>
              </div>
              <div class="mizuna-drive-modal-actions-group is-primary">
                <button type="button" class="mizuna-btn mizuna-btn-outline">キャンセル</button>
                <button type="submit" class="mizuna-btn mizuna-btn-primary">保存</button>
              </div>
            </div>
          </form>
        \`;
        document.body.appendChild(backdrop);

        const modal = backdrop.querySelector('.mizuna-drive-modal');
        const inlineRow = backdrop.querySelector('.mizuna-drive-inline-folder-row');
        const primaryBtns = backdrop.querySelectorAll('.mizuna-drive-modal-actions-group.is-primary button');
        const cancelBtn = primaryBtns[0];
        const saveBtn = primaryBtns[1];

        const modalRect = modal.getBoundingClientRect();
        const inlineRect = inlineRow.getBoundingClientRect();
        const cancelRect = cancelBtn.getBoundingClientRect();
        const saveRect = saveBtn.getBoundingClientRect();

        if (modalRect.right > 360.5) {
          failures.push('Modal overflows 360px viewport: right=' + modalRect.right);
        }
        if (inlineRect.right > modalRect.right + 1) {
          failures.push('Inline folder row overflows modal: row.right=' + inlineRect.right + ', modal.right=' + modalRect.right);
        }
        if (Math.abs(cancelRect.top - saveRect.top) > 2) {
          failures.push('Cancel and Save buttons stacked vertically: cancel.top=' + cancelRect.top + ', save.top=' + saveRect.top);
        }
        if (cancelRect.right > saveRect.left + 1) {
          failures.push('Cancel and Save buttons overlap or reversed horizontally');
        }

        const report = {
          docOverflow,
          modalWidth: Math.round(modalRect.width),
          cancelTop: Math.round(cancelRect.top),
          saveTop: Math.round(saveRect.top),
          failures,
        };
        if (!${JSON.stringify(SAVE_SCREENSHOT)}) {
          backdrop.remove();
        }
        return report;
      })()`,
    });

    const result = evalRes.result.value;
    if (SAVE_SCREENSHOT) {
      const shot = await client.send('Page.captureScreenshot', { format: 'png' });
      const outDir = path.join(ROOT_DIR, 'tmp');
      fs.mkdirSync(outDir, { recursive: true });
      const outFile = path.join(outDir, 'ui-audit-mobile.png');
      fs.writeFileSync(outFile, Buffer.from(shot.data, 'base64'));
      console.log(`Saved mobile UI audit screenshot to ${outFile}`);
    }

    if (result.failures.length > 0) {
      console.error('UI Audit FAILED at 360x800:');
      for (const f of result.failures) console.error(' -', f);
      process.exitCode = 1;
    } else {
      console.log(
        `UI Audit PASSED (360x800): docOverflow=${result.docOverflow}px, modalWidth=${result.modalWidth}px, cancelTop=${result.cancelTop}px, saveTop=${result.saveTop}px`
      );
    }
  } finally {
    client?.close();
    proc?.kill('SIGKILL');
    server.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // Chrome may still be releasing lock files on exit
    }
  }
}

runAudit().catch((err) => {
  console.error(err);
  process.exit(1);
});
