import { classifyGoogleUrl, dedupeDetectedFiles } from "./lib/urlParser.js";
import { getDownloadInfo } from "./lib/downloadUrls.js";
import { cleanCandidateFileTitle, getKnownExtension, inferExtensionFromCandidateText } from "./lib/fileTitle.js";
import { ensureExtension, sanitizePathSegment } from "./lib/filename.js";
import { extractPostTimeText, parsePostTimeText, sortFilesByPostTimeDesc } from "./lib/postTime.js";

const els = {
  pageTitle: document.querySelector("#pageTitle"),
  scanBtn: document.querySelector("#scanBtn"),
  downloadSelectedBtn: document.querySelector("#downloadSelectedBtn"),
  downloadAllBtn: document.querySelector("#downloadAllBtn"),
  clearBtn: document.querySelector("#clearBtn"),
  searchInput: document.querySelector("#searchInput"),
  selectAllInput: document.querySelector("#selectAllInput"),
  status: document.querySelector("#status"),
  counts: document.querySelector("#counts"),
  fileList: document.querySelector("#fileList"),
  unsupportedList: document.querySelector("#unsupportedList")
};

const MAX_NAVIGATION_PAGES = 4;
const MAX_DETAIL_PAGES = 80;

let files = [];
let unsupportedItems = [];
let activeTab = null;
let pageTitle = "Classroom Page";
let isBusy = false;
let pendingServerFilenameRequest = null;

chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  if (!pendingServerFilenameRequest) {
    return;
  }

  const request = pendingServerFilenameRequest;
  pendingServerFilenameRequest = null;

  const suggestedName = getBasename(item.filename) || request.fallbackFilename;
  const cleanedSuggestedName = sanitizePathSegment(
    cleanCandidateFileTitle(suggestedName) || suggestedName,
    request.fallbackFilename
  );
  const extension = getKnownExtension(cleanedSuggestedName) || getKnownExtension(request.fallbackFilename);
  const filename = ensureExtension(cleanedSuggestedName, extension);

  suggest({
    filename: `${request.folder}/${filename}`,
    conflictAction: "uniquify"
  });
});

init();

async function init() {
  bindEvents();
  await refreshActiveTab();
  render();
}

function bindEvents() {
  els.scanBtn.addEventListener("click", scanPage);
  els.downloadSelectedBtn.addEventListener("click", () => downloadFiles(getSelectedFiles()));
  els.downloadAllBtn.addEventListener("click", () => downloadFiles(files));
  els.clearBtn.addEventListener("click", clearResults);
  els.searchInput.addEventListener("input", render);
  els.selectAllInput.addEventListener("change", toggleVisibleSelection);

  els.fileList.addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;

    const file = files.find((item) => item.id === button.dataset.id);
    if (!file) return;

    if (button.dataset.action === "download") {
      await downloadFiles([file]);
    }

    if (button.dataset.action === "open") {
      chrome.tabs.create({ url: file.originalUrl });
    }
  });

  els.fileList.addEventListener("change", (event) => {
    const checkbox = event.target.closest('input[type="checkbox"][data-id]');
    if (!checkbox) return;

    const file = files.find((item) => item.id === checkbox.dataset.id);
    if (!file) return;

    file.selected = checkbox.checked;
    renderButtons();
  });
}

async function refreshActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab || null;

  if (!activeTab?.url) {
    setPageTitle("No active tab");
    return;
  }

  if (!isClassroomUrl(activeTab.url)) {
    setPageTitle("Open Google Classroom");
    setStatus("Open a Google Classroom page, then scan.", "error");
    return;
  }

  setPageTitle(activeTab.title || "Google Classroom");
  setStatus("Ready.");
}

