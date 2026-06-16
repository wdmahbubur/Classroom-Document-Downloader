const MONTH_INDEX = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11
};

const MONTH_PATTERN = Object.keys(MONTH_INDEX).join("|");

export function parsePostTimeText(value, options = {}) {
  const text = cleanText(value);
  if (!text) {
    return emptyPostTime();
  }

  const baseYear = Number(options.baseYear || new Date().getFullYear());
  const cleaned = text.replace(/\(edited[^)]*\)/gi, " ").replace(/\s+/g, " ").trim();
  const monthDate = parseMonthDate(cleaned, baseYear);

  if (monthDate) {
    return monthDate;
  }

  const relativeDate = parseRelativeDate(cleaned, options.now || new Date());
  if (relativeDate) {
    return relativeDate;
  }

  return {
    text,
    sortValue: 0
  };
}

export function extractPostTimeText(value) {
  const text = cleanText(value);
  if (!text) return "";

  const monthRegex = new RegExp(`\\b(${MONTH_PATTERN})\\.?\\s+\\d{1,2}(?:,\\s*\\d{4})?(?:\\s+at\\s+\\d{1,2}:\\d{2}\\s*(?:AM|PM)?)?`, "i");
  const monthMatch = text.match(monthRegex);
  if (monthMatch) {
    return normalizeDateText(monthMatch[0]);
  }

  const relativeMatch = text.match(/\b(today|yesterday)(?:\s+at\s+\d{1,2}:\d{2}\s*(?:AM|PM)?)?/i);
  if (relativeMatch) {
    return normalizeDateText(relativeMatch[0]);
  }

  return "";
}

export function sortFilesByPostTimeDesc(files) {
  return [...files].sort((a, b) => {
    const timeDelta = Number(b.postTimeSort || 0) - Number(a.postTimeSort || 0);
    if (timeDelta !== 0) return timeDelta;

    return String(a.title || "").localeCompare(String(b.title || ""));
  });
}

function parseMonthDate(text, baseYear) {
  const regex = new RegExp(`\\b(${MONTH_PATTERN})\\.?\\s+(\\d{1,2})(?:,\\s*(\\d{4}))?(?:\\s+at\\s+(\\d{1,2}):(\\d{2})\\s*(AM|PM)?)?`, "i");
  const match = text.match(regex);
  if (!match) return null;

  const month = MONTH_INDEX[match[1].toLowerCase().replace(".", "")];
  const day = Number(match[2]);
  const year = Number(match[3] || baseYear);
  const time = to24Hour(match[4], match[5], match[6]);
  const date = new Date(year, month, day, time.hour, time.minute, 0, 0);

  return {
    text: normalizeDateText(match[0]),
    sortValue: date.getTime()
  };
}

function parseRelativeDate(text, now) {
  const match = text.match(/\b(today|yesterday)(?:\s+at\s+(\d{1,2}):(\d{2})\s*(AM|PM)?)?/i);
  if (!match) return null;

  const date = new Date(now);
  if (/yesterday/i.test(match[1])) {
    date.setDate(date.getDate() - 1);
  }

  const time = to24Hour(match[2], match[3], match[4]);
  date.setHours(time.hour, time.minute, 0, 0);

  return {
    text: normalizeDateText(match[0]),
    sortValue: date.getTime()
  };
}

function to24Hour(hourValue, minuteValue, period) {
  let hour = Number(hourValue || 0);
  const minute = Number(minuteValue || 0);

  if (period) {
    const upperPeriod = period.toUpperCase();
    if (upperPeriod === "PM" && hour < 12) hour += 12;
    if (upperPeriod === "AM" && hour === 12) hour = 0;
  }

  return { hour, minute };
}

function normalizeDateText(value) {
  return cleanText(value).replace(/\s+at\s+/i, " ");
}

function emptyPostTime() {
  return {
    text: "",
    sortValue: 0
  };
}

function cleanText(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim();
}
