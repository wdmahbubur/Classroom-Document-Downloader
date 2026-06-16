import assert from "node:assert/strict";
import { getDownloadInfo } from "../lib/downloadUrls.js";
import { cleanCandidateFileTitle, inferExtensionFromCandidateText } from "../lib/fileTitle.js";
import { ensureExtension, sanitizePathSegment } from "../lib/filename.js";
import { extractPostTimeText, parsePostTimeText, sortFilesByPostTimeDesc } from "../lib/postTime.js";
import { classifyGoogleUrl, dedupeDetectedFiles, extractFileIdFromUrl } from "../lib/urlParser.js";

const DRIVE_ID = "1AbC_defGHIjklMN-opQrStuVwxYZ12345";

assert.equal(
  extractFileIdFromUrl(`https://drive.google.com/file/d/${DRIVE_ID}/view`),
  DRIVE_ID
);

assert.equal(
  extractFileIdFromUrl(`https://drive.google.com/open?id=${DRIVE_ID}`),
  DRIVE_ID
);

assert.deepEqual(
  pick(classifyGoogleUrl(`https://docs.google.com/document/d/${DRIVE_ID}/edit`)),
  {
    id: DRIVE_ID,
    kind: "google-doc",
    supported: true,
    typeLabel: "Google Doc"
  }
);

assert.equal(
  classifyGoogleUrl(`https://docs.google.com/forms/d/${DRIVE_ID}/edit`).supported,
  false
);

assert.equal(
  getDownloadInfo({ fileId: DRIVE_ID, kind: "google-doc" }).url,
  `https://docs.google.com/document/d/${DRIVE_ID}/export?format=pdf`
);

assert.equal(
  getDownloadInfo({ fileId: DRIVE_ID, kind: "google-sheet" }).url,
  `https://docs.google.com/spreadsheets/d/${DRIVE_ID}/export?format=xlsx`
);

assert.equal(
  getDownloadInfo({ fileId: DRIVE_ID, kind: "google-slide" }).url,
  `https://docs.google.com/presentation/d/${DRIVE_ID}/export/pptx`
);

assert.equal(
  getDownloadInfo({ fileId: DRIVE_ID, kind: "drive-file" }).url,
  `https://drive.usercontent.google.com/download?id=${DRIVE_ID}&export=download&confirm=t`
);
assert.equal(getDownloadInfo({ fileId: DRIVE_ID, kind: "drive-file" }).useServerFilename, true);

assert.equal(sanitizePathSegment('Week 1: Intro / "Notes"?'), "Week 1 Intro Notes");
assert.equal(sanitizePathSegment("CON"), "CON-file");
assert.equal(ensureExtension("Lecture Notes", "pdf"), "Lecture Notes.pdf");
assert.equal(ensureExtension("Lecture Notes.pdf", "pdf"), "Lecture Notes.pdf");
assert.equal(cleanCandidateFileTitle("Book2-1.pdf PDF"), "Book2-1.pdf");
assert.equal(
  cleanCandidateFileTitle("CSE3117-Lecture 7-8255_PPI.pptx Microsoft PowerPoint"),
  "CSE3117-Lecture 7-8255_PPI.pptx"
);
assert.equal(inferExtensionFromCandidateText("Lecture 2_2 and 3_1 Video"), "mp4");

assert.equal(extractPostTimeText("Dr. Shamim Akhter posted a new material May 22 (Edited Jun 5)"), "May 22");
assert.equal(
  parsePostTimeText("May 22", { baseYear: 2026 }).sortValue,
  new Date(2026, 4, 22).getTime()
);
assert.equal(
  parsePostTimeText("May 22 at 7:30 PM", { baseYear: 2026 }).sortValue,
  new Date(2026, 4, 22, 19, 30).getTime()
);
assert.deepEqual(
  sortFilesByPostTimeDesc([
    { title: "old", postTimeSort: new Date(2026, 2, 1).getTime() },
    { title: "new", postTimeSort: new Date(2026, 5, 1).getTime() }
  ]).map((file) => file.title),
  ["new", "old"]
);

const deduped = dedupeDetectedFiles([
  {
    fileId: DRIVE_ID,
    title: "A",
    sourceText: "Source 1",
    originalUrl: "https://one.example",
    kind: "drive-file",
    postTimeText: "Mar 1",
    postTimeSort: new Date(2026, 2, 1).getTime()
  },
  {
    fileId: DRIVE_ID,
    title: "A duplicate",
    sourceText: "Source 2",
    originalUrl: "https://two.example",
    kind: "drive-file",
    postTimeText: "Jun 1",
    postTimeSort: new Date(2026, 5, 1).getTime()
  }
]);

assert.equal(deduped.length, 1);
assert.match(deduped[0].sourceText, /Source 1/);
assert.match(deduped[0].sourceText, /Source 2/);
assert.equal(deduped[0].postTimeText, "Jun 1");

console.log("All unit tests passed.");

function pick(value) {
  return {
    id: value.id,
    kind: value.kind,
    supported: value.supported,
    typeLabel: value.typeLabel
  };
}