async function scanPage() {
  await refreshActiveTab();

  if (!activeTab?.id || !isClassroomUrl(activeTab.url || "")) {
    setStatus("Open a Google Classroom page before scanning.", "error");
    return;
  }

  setBusy(true);
  setStatus("Scanning Classroom page and hidden item details...");

  try {
    const allFiles = [];
    const allUnsupported = [];
    const warnings = [];
    const visitedClassroomUrls = new Set([normalizeClassroomUrl(activeTab.url || "")]);
    const detailLinks = [];

    const scan = await runScraperInTab(activeTab.id, { maxPasses: 18, waitMs: 450 });

    pageTitle = scan.pageTitle || activeTab.title || "Classroom Page";
    setPageTitle(pageTitle);

    addParsedScan(scan, pageTitle, allFiles, allUnsupported, detailLinks, warnings);

    const navigationLinks = uniqueClassroomLinks(scan.navigationLinks || [])
      .filter((link) => !visitedClassroomUrls.has(normalizeClassroomUrl(link.href)))
      .slice(0, MAX_NAVIGATION_PAGES);

    for (const [index, link] of navigationLinks.entries()) {
      visitedClassroomUrls.add(normalizeClassroomUrl(link.href));
      setStatus(`Scanning Classroom section ${index + 1}/${navigationLinks.length}: ${shortLabel(link.label || link.href)}`);

      try {
        const sectionScan = await scanClassroomUrlInTemporaryTab(link.href, {
          maxPasses: 16,
          waitMs: 450
        });
        addParsedScan(sectionScan, link.label || sectionScan.pageTitle, allFiles, allUnsupported, detailLinks, warnings);
      } catch (error) {
        warnings.push(`Could not scan section: ${messageFromError(error)}`);
      }
    }

    const detailQueue = uniqueClassroomLinks(detailLinks)
      .filter((link) => !visitedClassroomUrls.has(normalizeClassroomUrl(link.href)))
      .slice(0, MAX_DETAIL_PAGES);

    for (const [index, link] of detailQueue.entries()) {
      visitedClassroomUrls.add(normalizeClassroomUrl(link.href));
      setStatus(`Opening item ${index + 1}/${detailQueue.length}: ${shortLabel(link.label || link.sourceText || link.href)}`);

      try {
        const detailScan = await scanClassroomUrlInTemporaryTab(link.href, {
          maxPasses: 10,
          waitMs: 400
        });
        addParsedScan(detailScan, link.label || detailScan.pageTitle, allFiles, allUnsupported, detailLinks, warnings);
      } catch (error) {
        warnings.push(`Could not scan item: ${messageFromError(error)}`);
      }
    }

    setStatus("Checking clickable collapsed Classroom cards in a temporary tab...");
    try {
      const crawl = await crawlClickableItemsInTemporaryTab(activeTab.url, {
        maxItems: 40,
        waitMs: 450,
        primePasses: 16,
        detailPasses: 8,
        detailWaitMs: 350
      }, {
        foreground: true,
        returnTabId: activeTab.id
      });

      for (const crawled of crawl.scans || []) {
        addParsedScan(crawled.scan, crawled.triggerLabel || crawled.scan?.pageTitle, allFiles, allUnsupported, detailLinks, warnings);
      }

      if (crawl.warnings?.length) {
        warnings.push(...crawl.warnings);
      }
    } catch (error) {
      warnings.push(`Clickable-card crawl skipped: ${messageFromError(error)}`);
    }

    files = sortFilesByPostTimeDesc(
      dedupeDetectedFiles(allFiles).map((file) => ({
        ...file,
        selected: false,
        status: "ready",
        statusClass: ""
      }))
    );
    unsupportedItems = dedupeUnsupported(allUnsupported);

    const limitText = detailLinks.length > MAX_DETAIL_PAGES ? ` Scanned first ${MAX_DETAIL_PAGES} item pages.` : "";
    const warningText = warnings.length ? ` ${warnings.slice(0, 3).join(" ")}` : "";
    setStatus(
      `Scan complete. Found ${files.length} downloadable file${files.length === 1 ? "" : "s"}.${limitText}${warningText}`,
      files.length ? "success" : ""
    );
  } catch (error) {
    setStatus(error instanceof Error ? error.message : String(error), "error");
  } finally {
    setBusy(false);
    render();
  }
}

