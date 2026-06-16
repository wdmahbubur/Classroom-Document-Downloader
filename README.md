# Classroom Scrape Downloader

A Chrome Manifest V3 extension that scans the currently open Google Classroom page, finds visible Google Drive/Docs/Sheets/Slides links, and downloads them with the browser session you are already signed in with.

This version does not use Google Cloud, OAuth, Google Classroom API, or Google Drive API.

## What It Can Do

- Open as a Chrome side panel from the extension icon.
- Scan the active Google Classroom page.
- Auto-scroll to load lazy Classroom content.
- Safely click common expand controls like "Show more" and "View more".
- Find collapsed Classroom material/assignment item links.
- Open Classroom item/detail pages in temporary inactive tabs, scrape their attachments, and close those tabs.
- Fallback: click safe-looking collapsed material/assignment cards inside a temporary foreground tab when Classroom does not expose normal item links or only loads the item after a real page open.
- Derive and scan the course Classwork views from the current course id, because Stream cards often hide the attachment links until their detail page is loaded.
- Target plain grey Classroom stream rows, even when Google renders them as unlabelled `div` containers instead of normal links.
- Remember visited post titles and detail URLs during deep scan, so no-file assignment/test posts are opened once and then skipped instead of looping.
- List downloadable Google Drive, Docs, Sheets, Slides, and Drawings links.
- Show the detected Classroom post date beside each file.
- Sort detected files by post date newest first.
- Clean Classroom type labels from filenames, so files save as `Book.pdf` instead of `Book.pdf PDF`.
- Preserve server-suggested filenames for normal Drive files, which helps video and PowerPoint downloads keep the correct extension.
- Download one file, selected files, or all detected files.
- Export Google Docs to PDF, Sheets to XLSX, Slides to PPTX, and Drawings to PDF.
- Download normal Drive files through the usual Drive download URL.

## Important Limits

- You must already be logged into Google Classroom in Chrome.
- The extension can only download files your account can already access.
- It cannot bypass school, organization, Classroom, or Drive permissions.
- Google Forms, Drive folders, YouTube links, external links, NotebookLM links, and Gemini links are not downloaded directly.
- Large Drive files may show a Google confirmation page. In that case, the row is marked as manual download required and the Open button can be used.
- Google Classroom UI changes may require scraper updates.
- During scanning, Chrome may briefly show temporary Classroom tabs. The strongest deep-scan fallback may briefly switch to a temporary foreground tab so Classroom loads unopened posts like a real user opened them. The extension closes that tab and returns to your original tab automatically.

## Install Locally

1. Open Chrome.
2. Go to `chrome://extensions`.
3. Turn on Developer mode.
4. Click Load unpacked.
5. Select this folder:

   `classroom-scrape-downloader`

6. Open a Google Classroom course page.
7. Click the extension icon.
8. Click Scan Page in the side panel.

No Google Cloud setup is needed.

## File Structure

- `manifest.json` - MV3 manifest and permissions.
- `background.js` - enables opening the side panel from the extension icon.
- `sidepanel.html` - sidebar document.
- `sidepanel.js` - UI, scan orchestration, download queue, and status handling.
- `styles.css` - side panel styling.
- `content/scraper.js` - injected Classroom page scanner.
- `lib/urlParser.js` - Google URL classification and file ID parsing.
- `lib/downloadUrls.js` - normal Google export/download URL generation.
- `lib/filename.js` - filename and folder sanitization.
- `tests/unit.test.js` - utility tests.

## Development Checks

Run:

```bash
npm test
```

The tests cover:

- file ID extraction
- Google file type classification
- download URL generation
- filename sanitization
- de-duplication

## Privacy

This extension does not request OAuth tokens, does not upload files, does not collect analytics, and does not store file contents. Downloads are initiated through Chrome using the current signed-in browser session.
