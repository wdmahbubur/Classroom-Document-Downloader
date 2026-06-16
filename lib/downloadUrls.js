export const EXPORTS = {
  "google-doc": {
    extension: "pdf",
    formatLabel: "PDF",
    url: (id) => `https://docs.google.com/document/d/${encodeURIComponent(id)}/export?format=pdf`
  },
  "google-sheet": {
    extension: "xlsx",
    formatLabel: "XLSX",
    url: (id) => `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/export?format=xlsx`
  },
  "google-slide": {
    extension: "pptx",
    formatLabel: "PPTX",
    url: (id) => `https://docs.google.com/presentation/d/${encodeURIComponent(id)}/export/pptx`
  },
  "google-drawing": {
    extension: "pdf",
    formatLabel: "PDF",
    url: (id) => `https://docs.google.com/drawings/d/${encodeURIComponent(id)}/export/pdf`
  },
  "drive-file": {
    extension: "",
    formatLabel: "Original",
    useServerFilename: true,
    url: (id) => `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`
  }
};

export function getDownloadInfo(file) {
  if (!file || !file.fileId) {
    throw new Error("Missing file ID.");
  }

  const exportInfo = EXPORTS[file.kind];
  if (!exportInfo) {
    throw new Error(`Unsupported file type: ${file.kind || "unknown"}.`);
  }

  return {
    url: exportInfo.url(file.fileId),
    extension: exportInfo.extension,
    formatLabel: exportInfo.formatLabel,
    useServerFilename: Boolean(exportInfo.useServerFilename)
  };
}