function addParsedScan(scan, sourceFallback, allFiles, allUnsupported, detailLinks, warnings) {
  const parsed = parseCandidates(scan.candidates || [], sourceFallback);
  allFiles.push(...parsed.files);
  allUnsupported.push(...parsed.unsupported);
  detailLinks.push(...(scan.detailLinks || []));

  if (scan.warnings?.length) {
    warnings.push(...scan.warnings);
  }
}

function parseCandidates(candidates, sourceFallback = "") {
  const detected = [];
  const unsupported = [];

  for (const candidate of candidates) {
    const classification = classifyGoogleUrl(candidate.href);
    const label = chooseCandidateTitle(candidate, classification);

    if (classification.supported && classification.id) {
      const postTime = parsePostTimeText(
        candidate.postTimeText || extractPostTimeText(candidate.sourceText || sourceFallback)
      );
      const rawCandidateTitle = [
        candidate.text,
        candidate.ariaLabel,
        candidate.title,
        candidate.imageAlt
      ].join(" ");

      detected.push({
        id: `${classification.kind}:${classification.id}`,
        fileId: classification.id,
        kind: classification.kind,
        typeLabel: classification.typeLabel,
        title: label,
        sourceText: trimSource(candidate.sourceText || sourceFallback, label),
        postTimeText: postTime.text,
        postTimeSort: postTime.sortValue,
        inferredExtension: inferExtensionFromCandidateText(rawCandidateTitle),
        originalUrl: classification.canonicalUrl || candidate.href,
        originalUrls: [classification.canonicalUrl || candidate.href]
      });
      continue;
    }

    if (isRelevantUnsupported(classification)) {
      unsupported.push({
        title: label,
        typeLabel: classification.typeLabel,
        reason: classification.reason,
        url: classification.canonicalUrl || candidate.href
      });
    }
  }

  return { files: detected, unsupported };
}

async function runScraperInTab(tabId, options = {}) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content/scraper.js"]
  });

  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    func: async (scanOptions) => {
      if (!window.__classroomScrapeDownloaderScan) {
        throw new Error("Classroom scraper did not load.");
      }
      return window.__classroomScrapeDownloaderScan(scanOptions);
    },
    args: [options]
  });

  if (!result?.result) {
    throw new Error("No scan result returned.");
  }

  return result.result;
}

async function scanClassroomUrlInTemporaryTab(url, options = {}) {
  let tab = null;

  try {
    tab = await chrome.tabs.create({ url, active: false });
    await waitForTabComplete(tab.id);
    await wait(900);
    return await runScraperInTab(tab.id, options);
  } finally {
    if (tab?.id) {
      try {
        await chrome.tabs.remove(tab.id);
      } catch {
        // The user or browser may have already closed the temporary tab.
      }
    }
  }
}

async function crawlClickableItemsInTemporaryTab(url, options = {}, tabOptions = {}) {
  let tab = null;

  try {
    tab = await chrome.tabs.create({ url, active: Boolean(tabOptions.foreground) });
    await waitForTabComplete(tab.id);
    await wait(1100);

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content/scraper.js"]
    });

    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: async (crawlOptions) => {
        if (!window.__classroomScrapeDownloaderCrawlCards) {
          throw new Error("Classroom card crawler did not load.");
        }
        return window.__classroomScrapeDownloaderCrawlCards(crawlOptions);
      },
      args: [options]
    });

    return result?.result || { scans: [], warnings: ["No crawl result returned."] };
  } finally {
    if (tab?.id) {
      try {
        await chrome.tabs.remove(tab.id);
      } catch {
        // The user or browser may have already closed the temporary tab.
      }
    }

    if (tabOptions.returnTabId) {
      try {
        await chrome.tabs.update(tabOptions.returnTabId, { active: true });
      } catch {
        // The original tab may no longer exist.
      }
    }
  }
}

function waitForTabComplete(tabId) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error("Timed out waiting for Classroom page to load."));
    }, 30000);

    const finish = () => {
      clearTimeout(timeout);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    };

    const listener = (updatedTabId, changeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === "complete") {
        finish();
      }
    };

    chrome.tabs.onUpdated.addListener(listener);

    chrome.tabs.get(tabId, (tab) => {
      if (chrome.runtime.lastError) return;
      if (tab?.status === "complete") {
        finish();
      }
    });
  });
}

