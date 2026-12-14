// Builds the Firefox version from the same extension/ folder.
// Output: dist/firefox/ (load it in about:debugging) and
// echo360-transcript-extractor-firefox-v<version>.zip (upload to addons.mozilla.org).
//
// Only the manifest differs: Firefox runs the background script as an event
// page instead of a service worker, and needs an add-on ID and a
// data-collection declaration.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const src = path.join(root, 'extension');
const out = path.join(root, 'dist', 'firefox');

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(src, out, { recursive: true, filter: (p) => !path.basename(p).startsWith('.') });

const manifest = JSON.parse(fs.readFileSync(path.join(src, 'manifest.json'), 'utf8'));
manifest.background = { scripts: ['background.js'], type: 'module' };
manifest.browser_specific_settings = {
  gecko: {
    id: 'echo360-transcripts@naeemchakera',
    strict_min_version: '140.0',
    data_collection_permissions: { required: ['none'] },
  },
};
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

const zip = path.join(root, `echo360-transcript-extractor-firefox-v${manifest.version}.zip`);
fs.rmSync(zip, { force: true });
execFileSync('zip', ['-qr', zip, '.'], { cwd: out });
console.log(`Built ${path.relative(root, out)} and ${path.basename(zip)}`);
