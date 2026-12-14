'use strict';

// Links shown in the "Did this save you time?" card.
// Leave `coffee` empty to hide the Buy me a coffee button.
// Firefox extension pages are moz-extension:// URLs; point those at the
// Firefox Add-ons listing (its URL slug is set when the add-on is submitted).
const IS_FIREFOX = location.protocol === 'moz-extension:';
const AMO = 'https://addons.mozilla.org/firefox/addon/echo360-transcript-extractor/';
const CWS = 'https://chromewebstore.google.com/detail/aphnjehinnlmbkjlkgjjmejkeaceaodp/';
const LINKS = {
  rate: IS_FIREFOX ? `${AMO}reviews/` : `${CWS}reviews`,
  report: IS_FIREFOX ? AMO : `${CWS}support`,
  coffee: 'https://buymeacoffee.com/naeemchakera',
};

const FORMAT_LABELS = {
  txt: 'Text transcripts',
  timestamps: 'Text with timestamps',
  vtt: 'Caption files (.vtt)',
  srt: 'Caption files (.srt)',
};

const REASONS = {
  'no transcript': 'No transcript. Captions may not be turned on for this recording.',
  'no recording': 'Not recorded yet.',
  'no media found': 'Couldn’t find this recording’s video.',
};

const $ = (id) => document.getElementById(id);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function formatSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function downloadInfo(id) {
  try {
    const [item] = await chrome.downloads.search({ id });
    return item || null;
  } catch (_) {
    return null;
  }
}

function renderPrompts() {
  const prompts = [
    'Summarize each lecture in 5 bullet points, with its date.',
    'Quiz me on the most recent lecture. Ask one question at a time and tell me what I got wrong.',
    'Make flashcards of the key terms and definitions from every lecture.',
    'Which topics came up in more than one lecture? List them with the lecture dates.',
  ];
  $('prompts').replaceChildren(
    ...prompts.map((text) => {
      const btn = el('button', { className: 'btn btn-small', textContent: 'Copy' });
      btn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(text);
          btn.textContent = 'Copied';
        } catch (_) {
          btn.textContent = 'Press Ctrl+C';
        }
        setTimeout(() => (btn.textContent = 'Copy'), 1800);
      });
      return el('li', {}, el('span', { textContent: text }), btn);
    })
  );
}

function renderContents(r) {
  const rows = [];
  const formats = r.formats && r.formats.length ? r.formats : ['txt'];
  for (const f of formats) rows.push([FORMAT_LABELS[f] || f, r.found]);
  if (r.combined) rows.push(['One file with every transcript', 1]);
  rows.push(['Download report', 1]);
  $('contents').replaceChildren(
    ...rows.map(([label, n]) => el('li', {}, el('span', { textContent: label }), el('span', { className: 'n', textContent: String(n) })))
  );
}

function renderSkipped(r) {
  const list = (r.skipped || []).slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  if (!list.length) return;
  $('skipped-panel').hidden = false;
  $('skipped-count').textContent = String(list.length);
  $('skipped').replaceChildren(
    ...list.map((s) => {
      const why = s.reason === 'error' ? `Error: ${s.detail || 'unknown'}` : REASONS[s.reason] || s.reason;
      return el(
        'li',
        {},
        el('span', { textContent: `${s.date ? s.date + ' · ' : ''}${s.name}` }),
        el('span', { className: 'why', textContent: why })
      );
    })
  );
}

function renderSupport() {
  $('rate').href = LINKS.rate;
  $('report').href = LINKS.report;
  if (LINKS.coffee) {
    $('coffee').href = LINKS.coffee;
    $('coffee').hidden = false;
  }
  const btn = $('dont-show');
  const update = (show) => {
    btn.textContent = show ? 'Don’t open this page automatically' : 'Open this page after each download';
    btn.dataset.show = show ? '1' : '';
  };
  chrome.storage.local.get({ showSummary: true }).then(({ showSummary }) => update(showSummary));
  btn.addEventListener('click', async () => {
    const show = !btn.dataset.show;
    await chrome.storage.local.set({ showSummary: show });
    update(show);
  });
}

(async function init() {
  renderSupport();
  const { lastResult: r } = await chrome.storage.local.get('lastResult');
  if (!r) {
    $('empty').hidden = false;
    return;
  }

  document.title = `Transcripts saved · ${r.course || 'Echo360'}`;
  $('hero').hidden = false;
  $('grid').hidden = false;
  $('hero-course').textContent = r.course || '';
  $('hero-title').textContent = `${plural(r.found, 'transcript')} saved`;
  $('hero-sub').textContent =
    r.total > r.found
      ? `${r.found} of ${r.total} recordings had a transcript. The rest are listed below.`
      : `Every recording in this course had a transcript.`;

  const item = await downloadInfo(r.downloadId);
  const path = (item && item.filename) || r.filename || '';
  const size = formatSize((item && item.fileSize > 0 && item.fileSize) || r.bytes);
  $('hero-file').textContent = `${path}${size ? ` (${size})` : ''}`;
  $('show-folder').hidden = !item || item.state === 'interrupted' || item.exists === false;
  $('show-folder').addEventListener('click', () => chrome.downloads.show(r.downloadId));

  $('upload-tip').textContent = r.combined
    ? 'Upload “All transcripts.txt”. It has every lecture in one file, which works best for most AI tools.'
    : 'Drag in the transcript files. If your AI tool limits how many files you can add, turn on “Also add one file with every transcript” next time.';

  renderPrompts();
  renderContents(r);
  renderSkipped(r);
})();