function chooseCandidateTitle(candidate, classification) {
  const pieces = [
    candidate.text,
    candidate.ariaLabel,
    candidate.title,
    candidate.imageAlt
  ].map((piece) => cleanCandidateFileTitle(cleanText(piece)));

  const label = pieces.find((piece) => isUsefulTitle(piece));
  if (label) return label;

  return `${classification.typeLabel || "File"} ${String(classification.id || "").slice(0, 8)}`.trim();
}

function isUsefulTitle(text) {
  if (!text) return false;
  if (/^https?:\/\//i.test(text)) return false;
  if (/^(open|attachment|preview|google drive|drive)$/i.test(text)) return false;
  return text.length >= 2;
}

function trimSource(sourceText, title) {
  const source = cleanText(sourceText);
  if (!source || source === title) return "";

  const withoutDuplicateTitle = source.replace(title, "").trim();
  const value = withoutDuplicateTitle || source;
  return value.length > 180 ? `${value.slice(0, 177).trim()}...` : value;
}

async function downloadFiles(targetFiles) {
  const queue = targetFiles.filter(Boolean);
  if (!queue.length || isBusy) return;

  setBusy(true);
  setStatus(`Downloading ${queue.length} file${queue.length === 1 ? "" : "s"}...`);

  for (const file of queue) {
    await downloadSingleFile(file);
    render();
    await wait(650);
  }

  setBusy(false);
  setStatus("Download queue finished.", "success");
  render();
}

async function downloadSingleFile(file) {
  try {
    file.status = "downloading";
    file.statusClass = "";
    render();

    const downloadInfo = getDownloadInfo(file);
    const folder = sanitizePathSegment(pageTitle || "Classroom Page", "Classroom Page");
    const baseName = sanitizePathSegment(file.title || file.fileId, file.fileId);
    const downloadFolder = `Classroom Scrape Downloader/${folder}`;
    const fallbackExtension = downloadInfo.extension || file.inferredExtension || getKnownExtension(baseName);
    const filename = ensureExtension(baseName, fallbackExtension);
    const downloadId = downloadInfo.useServerFilename
      ? await startDownloadWithServerFilename(downloadInfo.url, downloadFolder, filename)
      : await startDownload(downloadInfo.url, `${downloadFolder}/${filename}`);
    const item = await waitForDownload(downloadId);

    if (item.state === "interrupted") {
      throw new Error(item.error || "Download interrupted.");
    }

    if (isHtmlDownload(item)) {
      await removeDownloadedFile(downloadId);
      file.status = "manual download required";
      file.statusClass = "manual";
      file.manualUrl = file.originalUrl || downloadInfo.url;
      return;
    }

    file.status = "complete";
    file.statusClass = "complete";
  } catch (error) {
    file.status = error instanceof Error ? error.message : String(error);
    file.statusClass = "failed";
    file.manualUrl = file.originalUrl;
  }
}

function startDownload(url, filename) {
  return new Promise((resolve, reject) => {
    chrome.downloads.download(
      {
        url,
        filename,
        conflictAction: "uniquify",
        saveAs: false
      },
      (downloadId) => {
        const error = chrome.runtime.lastError;
        if (error) {
          reject(new Error(error.message));
          return;
        }

        if (!downloadId && downloadId !== 0) {
          reject(new Error("Chrome did not return a download ID."));
          return;
        }

        resolve(downloadId);
      }
    );
  });
}

function startDownloadWithServerFilename(url, folder, fallbackFilename) {
  return new Promise((resolve, reject) => {
    pendingServerFilenameRequest = {
      folder,
      fallbackFilename
    };

    chrome.downloads.download(
      {
        url,
        conflictAction: "uniquify",
        saveAs: false
      },
      (downloadId) => {
        const error = chrome.runtime.lastError;
        if (error) {
          pendingServerFilenameRequest = null;
          reject(new Error(error.message));
          return;
        }

        if (!downloadId && downloadId !== 0) {
          pendingServerFilenameRequest = null;
          reject(new Error("Chrome did not return a download ID."));
          return;
        }

        resolve(downloadId);
      }
    );
  });
}

function waitForDownload(downloadId) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      chrome.downloads.onChanged.removeListener(listener);
      reject(new Error("Download timed out."));
    }, 180000);

    const finish = async () => {
      clearTimeout(timeout);
      chrome.downloads.onChanged.removeListener(listener);
      const items = await searchDownloads({ id: downloadId });
      resolve(items[0] || { id: downloadId, state: "complete" });
    };

    const listener = (delta) => {
      if (delta.id !== downloadId || !delta.state?.current) return;

      if (delta.state.current === "complete" || delta.state.current === "interrupted") {
        finish();
      }
    };

    chrome.downloads.onChanged.addListener(listener);

    searchDownloads({ id: downloadId })
      .then((items) => {
        const item = items[0];
        if (item?.state === "complete" || item?.state === "interrupted") {
          finish();
        }
      })
      .catch(() => {});
  });
}

