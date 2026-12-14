# Firefox Add-ons (addons.mozilla.org) listing

Copy and paste these into the form at https://addons.mozilla.org/developers/addon/submit/distribution

Upload file: `echo360-transcript-extractor-firefox-v<version>.zip` (made by `npm run package:firefox`).

## Step 1 – How to distribute

**On this site** (listed on addons.mozilla.org).

## Step 2 – Upload

- Upload the Firefox ZIP. Compatible platforms: **Firefox for desktop** only (untick Android).
- The validator should show 0 errors. One warning is expected: `downloads.onDeterminingFilename` isn't in Firefox. The code checks for it first and skips it.

## Step 3 – Source code

**Do you need to submit source code?** No. Nothing is minified, bundled or transpiled. The files in the ZIP are the source.

## Step 4 – Describe the add-on

**Name:** `Echo360 Transcript Extractor`

**Add-on URL (slug):** `echo360-transcript-extractor`
Keep this exactly. The summary page's Rate link points to `addons.mozilla.org/firefox/addon/echo360-transcript-extractor/`.

**Summary** (max 250 characters):
```
Download every Echo360 lecture transcript in a course as one ZIP. Works inside Canvas and other LMSs, at any university on Echo360's cloud. Text, timestamps, VTT or SRT. Nothing leaves your computer.
```

**Description:** use the same text as the Chrome listing (`store/LISTING.md`, "Description"), but change step 2 to:
```
2. Click the "Download transcripts" button at the top right of the Echo360 page, or click the extension icon in the toolbar.
```

**This add-on is experimental:** leave unticked.
**This add-on requires payment, non-free services or software:** leave unticked.

**Categories:** Download Management, and Other.

**Support email:** your email (Mozilla shows it on the listing page).
**Support website:** the Chrome Web Store page `https://chromewebstore.google.com/detail/aphnjehinnlmbkjlkgjjmejkeaceaodp`, or the GitHub repo if it's public. Can be left blank.

**License:** MIT License.

**Privacy policy:** tick "This add-on has a privacy policy" and paste the text of `PRIVACY.md`. (It isn't required, since the add-on collects nothing, but it helps people trust it.)

**Notes to reviewer:**
```
No build step: the ZIP contains the unminified source. The repository's scripts/build-firefox.js only copies the extension folder and swaps in the Firefox manifest (event-page background, gecko ID, data_collection_permissions: none).

What it does: on Echo360 cloud domains only, the content script reads the course's list of recordings and their transcripts through Echo360's own same-origin JSON endpoints, using the user's existing session (content.fetch so the request is made as the page). The background page zips them locally and saves the ZIP with downloads.download. No remote code, no analytics, no requests to any server other than Echo360.

Testing needs a university Echo360 account, so it can't be fully tested without one. Without an account, you can still check the popup: on a non-Echo360 page it shows "No Echo360 course found on this page" with instructions.
```

## Images (after the add-on is created)

Open **Edit Product Page** for the add-on:

| Field | File |
|---|---|
| Icon | `store/assets/store-icon-128.png` (or leave it; Firefox uses the manifest icon) |
| Screenshots, in order | `store/assets/screenshot-1.png` … `screenshot-4.png` (1280×800) |

Firefox has no promo-tile or marquee fields.
