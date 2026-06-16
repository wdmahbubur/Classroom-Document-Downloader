const DRIVE_HOST = "drive.google.com";
const DOCS_HOST = "docs.google.com";

const TYPE_BY_DOCS_PATH = {
  document: {
    kind: "google-doc",
    typeLabel: "Google Doc",
    supported: true
  },
  spreadsheets: {
    kind: "google-sheet",
    typeLabel: "Google Sheet",
    supported: true
  },
  presentation: {
    kind: "google-slide",
    typeLabel: "Google Slides",
    supported: true
  },
  drawings: {
    kind: "google-drawing",
    typeLabel: "Google Drawing",
    supported: true
  },
  forms: {
    kind: "google-form",
    typeLabel: "Google Form",
    supported: false,
    reason: "Forms are not downloadable by this extension."
  }
};

export function unwrapGoogleRedirect(rawUrl) {
  const url = toUrl(rawUrl);
  if (!url) return rawUrl || "";

  const redirectParam = url.searchParams.get("q") || url.searchParams.get("url");
  if (
    redirectParam &&
    (url.hostname === "www.google.com" ||
      url.hostname === "google.com" ||
      url.hostname === "classroom.google.com")
  ) {
    return redirectParam;
  }

  return url.href;
}

export function toUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return null;

  try {
    return new URL(rawUrl);
  } catch {
    try {
      return new URL(rawUrl, "https://classroom.google.com");
    } catch {
      return null;
    }
  }
}

export function extractFileIdFromUrl(rawUrl) {
  const classification = classifyGoogleUrl(rawUrl);
  return classification.id || null;
}

export function classifyGoogleUrl(rawUrl) {
  const unwrapped = unwrapGoogleRedirect(rawUrl);
  const url = toUrl(unwrapped);

  if (!url) {
    return unsupported("invalid-url", "Invalid URL", "The link is not a valid URL.", rawUrl);
  }

  const host = url.hostname.toLowerCase();

  if (host === DOCS_HOST) {
    return classifyDocsUrl(url, rawUrl);
  }

  if (host === DRIVE_HOST) {
    return classifyDriveUrl(url, rawUrl);
  }

  return unsupported("external", "External Link", "Not a Google Classroom Drive document.", rawUrl);
}

export function dedupeDetectedFiles(files) {
  const byId = new Map();

  for (const file of files) {
    if (!file || !file.fileId) continue;

    const existing = byId.get(file.fileId);
    if (!existing) {
      byId.set(file.fileId, { ...file });
      continue;
    }

    existing.sourceText = mergeText(existing.sourceText, file.sourceText);
    existing.originalUrls = uniqueList([...(existing.originalUrls || [existing.originalUrl]), file.originalUrl]);
    existing.postTimeText = choosePostTimeText(existing, file);
    existing.postTimeSort = Math.max(Number(existing.postTimeSort || 0), Number(file.postTimeSort || 0));
    existing.candidateCount = (existing.candidateCount || 1) + 1;
  }

  return [...byId.values()];
}

function classifyDocsUrl(url, rawUrl) {
  const parts = url.pathname.split("/").filter(Boolean);
  const app = parts[0];
  const descriptor = TYPE_BY_DOCS_PATH[app];

  if (!descriptor) {
    return unsupported("unsupported-docs", "Google Link", "Unsupported docs.google.com link.", rawUrl);
  }

  const dIndex = parts.indexOf("d");
  const id = dIndex >= 0 ? parts[dIndex + 1] : null;

  if (!id) {
    return {
      ...descriptor,
      id: null,
      supported: false,
      reason: descriptor.reason || "Could not find a file ID in this Google link.",
      originalUrl: rawUrl,
      canonicalUrl: url.href
    };
  }

  return {
    ...descriptor,
    id,
    originalUrl: rawUrl,
    canonicalUrl: `https://docs.google.com/${app}/d/${id}/edit`
  };
}

function classifyDriveUrl(url, rawUrl) {
  const parts = url.pathname.split("/").filter(Boolean);

  const folderIndex = parts.indexOf("folders");
  if (folderIndex >= 0) {
    return {
      kind: "drive-folder",
      typeLabel: "Drive Folder",
      supported: false,
      reason: "Folders are not downloaded directly.",
      id: parts[folderIndex + 1] || null,
      originalUrl: rawUrl,
      canonicalUrl: url.href
    };
  }

  const fileIndex = parts.indexOf("file");
  const dIndex = parts.indexOf("d");
  let id = null;

  if (fileIndex >= 0 && dIndex > fileIndex) {
    id = parts[dIndex + 1] || null;
  }

  if (!id) {
    id = url.searchParams.get("id");
  }

  if (!id) {
    return unsupported("drive", "Drive Link", "Could not find a Drive file ID.", rawUrl, url.href);
  }

  return {
    kind: "drive-file",
    typeLabel: "Drive File",
    supported: true,
    id,
    originalUrl: rawUrl,
    canonicalUrl: `https://drive.google.com/file/d/${id}/view`
  };
}

function unsupported(kind, typeLabel, reason, originalUrl, canonicalUrl = originalUrl) {
  return {
    kind,
    typeLabel,
    supported: false,
    reason,
    id: null,
    originalUrl,
    canonicalUrl
  };
}

function mergeText(a = "", b = "") {
  const values = uniqueList([a, b].filter(Boolean));
  return values.join(" | ");
}

function uniqueList(values) {
  return [...new Set(values.filter(Boolean))];
}

function choosePostTimeText(existing, file) {
  if (Number(file.postTimeSort || 0) > Number(existing.postTimeSort || 0)) {
    return file.postTimeText || existing.postTimeText || "";
  }

  return existing.postTimeText || file.postTimeText || "";
}
