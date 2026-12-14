import { buildZip, toBase64 } from './lib/zip.js';

const key = (tabId) => `job:${tabId}`;

// Chrome bug: if any other installed extension listens to
// onDeterminingFilename (download managers and other Canvas downloaders do),
// the filename passed to downloads.download() is dropped and the file is saved
// as "download". Suggesting our own name here keeps it.
// Firefox has no onDeterminingFilename and doesn't have this bug.
let pendingFilename = null;
chrome.downloads.onDeterminingFilename?.addListener((item, suggest) => {
  if (item.byExtensionId === chrome.runtime.id && pendingFilename) {
    suggest({ filename: pendingFilename, conflictAction: 'uniquify' });
    pendingFilename = null;
    return;
  }
  suggest();
});

function safeName(name) {
  const s = String(name || 'Echo360 transcripts.zip')
    .replace(/[\\/:*?"<>|\u0000-\u001f~]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .trim();
  return s.toLowerCase().endsWith('.zip') ? s : `${s}.zip`;
}

async function saveZip({ zipName, files, summary }) {
  if (!Array.isArray(files) || !files.length) throw new Error('Nothing to save.');
  const bytes = await buildZip(files);
  // Firefox's background page can make blob: URLs and refuses data: URLs in
  // downloads.download(). Chrome's service worker can't make blob: URLs.
  const canBlob = typeof URL.createObjectURL === 'function';
  const url = canBlob
    ? URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }))
    : `data:application/zip;base64,${toBase64(bytes)}`;
  if (canBlob) setTimeout(() => URL.revokeObjectURL(url), 60_000);
  const filename = safeName(zipName);
  pendingFilename = filename;
  const downloadId = await chrome.downloads.download({ url, filename, conflictAction: 'uniquify', saveAs: false });

  // Remember what happened so the summary page (done.html) can show it.
  const result = { ...(summary || {}), downloadId, filename, bytes: bytes.length, savedAt: Date.now() };
  await chrome.storage.local.set({ lastResult: result }).catch(() => {});
  const { showSummary = true } = await chrome.storage.local.get('showSummary').catch(() => ({}));
  if (showSummary) chrome.tabs.create({ url: 'done.html' }).catch(() => {});

  return { ok: true, downloadId, filename, bytes: bytes.length };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return false;

  if (msg.type === 'echoTx:progress' && sender.tab) {
    // Remember the latest state so the popup can show it after being reopened.
    chrome.storage.session.set({ [key(sender.tab.id)]: { ...msg.state, frameId: sender.frameId } }).catch(() => {});
    return false;
  }

  if (msg.type === 'echoTx:saveZip') {
    saveZip(msg)
      .then(sendResponse)
      .catch((e) => sendResponse({ ok: false, error: e.message || String(e) }));
    return true; // async response
  }

  return false;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.session.remove(key(tabId)).catch(() => {});
});