function searchDownloads(query) {
  return new Promise((resolve, reject) => {
    chrome.downloads.search(query, (items) => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
        return;
      }
      resolve(items || []);
    });
  });
}

function removeDownloadedFile(downloadId) {
  return new Promise((resolve) => {
    chrome.downloads.removeFile(downloadId, () => {
      chrome.downloads.erase({ id: downloadId }, () => resolve());
    });
  });
}

function isHtmlDownload(item) {
  const mime = String(item.mime || "").toLowerCase();
  const filename = String(item.filename || "").toLowerCase();
  return mime.includes("text/html") || filename.endsWith(".html") || filename.endsWith(".htm");
}

function toggleVisibleSelection() {
  const visibleIds = new Set(getVisibleFiles().map((file) => file.id));
  for (const file of files) {
    if (visibleIds.has(file.id)) {
      file.selected = els.selectAllInput.checked;
    }
  }
  render();
}

function clearResults() {
  files = [];
  unsupportedItems = [];
  els.searchInput.value = "";
  setStatus("Cleared.");
  render();
}

function getSelectedFiles() {
  return files.filter((file) => file.selected);
}

function getVisibleFiles() {
  const query = cleanText(els.searchInput.value).toLowerCase();
  if (!query) return files;

  return files.filter((file) => {
    return [file.title, file.typeLabel, file.sourceText, file.postTimeText]
      .filter(Boolean)
      .some((value) => value.toLowerCase().includes(query));
  });
}

function render() {
  renderFiles();
  renderUnsupported();
  renderButtons();
}

function renderFiles() {
  const visibleFiles = getVisibleFiles();
  els.fileList.replaceChildren();

  if (!files.length) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = "No files scanned yet.";
    els.fileList.append(empty);
    els.counts.textContent = "";
    return;
  }

  els.counts.textContent = `${visibleFiles.length} shown, ${files.length} total, ${getSelectedFiles().length} selected`;

  for (const file of visibleFiles) {
    els.fileList.append(createFileRow(file));
  }
}

function createFileRow(file) {
  const row = document.createElement("article");
  row.className = "file-row";

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.dataset.id = file.id;
  checkbox.checked = Boolean(file.selected);
  checkbox.disabled = isBusy;
  checkbox.setAttribute("aria-label", `Select ${file.title}`);

  const main = document.createElement("div");
  main.className = "file-main";

  const titleLine = document.createElement("div");
  titleLine.className = "file-title-line";

  const title = document.createElement("p");
  title.className = "file-title";
  title.textContent = file.title;

  const badge = document.createElement("span");
  badge.className = "badge";
  badge.textContent = file.typeLabel;

  titleLine.append(title, badge);

  const source = document.createElement("p");
  source.className = "file-source";
  source.textContent = file.sourceText || file.originalUrl;

  const meta = document.createElement("p");
  meta.className = "file-meta";
  meta.textContent = file.postTimeText ? `Post: ${file.postTimeText}` : "Post: unknown";

  const status = document.createElement("p");
  status.className = `file-status ${file.statusClass || ""}`.trim();
  status.textContent = `Status: ${file.status || "ready"}`;

  const actions = document.createElement("div");
  actions.className = "row-actions";

  const downloadButton = document.createElement("button");
  downloadButton.type = "button";
  downloadButton.dataset.action = "download";
  downloadButton.dataset.id = file.id;
  downloadButton.textContent = "Download";
  downloadButton.disabled = isBusy;

  const openButton = document.createElement("button");
  openButton.type = "button";
  openButton.dataset.action = "open";
  openButton.dataset.id = file.id;
  openButton.textContent = file.statusClass === "manual" ? "Open Manually" : "Open";

  actions.append(downloadButton, openButton);
  main.append(titleLine, meta, source, status, actions);
  row.append(checkbox, main);

  return row;
}

