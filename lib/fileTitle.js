const KNOWN_EXTENSIONS = [
  "7z",
  "avi",
  "csv",
  "doc",
  "docx",
  "gif",
  "htm",
  "html",
  "jpeg",
  "jpg",
  "m4v",
  "mkv",
  "mov",
  "mp3",
  "mp4",
  "odp",
  "ods",
  "odt",
  "pdf",
  "png",
  "ppt",
  "pptx",
  "rar",
  "txt",
  "wav",
  "webm",
  "webp",
  "xls",
  "xlsx",
  "zip"
];

const TYPE_SUFFIX_RE = /\s+(?:PDF|Microsoft PowerPoint|Microsoft Word|Microsoft Excel|Video|Image|Audio|Text|Archive|Google Docs|Google Sheets|Google Slides|Google Drawings|Drive File)$/i;
const EXTENSION_RE = new RegExp(`\\.(${KNOWN_EXTENSIONS.join("|")})\\b`, "i");

export function cleanCandidateFileTitle(value) {
  let title = cleanText(value);
  if (!title) return "";

  title = title.replace(/\s+-\s+Google Drive$/i, "").trim();

  const extensionMatch = title.match(EXTENSION_RE);
  if (extensionMatch?.index >= 0) {
    const extensionEnd = extensionMatch.index + extensionMatch[0].length;
    return title.slice(0, extensionEnd).trim();
  }

  return title.replace(TYPE_SUFFIX_RE, "").trim();
}

export function inferExtensionFromCandidateText(value) {
  const text = cleanText(value);
  if (!text) return "";

  const extensionMatch = text.match(EXTENSION_RE);
  if (extensionMatch) {
    return extensionMatch[1].toLowerCase();
  }

  if (/\bPDF\b/i.test(text)) return "pdf";
  if (/\bMicrosoft PowerPoint\b/i.test(text)) return "pptx";
  if (/\bMicrosoft Word\b/i.test(text)) return "docx";
  if (/\bMicrosoft Excel\b/i.test(text)) return "xlsx";
  if (/\bVideo\b/i.test(text)) return "mp4";
  if (/\bImage\b/i.test(text)) return "png";
  if (/\bAudio\b/i.test(text)) return "mp3";

  return "";
}

export function getKnownExtension(value) {
  const text = cleanText(value);
  const match = text.match(new RegExp(`\\.(${KNOWN_EXTENSIONS.join("|")})$`, "i"));
  return match ? match[1].toLowerCase() : "";
}

function cleanText(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim();
}
