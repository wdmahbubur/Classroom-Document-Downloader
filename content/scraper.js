(function registerClassroomScraper() {
  const SCRAPER_NAME = "__classroomScrapeDownloaderScan";
  const CRAWLER_NAME = "__classroomScrapeDownloaderCrawlCards";
  const SAFE_EXPANDER_RE = /\b(show more|view more|see more|expand|more materials|more attachments)\b/i;
  const DANGEROUS_ACTION_RE = /\b(turn in|submit|delete|remove|unenroll|archive|restore|mark as done|hand in|unsubmit|discard)\b/i;
  const GOOGLE_RESOURCE_RE = /https%3A%2F%2F(?:drive|docs)\.google\.com%2F|https:\/\/(?:drive|docs)\.google\.com\//i;
  const CLASSROOM_HOST = "classroom.google.com";
  const CLASSROOM_ITEM_TEXT_RE = /\b(posted a new|new material|new assignment|assignment|material|question|lecture|classwork)\b/i;
  const MONTH_PATTERN = "jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december";

  window[SCRAPER_NAME] = async function scanClassroomPage(options = {}) {
    const originalX = window.scrollX;
    const originalY = window.scrollY;
    const waitMs = Number(options.waitMs || 450);
    const maxPasses = Number(options.maxPasses || 16);
    const clickedExpanders = new WeakSet();
    const candidates = new Map();
    const detailLinks = new Map();
    const navigationLinks = new Map();
    const warnings = [];

    let lastHeight = 0;
    let stagnantPasses = 0;

    const observer = new MutationObserver(() => collectEverything(candidates, detailLinks, navigationLinks));
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true
    });

    try {
      collectEverything(candidates, detailLinks, navigationLinks, true);

      for (let pass = 0; pass < maxPasses; pass += 1) {
        await clickSafeExpanders(clickedExpanders);
        collectEverything(candidates, detailLinks, navigationLinks);

        window.scrollTo({ top: getScrollHeight(), behavior: "auto" });
        await wait(waitMs);
        collectEverything(candidates, detailLinks, navigationLinks);

        const height = getScrollHeight();
        if (height <= lastHeight + 8) {
          stagnantPasses += 1;
        } else {
          stagnantPasses = 0;
          lastHeight = height;
        }

        if (stagnantPasses >= 2) break;
      }
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : String(error));
    } finally {
      observer.disconnect();
      window.scrollTo({ top: originalY, left: originalX, behavior: "auto" });
    }

    collectEverything(candidates, detailLinks, navigationLinks, true);

    return {
      pageTitle: getPageTitle(),
      pageUrl: location.href,
      scannedAt: new Date().toISOString(),
      candidates: [...candidates.values()],
      detailLinks: [...detailLinks.values()],
      navigationLinks: [...navigationLinks.values()],
      warnings
    };
  };

  window[CRAWLER_NAME] = async function crawlClickableCards(options = {}) {
    const maxItems = Number(options.maxItems || 35);
    const waitMs = Number(options.waitMs || 500);
    const visitedState = {
      keys: new Set(),
      fingerprints: new Set(),
      detailUrls: new Set()
    };
    const scans = [];
    const warnings = [];
    const startUrl = location.href;

    try {
      await window[SCRAPER_NAME]({ maxPasses: Number(options.primePasses || 14), waitMs });

      for (let index = 0; index < maxItems; index += 1) {
        const nextCard = findNextClickableCard(visitedState);
        if (!nextCard) break;

        const { element: card, label: triggerLabel, key: triggerKey, fingerprint } = nextCard;
        visitedState.keys.add(triggerKey);
        visitedState.fingerprints.add(fingerprint);

        try {
          const beforeUrl = location.href;
          const beforeUrlKey = stripVolatileUrlParts(beforeUrl);
          card.scrollIntoView({ block: "center", behavior: "auto" });
          await wait(220);
          clickElement(card);
          await waitForPossibleNavigation(beforeUrl, waitMs);

          const currentUrlKey = stripVolatileUrlParts(location.href);
          if (currentUrlKey !== beforeUrlKey) {
            if (visitedState.detailUrls.has(currentUrlKey)) {
              warnings.push(`Skipped repeated Classroom item: ${triggerLabel}`);
              await returnToPreviousView(beforeUrl);
              await wait(300);
              continue;
            }

            visitedState.detailUrls.add(currentUrlKey);
          }

          const scan = await window[SCRAPER_NAME]({
            maxPasses: Number(options.detailPasses || 8),
            waitMs: Number(options.detailWaitMs || 350)
          });

          scans.push({
            triggerLabel,
            triggerUrl: location.href,
            scan
          });

          await returnToPreviousView(beforeUrl);
          await wait(450);
        } catch (error) {
          warnings.push(`Could not open card "${triggerLabel}": ${error instanceof Error ? error.message : String(error)}`);
          visitedState.fingerprints.add(fingerprint);
          await returnToPreviousView(startUrl);
        }
      }
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : String(error));
    }

    return {
      pageTitle: getPageTitle(),
      pageUrl: location.href,
      scannedAt: new Date().toISOString(),
      scans,
      warnings
    };
  };

  function collectEverything(candidates, detailLinks, navigationLinks, includeEmbedded = false) {
    collectResourceLinks(candidates);
    collectClassroomLinks(detailLinks, navigationLinks);

    if (includeEmbedded) {
      collectEmbeddedUrls(candidates, detailLinks, navigationLinks);
    }
  }

  function collectResourceLinks(candidates) {
    for (const anchor of document.querySelectorAll("a[href]")) {
      const href = absolutize(anchor.getAttribute("href"));
      if (!href || !GOOGLE_RESOURCE_RE.test(href)) continue;

      const text = cleanText(anchor.innerText || anchor.textContent || "");
      const ariaLabel = cleanText(anchor.getAttribute("aria-label") || "");
      const title = cleanText(anchor.getAttribute("title") || "");
      const imageAlt = cleanText(anchor.querySelector("img[alt]")?.getAttribute("alt") || "");
      const sourceText = getNearbyText(anchor);
      const postTimeText = getNearbyPostTimeText(anchor, sourceText);
      const key = href.split("#")[0];

      if (!candidates.has(key)) {
        candidates.set(key, {
          href,
          text,
          ariaLabel,
          title,
          imageAlt,
          sourceText,
          postTimeText
        });
      } else {
        const existing = candidates.get(key);
        existing.text = existing.text || text;
        existing.ariaLabel = existing.ariaLabel || ariaLabel;
        existing.title = existing.title || title;
        existing.imageAlt = existing.imageAlt || imageAlt;
        existing.sourceText = existing.sourceText || sourceText;
        existing.postTimeText = existing.postTimeText || postTimeText;
      }
    }
  }

  function collectClassroomLinks(detailLinks, navigationLinks) {
    const currentCourseId = getCourseId(location.href);
    if (!currentCourseId) return;

    addDerivedClassworkLinks(currentCourseId, navigationLinks);

    for (const anchor of document.querySelectorAll("a[href]")) {
      const href = absolutize(anchor.getAttribute("href"));
      const url = toUrl(href);

      if (!url || url.hostname !== CLASSROOM_HOST) continue;
      if (getCourseId(url.href) !== currentCourseId) continue;

      const label = cleanText(
        [
          anchor.innerText,
          anchor.textContent,
          anchor.getAttribute("aria-label"),
          anchor.getAttribute("title")
        ]
          .filter(Boolean)
          .join(" ")
      );

      const sourceText = getNearbyText(anchor);
      const normalizedHref = stripVolatileUrlParts(url.href);

      if (normalizedHref === stripVolatileUrlParts(location.href)) continue;

      if (isClassroomDetailLink(url, label, sourceText)) {
        addClassroomLink(detailLinks, toDetailHref(normalizedHref), label, sourceText);
        continue;
      }

      if (isClassroomNavigationLink(url, label)) {
        addClassroomLink(navigationLinks, normalizedHref, label || "Classwork", sourceText);
      }
    }
  }

  function addClassroomLink(collection, href, label, sourceText) {
    if (!collection.has(href)) {
      collection.set(href, {
        href,
        label: cleanText(label),
        sourceText: cleanText(sourceText)
      });
    }
  }

  function addDerivedClassworkLinks(courseId, navigationLinks) {
    const base = `${location.origin}/c/${courseId}`;
    addClassroomLink(navigationLinks, `${base}/a/all`, "Classwork", "Derived from current Classroom course");
    addClassroomLink(navigationLinks, `${base}/a/assigned`, "Assigned classwork", "Derived from current Classroom course");
  }

  function collectEmbeddedUrls(candidates, detailLinks, navigationLinks) {
    const currentCourseId = getCourseId(location.href);
    const normalized = normalizeEmbeddedText(document.documentElement.innerHTML || "");
    const resourceUrls = extractUrls(
      normalized,
      /https?:\/\/(?:drive|docs)\.google\.com\/[^\s"'<>\\)]+/gi
    );
    const classroomUrls = extractUrls(
      normalized,
      /https?:\/\/classroom\.google\.com\/c\/[A-Za-z0-9_-]+\/(?:m|a|q|p)\/[A-Za-z0-9_-]+(?:\/details)?(?:\?[^\s"'<>\\)]*)?/gi
    );
    const relativeClassroomUrls = extractUrls(
      normalized,
      /\/c\/[A-Za-z0-9_-]+\/(?:m|a|q|p)\/[A-Za-z0-9_-]+(?:\/details)?(?:\?[^\s"'<>\\)]*)?/gi
    ).map((href) => new URL(href, location.origin).href);

    for (const href of resourceUrls) {
      const cleanHref = cleanExtractedUrl(href);
      const key = cleanHref.split("#")[0];

      if (!candidates.has(key)) {
        candidates.set(key, {
          href: cleanHref,
          text: "Embedded Classroom file",
          ariaLabel: "",
          title: "",
          imageAlt: "",
          sourceText: "Embedded Classroom data",
          postTimeText: extractPostTimeText(document.body?.innerText || "")
        });
      }
    }

    for (const href of [...classroomUrls, ...relativeClassroomUrls]) {
      const cleanHref = cleanExtractedUrl(href);
      const url = toUrl(cleanHref);

      if (!url || url.hostname !== CLASSROOM_HOST) continue;
      if (currentCourseId && getCourseId(url.href) !== currentCourseId) continue;

      const normalizedHref = stripVolatileUrlParts(url.href);
      if (normalizedHref === stripVolatileUrlParts(location.href)) continue;

      if (isClassroomDetailLink(url, "Embedded Classroom item", "")) {
        addClassroomLink(detailLinks, toDetailHref(normalizedHref), "Embedded Classroom item", "Embedded Classroom data");
      } else if (isClassroomNavigationLink(url, "")) {
        addClassroomLink(navigationLinks, normalizedHref, "Embedded Classroom section", "Embedded Classroom data");
      }
    }
  }

  async function clickSafeExpanders(clickedExpanders) {
    const controls = document.querySelectorAll(
      'button, [role="button"], div[tabindex], span[tabindex]'
    );

    let clicks = 0;

    for (const control of controls) {
      if (clicks >= 8) break;
      if (clickedExpanders.has(control)) continue;
      if (control.closest("a[href]")) continue;

      const label = cleanText(
        [
          control.getAttribute("aria-label"),
          control.getAttribute("title"),
          control.innerText,
          control.textContent
        ]
          .filter(Boolean)
          .join(" ")
      );

      if (!label) continue;
      if (DANGEROUS_ACTION_RE.test(label)) continue;
      if (!SAFE_EXPANDER_RE.test(label)) continue;
      if (typeof control.click !== "function") continue;

      clickedExpanders.add(control);
      control.click();
      clicks += 1;
      await wait(180);
    }
  }

  function findNextClickableCard(visitedState) {
    const candidates = getClassroomCardCandidates();

    for (const candidate of candidates) {
      if (!isVisible(candidate)) continue;
      if (candidate.closest("nav, aside, header")) continue;

      const label = getClickableLabel(candidate);
      if (!label || label.length < 18 || label.length > 900) continue;
      if (DANGEROUS_ACTION_RE.test(label)) continue;
      if (!isLikelyCollapsedClassroomItem(candidate, label)) continue;

      const fingerprint = getPostFingerprint(label);
      const target = getBestClickTarget(candidate, label);
      const targetKey = getCardKey(target);
      const candidateKey = getCardKey(candidate);

      if (visitedState.fingerprints.has(fingerprint)) continue;
      if (visitedState.keys.has(candidateKey) || visitedState.keys.has(targetKey)) continue;

      return {
        element: target,
        label,
        key: targetKey,
        fingerprint
      };
    }

    return null;
  }

  function getClassroomCardCandidates() {
    const candidates = new Set();
    const selectors = [
      '[role="link"]',
      '[role="button"]',
      'a[href]',
      'button',
      'div[tabindex="0"]',
      'article',
      '[jsaction]',
      '[data-stream-item-id]',
      'main div',
      'main li'
    ];

    for (const element of document.querySelectorAll(selectors.join(","))) {
      candidates.add(element);
    }

    for (const node of getTextNodesMatching(CLASSROOM_ITEM_TEXT_RE)) {
      let current = node.parentElement;
      for (let depth = 0; current && depth < 8; depth += 1) {
        candidates.add(current);
        current = current.parentElement;
      }
    }

    return [...candidates]
      .filter((element) => element instanceof HTMLElement)
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width >= 260 && rect.height >= 36 && rect.height <= 260;
      })
      .sort((a, b) => scoreCardCandidate(a) - scoreCardCandidate(b));
  }

  function getTextNodesMatching(pattern) {
    const matches = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);

    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (pattern.test(node.nodeValue || "")) {
        matches.push(node);
      }
    }

    return matches;
  }

  function isLikelyCollapsedClassroomItem(element, label) {
    const normalized = label.toLowerCase();
    const hasPostText = /\bposted a new (material|assignment|question)\b/i.test(label);
    const hasItemTitle = /\b(lecture|assignment|quiz|mid|classwork|material)\b/i.test(label);
    const hasDate = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/i.test(label);
    const hasTeacherPostShape = hasPostText || (hasItemTitle && hasDate);

    if (!hasTeacherPostShape) return false;
    if (/\b(add comment|class comments|view all|new announcement|upcoming|people|calendar|home)\b/i.test(label) && !hasPostText) {
      return false;
    }

    const rect = element.getBoundingClientRect();
    if (rect.height > 220 && normalized.includes("class comments")) return false;

    return true;
  }

  function getBestClickTarget(card, label) {
    if (isDirectlyClickable(card)) return card;

    const clickables = card.querySelectorAll(
      '[role="link"], [role="button"], a[href], button, div[tabindex="0"], [jsaction]'
    );

    for (const clickable of clickables) {
      const clickableLabel = getClickableLabel(clickable);
      if (DANGEROUS_ACTION_RE.test(clickableLabel)) continue;
      if (/\b(more options|menu|comment|add comment)\b/i.test(clickableLabel)) continue;
      if (CLASSROOM_ITEM_TEXT_RE.test(clickableLabel) || label.includes(clickableLabel)) {
        return clickable;
      }
    }

    return card;
  }

  function isDirectlyClickable(element) {
    return Boolean(
      element.matches?.('[role="link"], [role="button"], a[href], button, div[tabindex="0"]') ||
        element.hasAttribute("jsaction")
    );
  }

  function scoreCardCandidate(element) {
    const rect = element.getBoundingClientRect();
    const label = getClickableLabel(element);
    let score = 0;

    if (/\bposted a new (material|assignment|question)\b/i.test(label)) score -= 60;
    if (element.matches('[role="link"], [role="button"], div[tabindex="0"], a[href]')) score -= 30;
    if (element.hasAttribute("jsaction")) score -= 20;
    if (rect.height >= 48 && rect.height <= 120) score -= 15;
    if (/\badd comment|class comments\b/i.test(label)) score += 25;

    score += Math.abs(rect.height - 72) / 4;
    score += label.length / 300;

    return score;
  }

  function getClickableLabel(element) {
    return cleanText(
      [
        element.getAttribute("aria-label"),
        element.getAttribute("title"),
        element.innerText,
        element.textContent
      ]
        .filter(Boolean)
        .join(" ")
    );
  }

  function getCardKey(element) {
    return getPostFingerprint(getClickableLabel(element));
  }

  function getPostFingerprint(label) {
    const normalized = cleanText(label)
      .toLowerCase()
      .replace(/\b\(edited[^)]*\)/g, " ")
      .replace(/\b\d+\s+class comments?\b/g, " ")
      .replace(/\badd comment\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    const postedMatch = normalized.match(/\bposted a new\s+(material|assignment|question):?\s*(.*)$/);
    if (postedMatch) {
      return stripDateAndChromeNoise(postedMatch[2]).slice(0, 160);
    }

    const titleMatch = normalized.match(/\b((?:lecture|assignment|quiz|mid|classwork|material)\b.{0,120})/);
    if (titleMatch) {
      return stripDateAndChromeNoise(titleMatch[1]).slice(0, 160);
    }

    return stripDateAndChromeNoise(normalized).slice(0, 160);
  }

  function stripDateAndChromeNoise(value) {
    return String(value || "")
      .replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\s+\d{1,2}\b.*$/i, "")
      .replace(/\b\d+\s+class comments?\b.*$/i, "")
      .replace(/\bmore options\b.*$/i, "")
      .replace(/\badd comment\b.*$/i, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function clickElement(element) {
    element.focus?.({ preventScroll: true });

    const rect = element.getBoundingClientRect();
    const clientX = Math.round(rect.left + Math.min(rect.width / 2, 160));
    const clientY = Math.round(rect.top + Math.min(rect.height / 2, 40));
    const eventOptions = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX,
      clientY,
      button: 0,
      buttons: 1
    };

    for (const eventName of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      const EventCtor = eventName.startsWith("pointer") ? PointerEvent : MouseEvent;
      element.dispatchEvent(new EventCtor(eventName, eventOptions));
    }

    element.click?.();
  }

  function isVisible(element) {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return (
      rect.width > 20 &&
      rect.height > 20 &&
      style.visibility !== "hidden" &&
      style.display !== "none" &&
      Number(style.opacity || 1) !== 0
    );
  }

  async function waitForPossibleNavigation(beforeUrl, waitMs) {
    const deadline = Date.now() + Math.max(waitMs * 10, 5000);

    while (Date.now() < deadline) {
      await wait(180);
      if (location.href !== beforeUrl) {
        await wait(1500);
        return;
      }
    }

    await wait(1500);
  }

  async function returnToPreviousView(beforeUrl) {
    if (location.href !== beforeUrl) {
      history.back();
      await waitForUrl(beforeUrl, 7000);
      return;
    }

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await wait(350);
  }

  async function waitForUrl(expectedUrl, timeoutMs) {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      if (location.href === expectedUrl) return;
      await wait(150);
    }
  }

  function getNearbyText(anchor) {
    const candidates = [];
    let current = anchor.parentElement;

    for (let depth = 0; current && depth < 5; depth += 1) {
      const heading = current.querySelector?.('h1, h2, h3, [role="heading"]');
      const headingText = cleanText(heading?.innerText || heading?.textContent || "");
      const bodyText = cleanText(current.innerText || current.textContent || "");

      if (headingText) candidates.push(headingText);
      if (bodyText && bodyText.length <= 900) candidates.push(bodyText);

      current = current.parentElement;
    }

    return candidates
      .sort((a, b) => scoreNearbyText(a) - scoreNearbyText(b))
      .find(Boolean) || "";
  }

  function getNearbyPostTimeText(anchor, sourceText) {
    const fallbackDates = [];
    let current = anchor.parentElement;

    for (let depth = 0; current && depth < 8; depth += 1) {
      const localText = cleanText(current.innerText || current.textContent || "");
      const localDate = extractPostTimeText(localText);

      if (localDate) {
        if (isLikelyClassroomPostContainer(localText)) {
          return localDate;
        }
        fallbackDates.push(localDate);
      }

      current = current.parentElement;
    }

    return extractPostTimeText(sourceText) || fallbackDates[0] || "";
  }

  function isLikelyClassroomPostContainer(text) {
    return /\b(posted a new|class comment|class comments|add comment|edited|turned in|assigned)\b/i.test(text);
  }

  function extractPostTimeText(value) {
    const text = cleanText(value);
    if (!text) return "";

    const monthRegex = new RegExp(`\\b(${MONTH_PATTERN})\\.?\\s+\\d{1,2}(?:,\\s*\\d{4})?(?:\\s+at\\s+\\d{1,2}:\\d{2}\\s*(?:AM|PM)?)?`, "i");
    const monthMatch = text.match(monthRegex);
    if (monthMatch) {
      return cleanText(monthMatch[0]).replace(/\s+at\s+/i, " ");
    }

    const relativeMatch = text.match(/\b(today|yesterday)(?:\s+at\s+\d{1,2}:\d{2}\s*(?:AM|PM)?)?/i);
    if (relativeMatch) {
      return cleanText(relativeMatch[0]).replace(/\s+at\s+/i, " ");
    }

    return "";
  }

  function scoreNearbyText(text) {
    const length = text.length;
    if (length < 12) return 1000 + length;
    if (length > 500) return 900 + length;
    return length;
  }

  function getPageTitle() {
    const heading = document.querySelector('h1, [role="heading"][aria-level="1"]');
    const headingText = cleanText(heading?.innerText || heading?.textContent || "");
    const title = cleanText(document.title.replace(/\s*-\s*Google Classroom\s*$/i, ""));
    return headingText || title || "Classroom Page";
  }

  function isClassroomDetailLink(url, label, sourceText) {
    const parts = url.pathname.split("/").filter(Boolean);
    const cIndex = parts.indexOf("c");
    if (cIndex < 0) return false;

    const afterCourse = parts.slice(cIndex + 2);
    const first = afterCourse[0] || "";
    const second = afterCourse[1] || "";
    const text = `${label || ""} ${sourceText || ""}`;

    if (afterCourse.includes("details")) return true;

    if (["m", "a", "q", "p"].includes(first) && second && !isClassroomListSegment(second)) {
      return true;
    }

    return (
      /\b(posted a new|new material|new assignment|assignment|material|question|lecture|attachment)\b/i.test(text) &&
      ["m", "a", "q", "p"].includes(first) &&
      Boolean(second)
    );
  }

  function toDetailHref(rawUrl) {
    const url = toUrl(rawUrl);
    if (!url || !isClassroomDetailLink(url, "material", "")) return rawUrl;

    const parts = url.pathname.split("/").filter(Boolean);
    if (!parts.includes("details")) {
      url.pathname = `/${parts.join("/")}/details`;
    }

    return stripVolatileUrlParts(url.href);
  }

  function isClassroomNavigationLink(url, label) {
    const parts = url.pathname.split("/").filter(Boolean);
    const cIndex = parts.indexOf("c");
    if (cIndex < 0) return false;

    const afterCourse = parts.slice(cIndex + 2);
    const first = afterCourse[0] || "";
    const second = afterCourse[1] || "";

    if (/\bclasswork\b/i.test(label || "")) return true;

    return (
      first === "a" &&
      (!second || isClassroomListSegment(second) || ["not-turned-in", "assigned", "all"].includes(second))
    );
  }

  function isClassroomListSegment(value) {
    return /^(all|assigned|missing|done|not-turned-in|returned|late|upcoming)$/i.test(value || "");
  }

  function getCourseId(rawUrl) {
    const url = toUrl(rawUrl);
    if (!url || url.hostname !== CLASSROOM_HOST) return "";

    const parts = url.pathname.split("/").filter(Boolean);
    const cIndex = parts.indexOf("c");
    return cIndex >= 0 ? parts[cIndex + 1] || "" : "";
  }

  function stripVolatileUrlParts(rawUrl) {
    const url = toUrl(rawUrl);
    if (!url) return rawUrl;

    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(authuser|hl|pli|cjc)$/i.test(key)) {
        url.searchParams.delete(key);
      }
    }
    return url.href;
  }

  function normalizeEmbeddedText(value) {
    return String(value || "")
      .replace(/\\u003d/gi, "=")
      .replace(/\\u0026/gi, "&")
      .replace(/\\u002f/gi, "/")
      .replace(/\\\//g, "/")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/%3A/gi, ":")
      .replace(/%2F/gi, "/")
      .replace(/%3F/gi, "?")
      .replace(/%3D/gi, "=")
      .replace(/%26/gi, "&");
  }

  function extractUrls(value, pattern) {
    return [...new Set(String(value || "").match(pattern) || [])];
  }

  function cleanExtractedUrl(value) {
    return String(value || "")
      .replace(/[),.;\]]+$/g, "")
      .replace(/\\+$/g, "");
  }

  function absolutize(href) {
    if (!href) return "";

    try {
      return new URL(href, location.href).href;
    } catch {
      return "";
    }
  }

  function toUrl(rawUrl) {
    if (!rawUrl) return null;

    try {
      return new URL(rawUrl, location.href);
    } catch {
      return null;
    }
  }

  function getScrollHeight() {
    return Math.max(
      document.documentElement.scrollHeight,
      document.body?.scrollHeight || 0,
      document.documentElement.offsetHeight,
      document.body?.offsetHeight || 0
    );
  }

  function cleanText(value) {
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
})();
