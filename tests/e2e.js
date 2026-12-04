// End-to-end: load the unpacked extension in Chromium, serve a fake Canvas
// page that embeds a fake Echo360 course in an iframe, click Download in the
// popup and check the ZIP that comes out.
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
const F = require('./fixtures.js');

const MODE = process.argv[2] || 'syllabus'; // 'syllabus' | 'dom' (syllabus returns HTML shell) | 'button' (page button)
const EXT = path.resolve(__dirname, '../extension');
const hits = [];

const server = http.createServer((req, res) => {
  const host = (req.headers.host || '').split(':')[0];
  const url = new URL(req.url, `http://${host}`);
  const p = decodeURI(url.pathname);
  hits.push(`${host}${p}`);
  const send = (code, type, body) => { res.writeHead(code, { 'content-type': type }); res.end(body); };

  if (host === 'canvas.test') {
    return send(200, 'text/html', `<h1>Canvas</h1><iframe id="tool" src="http://echo360.org/section/${F.SECTION}/home" width=800 height=600></iframe>`);
  }
  if (host === 'echo360.org') {
    if (p === `/section/${F.SECTION}/home`) {
      const rows = [F.L1, F.L2, F.L3, F.L4, F.L5].map((id, i) =>
        `<div class="class-row" data-test-lessonid="${id}"><span class="header">Lecture ${i + 1}</span></div>`).join('');
      const nav = `<nav style="display:flex;align-items:center;gap:16px;height:56px;padding:0 16px;border-bottom:1px solid #ddd">
        <a href="#">Library</a><a href="#">Courses</a><span style="flex:1"></span>
        <button id="gear" style="width:52px;height:38px">⚙</button>
        <img id="avatar" alt="" width="36" height="36" style="border-radius:50%;background:#2d5">
      </nav>`;
      return send(200, 'text/html', `<title>Echo360</title><body style="margin:0">${nav}<div class="course-section-header"><h1>BIOL 101 - Fall</h1></div>${rows}</body>`);
    }
    if (p === `/section/${F.SECTION}/syllabus`) {
      if (MODE === 'dom') return send(200, 'text/html', '<div id="app"></div>');
      return send(200, 'application/json', JSON.stringify(F.syllabus));
    }
    const lc = p.match(/^\/lesson\/(.+)\/classroom$/);
    if (lc) {
      const map = { [F.L1]: F.M1, [F.L2]: F.M2, [F.L4]: F.M4, [F.L5]: F.M5 };
      const m = map[lc[1]];
      return send(200, 'text/html', m ? `<script>Echo["classroomApp"]("{\\"mediaId\\":\\"${m}\\"}")</script>` : '<p>none</p>');
    }
    const t = p.match(/^\/api\/ui\/echoplayer\/lessons\/(.+)\/medias\/([^/]+)\/(transcript|transcript-file)$/);
    if (t) {
      const k = `${t[1]}|${t[2]}`;
      if (t[3] === 'transcript' && F.transcripts[k]) return send(200, 'application/json', JSON.stringify(F.transcripts[k]));
      if (t[3] === 'transcript-file' && F.vttOnly[k]) return send(200, 'text/vtt', F.vttOnly[k]);
      return send(404, 'application/json', '{"status":"error"}');
    }
  }
  send(404, 'text/plain', 'nope');
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-'));
  const dlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-'));
  const ctx = await chromium.launchPersistentContext(userDir, {
    headless: true,
    channel: 'chromium',
    args: [
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      `--host-resolver-rules=MAP canvas.test 127.0.0.1:${port}, MAP echo360.org 127.0.0.1:${port}`,
      '--no-proxy-server',
    ],
    acceptDownloads: true,
    colorScheme: process.env.COLOR === 'dark' ? 'dark' : 'light',
    downloadsPath: dlDir,
  });
  try {
    const isOurs = (w) => w.url().endsWith('/background.js');
    let sw = ctx.serviceWorkers().find(isOurs);
    while (!sw) sw = isOurs((sw = await ctx.waitForEvent('serviceworker'))) ? sw : null;
    const extId = new URL(sw.url()).host;

    const page = await ctx.newPage();
    await page.goto('http://canvas.test/courses/1/external_tools/2');
    await page.frameLocator('#tool').locator('h1').waitFor();
    await page.waitForTimeout(500);

    if (MODE === 'button') {
      // Use the button the extension adds to the Echo360 course page (inside the Canvas iframe).
      const btn = page.frameLocator('#tool').locator('#echo-tx-button .main');
      await btn.waitFor({ timeout: 10000 });
      console.log('page button:', (await btn.textContent()).trim());
      const frame = page.frames().find((f) => f.url().includes('echo360.org'));
      await frame.waitForTimeout(1200);
      const overlap = await frame.evaluate(() => {
        const host = document.getElementById('echo-tx-button').getBoundingClientRect();
        return ['gear', 'avatar'].filter((id) => {
          const r = document.getElementById(id).getBoundingClientRect();
          return !(host.right <= r.left || host.left >= r.right || host.bottom <= r.top || host.top >= r.bottom);
        });
      });
      if (overlap.length) throw new Error(`Page button overlaps: ${overlap.join(', ')}`);
      console.log('page button clear of the gear and avatar');
      if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `page-button-${process.env.COLOR || 'light'}.png`), clip: { x: 0, y: 60, width: 820, height: 80 } });
      await btn.click();
      await page.frameLocator('#tool').locator('#echo-tx-button .main.ok').waitFor({ timeout: 30000 });
      console.log('popup says:', (await btn.textContent()).trim());
      if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `page-button-done-${process.env.COLOR || 'light'}.png`), clip: { x: 0, y: 60, width: 820, height: 80 } });
    } else {
      const tabId = await sw.evaluate(async () => Math.max(...(await chrome.tabs.query({})).map((t) => t.id)));
      const popup = await ctx.newPage();
      await popup.goto(`chrome-extension://${extId}/popup.html?tabId=${tabId}`);
      await popup.waitForFunction(() => !document.getElementById('start').disabled, null, { timeout: 10000 });
      console.log('detected course:', await popup.textContent('#course'));
      await popup.check('input[value=vtt]');
      await popup.check('#combined');
      await popup.click('#start');
      await popup.waitForFunction(() => /Saved|error|None|No /.test(document.getElementById('progress-text').textContent) &&
        document.getElementById('progress').className.match(/ok|err/), null, { timeout: 30000 });
      console.log('popup says:', await popup.textContent('#progress-text'));
      console.log('counts:', await popup.textContent('#progress-counts'));
      if (process.env.SHOT_DIR) {
        await popup.setViewportSize({ width: 340, height: await popup.evaluate(() => document.body.scrollHeight) });
        await popup.screenshot({ path: path.join(process.env.SHOT_DIR, `popup-${process.env.COLOR || 'light'}.png`) });
      }
    }

    const items = await sw.evaluate(async () => {
      for (let i = 0; i < 50; i++) {
        const d = await chrome.downloads.search({});
        if (d.length && d[0].state === 'complete') return d;
        await new Promise((r) => setTimeout(r, 200));
      }
      return chrome.downloads.search({});
    });
    const item = items[0];
    // The summary page should open in a new tab after the ZIP is saved.
    const done = ctx.pages().find((p) => p.url().endsWith('/done.html')) || (await ctx.waitForEvent('page', { timeout: 5000 }));
    await done.waitForSelector('#hero:not([hidden])');
    console.log('summary page:', await done.textContent('#hero-title'), '|', (await done.textContent('#hero-sub')).trim());
    console.log('not included:', await done.$$eval('#skipped li', (els) => els.map((e) => e.innerText.replace(/\n/g, ' — '))));
    if (process.env.SHOT_DIR) {
      for (const [name, scheme] of [['done-light', 'light'], ['done-dark', 'dark']]) {
        await done.emulateMedia({ colorScheme: scheme });
        await done.setViewportSize({ width: 1280, height: 900 });
        await done.screenshot({ path: path.join(process.env.SHOT_DIR, name + '.png'), fullPage: true });
      }
      await done.setViewportSize({ width: 390, height: 800 });
      await done.emulateMedia({ colorScheme: 'light' });
      await done.screenshot({ path: path.join(process.env.SHOT_DIR, 'done-phone.png'), fullPage: true });
    }
    console.log('download:', item && item.filename, item && item.state);
    const listing = execFileSync('python3', ['-c', `import zipfile,sys
z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None
for n in z.namelist(): print(n)
print('-----'); print(z.read([n for n in z.namelist() if n.endswith('.txt') and n.split('/')[-1].startswith('01')][0]).decode())
print('-----'); print(z.read([n for n in z.namelist() if 'report' in n][0]).decode())`, item.filename]).toString();
    console.log(listing);
  } finally {
    await ctx.close();
    server.close();
  }
})().catch((e) => { console.error(e); console.error('hits:', hits.join('\n')); process.exit(1); });
