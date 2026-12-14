/*
 * Runs inside every Echo360 page/frame — including the Echo360 iframe that
 * Canvas (or Moodle, Blackboard, D2L…) embeds. All requests are made from
 * here, same-origin, so they use the Echo360 session that the LMS already
 * signed you into. Nothing is sent anywhere except Echo360 itself.
 */
(() => {
  'use strict';
  if (globalThis.EchoTxContent) return;
  const T = globalThis.EchoTx;
  if (!T) return;

  const SECTION_RE = new RegExp('/section/(' + T.UUID_SRC + ')', 'i');
  const CONCURRENCY = 4;
  let job = null; // current progress state while running

  // ------------------------------------------------------------ page info --

  function findSectionId() {
    const m = location.pathname.match(SECTION_RE);
    if (m) return m[1];
    // e.g. on a lesson page there is usually a link back to the course
    for (const a of document.querySelectorAll('a[href*="/section/"]')) {
      const mm = (a.getAttribute('href') || '').match(SECTION_RE);
      if (mm) return mm[1];
    }
    return null;
  }

  function courseTitleFromDom() {
    const sel = [
      '.course-section-header h1',
      '[data-test-id="course-name"]',
      '[data-testid="course-name"]',
      '.section-header h1',
      'header h1',
      'h1',
    ];
    for (const s of sel) {
      const el = document.querySelector(s);
      const t = el && el.textContent.replace(/\s+/g, ' ').trim();
      if (t && t.length < 150 && !/^echo\s*360$/i.test(t)) return t;
    }
    const title = document.title.replace(/\s*[|\-–]\s*Echo\s*360.*$/i, '').trim();
    return title && !/^echo\s*360$/i.test(title) ? title : '';
  }

  function probe() {
    return {
      sectionId: findSectionId(),
      onSectionPage: SECTION_RE.test(location.pathname),
      host: location.host,
      url: location.href,
      title: courseTitleFromDom(),
      job,
    };
  }

  // -------------------------------------------------------------- network --

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Firefox runs content-script fetch() with the extension's identity, so
  // Echo360 may not treat it as the page. content.fetch() runs it as the page.
  // Chrome has no content.fetch and its plain fetch already acts as the page.
  const pageFetch =
    typeof content !== 'undefined' && content && typeof content.fetch === 'function'
      ? content.fetch.bind(content)
      : fetch;

  async function get(url, accept) {
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await pageFetch(url, { credentials: 'include', headers: { Accept: accept } });
      } catch (e) {
        if (attempt < 2) {
          await sleep(1000 * (attempt + 1));
          continue;
        }
        throw new Error('Network error');
      }
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        await sleep(1500 * 2 ** attempt);
        continue;
      }
      if (res.status === 401) throw new Error('Echo360 says you are not signed in (401). Reload the page and try again.');
      return res;
    }
  }

  async function getJson(url) {
    const res = await get(url, 'application/json, text/plain, */*');
    if (!res.ok) return null;
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch (_) {
      return null; // e.g. the web-app HTML shell
    }
  }

  async function getText(url) {
    const res = await get(url, 'text/vtt, text/plain, */*');
    return res.ok ? res.text() : null;
  }

  // ------------------------------------------------------------- lessons --

  function lessonsFromDom() {
    const rows = document.querySelectorAll('[data-test-lessonid], [data-lesson-id], [data-lessonid]');
    const lessons = [];
    rows.forEach((row) => {
      const id =
        row.getAttribute('data-test-lessonid') || row.getAttribute('data-lesson-id') || row.getAttribute('data-lessonid');
      if (!id || lessons.some((l) => l.id === id)) return;
      if (/\b(live|future)\b/.test(row.className)) return;
      const nameEl = row.querySelector('.header, .title, [class*="title"], [class*="name"], h2, h3, h4');
      const name = ((nameEl || row).textContent || '').replace(/\s+/g, ' ').trim().slice(0, 150);
      const dateEl = row.querySelector('.date, [class*="date"], time');
      const date = T.dateFromLessonId(id) || (dateEl && (dateEl.getAttribute('datetime') || dateEl.textContent.trim())) || '';
      lessons.push({ id, name: name || 'Untitled recording', date, mediaIds: [], hasVideo: true });
    });
    return lessons;
  }

  async function listLessons(sectionId) {
    const json = await getJson(`/section/${sectionId}/syllabus`).catch((e) => {
      if (/401/.test(e.message)) throw e;
      return null;
    });
    if (json) {
      const lessons = T.extractLessons(json);
      if (lessons.length) return { lessons, course: T.courseNameFromSyllabus(json), source: 'syllabus' };
    }
    // Newer Echo360 builds may not return JSON there — read the rendered list instead.
    for (let i = 0; i < 20; i++) {
      const lessons = lessonsFromDom();
      if (lessons.length) return { lessons, course: '', source: 'page' };
      if (!SECTION_RE.test(location.pathname)) break;
      await sleep(500);
    }
    return { lessons: [], course: '', source: 'none' };
  }

  async function mediaIdsForLesson(lesson) {
    if (lesson.mediaIds && lesson.mediaIds.length) return lesson.mediaIds;
    const id = encodeURI(lesson.id);
    // Lesson JSON (if this Echo360 build exposes it), then the lesson page HTML.
    for (const url of [`/api/ui/echoplayer/lessons/${id}`, `/lesson/${id}/classroom`]) {
      try {
        const res = await get(url, 'application/json, text/html, */*');
        if (!res.ok) continue;
        const text = await res.text();
        let ids = [];
        try {
          ids = T.collectMediaIds(JSON.parse(text));
        } catch (_) {
          ids = T.mediaIdsFromHtml(text);
        }
        if (ids.length) return ids;
      } catch (e) {
        if (/401/.test(e.message)) throw e;
      }
    }
    return [];
  }

  async function transcriptFor(lesson) {
    const mediaIds = await mediaIdsForLesson(lesson);
    if (!mediaIds.length) return { cues: null, reason: lesson.hasVideo ? 'no media found' : 'no recording' };
    const lid = encodeURI(lesson.id);
    for (const mid of mediaIds) {
      const base = `/api/ui/echoplayer/lessons/${lid}/medias/${mid}`;
      const json = await getJson(`${base}/transcript`);
      if (json) {
        const cues = T.cuesFromJson(json);
        if (cues.length) return { cues };
      }
      const vtt = await getText(`${base}/transcript-file?format=vtt`);
      if (vtt && vtt.includes('-->')) {
        const cues = T.parseVtt(vtt);
        if (cues.length) return { cues };
      }
    }
    return { cues: null, reason: 'no transcript' };
  }

  // ----------------------------------------------------------------- job --

  function report() {
    job.updatedAt = Date.now();
    updateButton(job);
    try {
      chrome.runtime.sendMessage({ type: 'echoTx:progress', state: job }).catch(() => {});
    } catch (_) {
      /* extension reloaded */
    }
  }

  async function pool(items, n, fn) {
    let next = 0;
    const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i], i);
      }
    });
    await Promise.all(workers);
  }

  const sortKey = (l) => {
    const t = Date.parse(l.date) || Date.parse(T.dateLabel(l.date));
    return Number.isNaN(t) ? Infinity : t;
  };

  async function runJob(options) {
    job = {
      phase: 'listing',
      message: 'Finding recordings…',
      course: courseTitleFromDom(),
      total: 0,
      processed: 0,
      found: 0,
      missing: [],
      failed: [],
      skipped: [],
      startedAt: Date.now(),
    };
    report();
    try {
      const sectionId = findSectionId();
      if (!sectionId) throw new Error('Open the course’s list of recordings in Echo360 first.');

      const { lessons, course } = await listLessons(sectionId);
      if (course) job.course = course;
      if (!job.course) job.course = 'Echo360 course';
      if (!lessons.length) throw new Error('No recordings were found in this course.');

      lessons.sort((a, b) => sortKey(a) - sortKey(b));
      job.total = lessons.length;
      job.phase = 'fetching';
      job.message = `Downloading transcripts…`;
      report();

      const results = new Array(lessons.length);
      const label = (l) => `${T.dateLabel(l.date) ? T.dateLabel(l.date) + ' - ' : ''}${l.name}`;
      await pool(lessons, CONCURRENCY, async (lesson, i) => {
        try {
          const { cues, reason } = await transcriptFor(lesson);
          if (cues) {
            results[i] = { lesson, cues };
            job.found++;
          } else {
            job.missing.push(`${label(lesson)} (${reason})`);
            job.skipped.push({ name: lesson.name, date: T.dateLabel(lesson.date), reason });
          }
        } catch (e) {
          job.failed.push(`${label(lesson)}: ${e.message}`);
          job.skipped.push({ name: lesson.name, date: T.dateLabel(lesson.date), reason: 'error', detail: e.message });
          if (/401/.test(e.message)) job.authError = e.message;
        }
        job.processed++;
        report();
      });

      if (!job.found) {
        throw new Error(
          job.authError ||
            `None of the ${lessons.length} recordings had a transcript available to download.`
        );
      }

      job.phase = 'zipping';
      job.message = 'Building ZIP…';
      report();

      const ordered = results.filter(Boolean);
      const files = T.buildFiles(ordered, options, {
        course: job.course,
        source: location.href,
        total: lessons.length,
        missing: job.missing,
        failed: job.failed,
      });
      // e.g. "2026FA-MATH-369-001- Linear Algebra I - Transcript pack 2026-11-30.zip"
      // The date is the newest lecture inside, so students can tell which ZIP is most up to date.
      const lastDate = ordered.map((r) => T.dateLabel(r.lesson.date)).filter(Boolean).sort().pop();
      const zipName = `${T.sanitizeFilename(job.course, 80)} - Transcript pack${lastDate ? ' ' + lastDate : ''}.zip`;
      const summary = {
        course: job.course,
        source: location.href,
        total: lessons.length,
        found: job.found,
        skipped: job.skipped,
        formats: (options.formats && options.formats.length ? options.formats : ['txt']).filter((f) => T.FORMATS[f]),
        combined: !!options.combined,
        files: files.length,
      };
      if (!extensionAlive()) throw new Error('The extension was updated. Reload this page and try again.');
      let res;
      try {
        res = await chrome.runtime.sendMessage({ type: 'echoTx:saveZip', zipName, files, summary });
      } catch (e) {
        throw new Error(/context invalidated/i.test(e.message) ? 'The extension was updated. Reload this page and try again.' : `Couldn’t save the ZIP: ${e.message}`);
      }
      if (!res || !res.ok) throw new Error((res && res.error) || 'Could not save the ZIP file.');

      job.phase = 'done';
      job.message = `Saved ${job.found} transcript${job.found === 1 ? '' : 's'} to ${res.filename || zipName}`;
    } catch (e) {
      job.phase = 'error';
      job.message = e.message || String(e);
    }
    job.finishedAt = Date.now();
    report();
    const finished = job;
    job = null;
    return finished;
  }

  // ------------------------------------------------------------- messages --

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string') return false;
    if (msg.type === 'echoTx:probe') {
      // Course frames answer right away; other Echo360 frames answer a bit
      // later, so the popup can still say "go to the course page".
      const p = probe();
      if (p.sectionId) {
        sendResponse(p);
        return false;
      }
      setTimeout(() => sendResponse(p), 400);
      return true;
    }
    if (msg.type === 'echoTx:start') {
      if (msg.sectionId && msg.sectionId !== findSectionId()) return false;
      if (job) {
        sendResponse({ ok: false, error: 'A download is already running.' });
        return false;
      }
      runJob(msg.options || {});
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  // ------------------------------------------------------- page button --
  // A "Download transcripts" button in the top-right of the Echo360 course
  // page (also inside the Echo360 frame that Canvas embeds). Same job as the
  // popup's button, using the formats chosen in the popup.

  const OPTION_DEFAULTS = { formats: ['txt'], combined: false, speakers: true };
  let ui = null;
  let resetTimer = null;

  function buildButton() {
    const host = document.createElement('div');
    host.id = 'echo-tx-button';
    host.style.cssText = 'position:fixed;top:12px;right:16px;z-index:2147483646;';
    const root = host.attachShadow({ mode: 'open' });
    const tpl = new DOMParser().parseFromString(`
      <style>
        :host { all: initial; }
        .wrap { display: flex; align-items: center; gap: 4px; font: 600 14px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
        .main {
          display: inline-flex; align-items: center; gap: 8px; cursor: pointer;
          background: #e11e30; color: #fff; border: 0; border-radius: 8px;
          padding: 9px 14px 9px 10px; font: inherit; box-shadow: 0 2px 8px rgba(0,0,0,.25);
        }
        .main:hover:not(:disabled) { background: #c41a2a; }
        .main:disabled { cursor: default; opacity: .92; }
        .main:focus-visible, .close:focus-visible { outline: 2px solid #1f1718; outline-offset: 2px; }
        .icon { width: 20px; height: 20px; border-radius: 50%; background: #fff; padding: 1px; box-sizing: border-box; }
        .main.ok, .main.ok:hover:not(:disabled) { background: #15803d; }
        /* failure: white with a red outline, so it doesn't look like the normal red button */
        .main.err, .main.err:hover:not(:disabled) { background: #fff; color: #b3121f; box-shadow: inset 0 0 0 2px #e11e30, 0 2px 8px rgba(0,0,0,.25); }
        @media (prefers-color-scheme: dark) {
          .main { box-shadow: 0 2px 10px rgba(0,0,0,.6); }
          .main:hover:not(:disabled) { background: #f03a4a; }
          .main:focus-visible, .close:focus-visible { outline-color: #fff; }
          .main.ok, .main.ok:hover:not(:disabled) { background: #16a34a; }
          .main.err, .main.err:hover:not(:disabled) { background: #2a1214; color: #ff7a84; box-shadow: inset 0 0 0 2px #e11e30; }
          .msg { background: #2a1214; color: #ffd6da; border-color: #7f1d1d; }
          .close { background: rgba(255,255,255,.25); }
        }
        .close {
          width: 22px; height: 22px; border-radius: 50%; border: 0; cursor: pointer;
          background: rgba(0,0,0,.45); color: #fff; font: 700 14px/22px system-ui, sans-serif; padding: 0;
          opacity: 0; transition: opacity .15s;
        }
        .wrap:hover .close, .close:focus-visible { opacity: 1; }
        .msg {
          position: absolute; top: calc(100% + 6px); right: 26px; max-width: 320px;
          background: #fff; color: #7f1d1d; border: 1px solid #fecaca; border-radius: 8px;
          padding: 8px 10px; font: 500 13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
          box-shadow: 0 4px 14px rgba(0,0,0,.18);
        }
        .msg[hidden] { display: none; }
      </style>
      <div class="wrap">
        <button class="main" type="button" title="Download every transcript in this course as a ZIP">
          <img class="icon" alt="">
          <span class="label">Download transcripts</span>
        </button>
        <button class="close" type="button" aria-label="Hide this button until the page reloads" title="Hide">×</button>
      </div>
      <div class="msg" role="status" hidden></div>`, 'text/html');
    // <style> lands in the parsed document's head, the markup in its body.
    root.replaceChildren(...tpl.head.childNodes, ...tpl.body.childNodes);
    root.querySelector('.icon').src = chrome.runtime.getURL('icons/icon32.png');
    const main = root.querySelector('.main');
    const label = root.querySelector('.label');
    main.addEventListener('click', async () => {
      if (!extensionAlive()) return location.reload();
      if (job) return;
      let options = OPTION_DEFAULTS;
      try {
        options = { ...OPTION_DEFAULTS, ...(await chrome.storage.sync.get(OPTION_DEFAULTS)) };
      } catch (_) {}
      runJob(options);
    });
    root.querySelector('.close').addEventListener('click', () => {
      host.remove();
      ui = { hidden: true };
    });
    return { host, main, label, msg: root.querySelector('.msg') };
  }

  // After the extension is updated or reloaded, this copy of the script is cut
  // off from the extension (it can still fetch, but can't save the ZIP).
  function extensionAlive() {
    try {
      return !!(chrome.runtime && chrome.runtime.id);
    } catch (_) {
      return false;
    }
  }

  // Sit just left of the page's own top-right controls (e.g. Echo360's settings
  // gear and profile picture) instead of covering them.
  function placeButton() {
    if (!ui || ui.hidden) return;
    const W = window.innerWidth;
    const found = [];
    for (const el of document.querySelectorAll('button, a, [role="button"], img, svg, select, input')) {
      if (ui.host.contains(el)) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.height > 90 || r.width > W * 0.4) continue;
      if (r.top < 0 || r.top > 140 || r.right < W * 0.6) continue;
      found.push(r);
    }
    let top = 12;
    let right = 16;
    if (found.length) {
      // the top-most row of controls on the right
      const first = found.reduce((a, b) => (b.top < a.top ? b : a));
      const mid = first.top + first.height / 2;
      const row = found.filter((r) => Math.abs(r.top + r.height / 2 - mid) < 24);
      const left = Math.min(...row.map((r) => r.left));
      const h = ui.main.getBoundingClientRect().height || 38;
      right = Math.max(8, W - left + 8);
      top = Math.max(4, Math.round(mid - h / 2));
    }
    ui.host.style.top = `${top}px`;
    ui.host.style.right = `${right}px`;
  }

  function setButton(text, kind = '', busy = false) {
    if (!ui || ui.hidden) return;
    ui.label.textContent = text;
    ui.main.disabled = busy;
    ui.main.classList.toggle('ok', kind === 'ok');
    ui.main.classList.toggle('err', kind === 'err');
  }

  function updateButton(state) {
    if (!ui || ui.hidden || !state) return;
    clearTimeout(resetTimer);
    ui.msg.hidden = true;
    if (state.phase === 'listing') setButton('Finding recordings…', '', true);
    else if (state.phase === 'fetching') setButton(`Downloading ${state.processed}/${state.total}…`, '', true);
    else if (state.phase === 'zipping') setButton('Building ZIP…', '', true);
    else if (state.phase === 'done') setButton(`Saved ${state.found} transcript${state.found === 1 ? '' : 's'} ✓`, 'ok');
    else if (state.phase === 'error') {
      setButton('Download failed', 'err');
      ui.main.title = state.message || '';
      ui.msg.textContent = state.message || 'Something went wrong.';
      ui.msg.hidden = false;
    }
    if (state.phase === 'done' || state.phase === 'error') {
      resetTimer = setTimeout(() => {
        ui.msg.hidden = true;
        setButton('Download transcripts');
        ui.main.title = 'Download every transcript in this course as a ZIP';
      }, 8000);
    }
  }

  // Echo360 is a single-page app, so check the URL as the user navigates.
  function syncButton() {
    if (ui && ui.hidden) return;
    if (!extensionAlive()) {
      if (ui && !job) setButton('Extension updated – reload page');
      return;
    }
    const onCourse = SECTION_RE.test(location.pathname) && !!document.body;
    if (onCourse && !ui) {
      ui = buildButton();
      document.body.appendChild(ui.host);
      if (job) updateButton(job);
    } else if (!onCourse && ui) {
      ui.host.remove();
      ui = null;
    }
    placeButton();
  }
  window.addEventListener('resize', placeButton);
  syncButton();
  setInterval(syncButton, 1000);

  globalThis.EchoTxContent = { probe, runJob };
})();