function renderUnsupported() {
  els.unsupportedList.replaceChildren();

  if (!unsupportedItems.length) return;

  const title = document.createElement("p");
  title.textContent = `${unsupportedItems.length} unsupported Google link${unsupportedItems.length === 1 ? "" : "s"} found.`;

  const list = document.createElement("ul");
  for (const item of unsupportedItems.slice(0, 8)) {
    const row = document.createElement("li");
    row.textContent = `${item.typeLabel}: ${item.title || item.reason}`;
    list.append(row);
  }

  els.unsupportedList.append(title, list);
}

function renderButtons() {
  const selectedCount = getSelectedFiles().length;
  const visibleFiles = getVisibleFiles();

  els.scanBtn.disabled = isBusy;
  els.downloadSelectedBtn.disabled = isBusy || selectedCount === 0;
  els.downloadAllBtn.disabled = isBusy || files.length === 0;
  els.clearBtn.disabled = isBusy || (files.length === 0 && unsupportedItems.length === 0);
  els.selectAllInput.disabled = isBusy || visibleFiles.length === 0;
  els.selectAllInput.checked = visibleFiles.length > 0 && visibleFiles.every((file) => file.selected);
  els.selectAllInput.indeterminate =
    visibleFiles.some((file) => file.selected) && !els.selectAllInput.checked;
}

function setBusy(value) {
  isBusy = value;
  renderButtons();
}

function setPageTitle(value) {
  pageTitle = value || "Classroom Page";
  els.pageTitle.textContent = pageTitle;
}

function setStatus(message, tone = "") {
  els.status.textContent = message;
  els.status.className = `status ${tone}`.trim();
}

function isClassroomUrl(url) {
  try {
    return new URL(url).hostname === "classroom.google.com";
  } catch {
    return false;
  }
}

function isRelevantUnsupported(classification) {
  return Boolean(
    classification &&
      classification.kind !== "external" &&
      classification.kind !== "invalid-url"
  );
}

function uniqueClassroomLinks(links) {
  const seen = new Map();

  for (const link of links || []) {
    if (!link?.href || !isClassroomUrl(link.href)) continue;

    const href = normalizeClassroomUrl(link.href);
    if (!href || seen.has(href)) continue;

    seen.set(href, {
      ...link,
      href
    });
  }

  return [...seen.values()];
}

function normalizeClassroomUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    url.hash = "";

    for (const key of [...url.searchParams.keys()]) {
      if (/^(authuser|hl|pli|cjc)$/i.test(key)) {
        url.searchParams.delete(key);
      }
    }

    return url.href;
  } catch {
    return rawUrl || "";
  }
}

function dedupeUnsupported(items) {
  const seen = new Map();

  for (const item of items) {
    const key = item.url || `${item.typeLabel}:${item.title}`;
    if (!seen.has(key)) {
      seen.set(key, item);
    }
  }

  return [...seen.values()];
}

function shortLabel(value) {
  const label = cleanText(value);
  if (!label) return "Classroom item";
  return label.length > 70 ? `${label.slice(0, 67).trim()}...` : label;
}

function messageFromError(error) {
  return error instanceof Error ? error.message : String(error);
}

function getBasename(value) {
  return String(value || "").split(/[\\/]/).pop() || "";
}

function cleanText(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim();
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
