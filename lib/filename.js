const RESERVED_WINDOWS_NAMES = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  "COM1",
  "COM2",
  "COM3",
  "COM4",
  "COM5",
  "COM6",
  "COM7",
  "COM8",
  "COM9",
  "LPT1",
  "LPT2",
  "LPT3",
  "LPT4",
  "LPT5",
  "LPT6",
  "LPT7",
  "LPT8",
  "LPT9"
]);

export function sanitizePathSegment(value, fallback = "untitled") {
  const cleaned = String(value || "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[<>:"/\\|?*]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "");

  let result = cleaned || fallback;

  if (RESERVED_WINDOWS_NAMES.has(result.toUpperCase())) {
    result = `${result}-file`;
  }

  if (result.length > 120) {
    result = result.slice(0, 120).trim().replace(/[. ]+$/g, "") || fallback;
  }

  return result;
}

export function ensureExtension(filename, extension) {
  const safeName = sanitizePathSegment(filename);
  const cleanExtension = String(extension || "").replace(/^\./, "").trim();

  if (!cleanExtension) return safeName;

  const lowerName = safeName.toLowerCase();
  const lowerExtension = `.${cleanExtension.toLowerCase()}`;

  if (lowerName.endsWith(lowerExtension)) {
    return safeName;
  }

  return `${safeName}.${cleanExtension}`;
}
