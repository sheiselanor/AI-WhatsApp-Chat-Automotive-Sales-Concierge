/**
 * booking_parser.js — Deterministic Booking Field Extractor
 * ===========================================================
 * Extracts 5 booking fields from a raw WhatsApp message text WITHOUT
 * using an LLM. Regex-based for reliability and speed. Mirrors the
 * "Parse Booking Details" node logic (2,741 chars in the n8n workflow).
 *
 * Extracted fields:
 *   action          — "book" | "reschedule" | "cancel" | "info"
 *   model           — One of the approved motorcycle models (or null)
 *   requestedDate   — "YYYY-MM-DD" (event weekend only) or null
 *   requestedTime   — "HH:MM" (24-hour) or null
 *   licenseType     — "FULL B" | "B2" | null
 */

'use strict';

// ---------------------------------------------------------------------------
// Approved models
// ---------------------------------------------------------------------------

/**
 * All bookable motorcycle models and their metadata.
 * Add new models here — the parser auto-picks them up.
 */
const MODELS = [
  { name: 'RS 457',        brand: 'Aprilia',    license: 'FULL B', form: 'vespa_aprilia' },
  { name: 'RS 660',        brand: 'Aprilia',    license: 'FULL B', form: 'vespa_aprilia' },
  { name: 'SRGT 200',      brand: 'Aprilia',    license: 'B2',     form: 'vespa_aprilia' },
  { name: 'Vespa GTS 300', brand: 'Vespa',      license: 'FULL B', form: 'vespa_aprilia' },
  { name: 'Sprint 150',    brand: 'Vespa',      license: 'B2',     form: 'vespa_aprilia' },
  { name: 'Tenere 700',    brand: 'Yamaha',     license: 'FULL B', form: 'yamaha' },
  { name: 'MT-09',         brand: 'Yamaha',     license: 'FULL B', form: 'yamaha' },
  { name: 'MT-250',        brand: 'Yamaha',     license: 'B2',     form: 'yamaha' },
  { name: 'TMAX 560',      brand: 'Yamaha',     license: 'FULL B', form: 'yamaha' },
  { name: 'XMAX 250',      brand: 'Yamaha',     license: 'B2',     form: 'yamaha' },
  { name: 'Zontes 368G',   brand: 'Zontes',     license: 'FULL B', form: 'zontes_husqvarna' },
  { name: 'Norden 901',    brand: 'Husqvarna',  license: 'FULL B', form: 'zontes_husqvarna' },
  { name: 'Svartpilen 401',brand: 'Husqvarna',  license: 'FULL B', form: 'zontes_husqvarna' },
  { name: 'Svartpilen 250',brand: 'Husqvarna',  license: 'B2',     form: 'zontes_husqvarna' },
];

// ---------------------------------------------------------------------------
// Valid time slots
// ---------------------------------------------------------------------------

const VALID_TIME_SLOTS = {
  '10am':  '10:00',
  '10:00': '10:00',
  '11am':  '11:00',
  '11:00': '11:00',
  '12pm':  '12:00',
  '12:00': '12:00',
  '2pm':   '14:00',
  '14:00': '14:00',
  '3pm':   '15:00',
  '15:00': '15:00',
  '4pm':   '16:00',
  '16:00': '16:00',
};

// ---------------------------------------------------------------------------
// Action detection
// ---------------------------------------------------------------------------

const ACTION_PATTERNS = {
  cancel:      /\b(cancel|batalkan|batal|取消)\b/i,
  reschedule:  /\b(reschedule|ubah|tukar|改期|改时间)\b/i,
  book:        /\b(book|booking|daftar|test\s*ride|slot|reserve|想要|预约)\b/i,
};

/**
 * Detect the booking action from a message string.
 *
 * @param {string} text
 * @returns {'cancel'|'reschedule'|'book'|'info'}
 */
function detectAction(text) {
  const t = text.toLowerCase();
  if (ACTION_PATTERNS.cancel.test(t))     return 'cancel';
  if (ACTION_PATTERNS.reschedule.test(t)) return 'reschedule';
  if (ACTION_PATTERNS.book.test(t))       return 'book';
  return 'info';
}

// ---------------------------------------------------------------------------
// Model detection
// ---------------------------------------------------------------------------

/**
 * Extract a motorcycle model name from message text.
 * Tries progressively shorter match windows.
 *
 * @param {string} text
 * @returns {{ name: string, brand: string, license: string, form: string }|null}
 */
function detectModel(text) {
  const lower = text.toLowerCase();
  // Sort by name length descending to prefer longer (more specific) matches
  const sorted = [...MODELS].sort((a, b) => b.name.length - a.name.length);
  for (const model of sorted) {
    if (lower.includes(model.name.toLowerCase())) {
      return model;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Date detection
// ---------------------------------------------------------------------------

/**
 * Valid event dates. Update here for future events.
 * Key: 'YYYY-MM-DD', value: human-readable label.
 */
const VALID_EVENT_DATES = {
  // Example event weekend — update dates for each new event
  // '2026-XX-XX': 'Saturday',
  // '2026-XX-XX': 'Sunday',
};

const MONTH_MAP = {
  january: '01', jan: '01',
  february: '02', feb: '02',
  march: '03', mar: '03', mac: '03',
  april: '04', apr: '04',
  may: '05',
  june: '06', jun: '06',
  july: '07', jul: '07',
  august: '08', aug: '08',
  september: '09', sep: '09', sept: '09',
  october: '10', oct: '10',
  november: '11', nov: '11',
  december: '12', dec: '12',
};

/**
 * Extract a date from the message and validate against event dates.
 *
 * @param {string} text
 * @param {string[]} validDates  Array of 'YYYY-MM-DD' strings for this event
 * @returns {string|null}  'YYYY-MM-DD' or null
 */
function detectDate(text, validDates = []) {
  const lower = text.toLowerCase();

  // ISO format: 2026-03-07
  const isoMatch = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoMatch) {
    const candidate = isoMatch[0];
    return validDates.includes(candidate) ? candidate : null;
  }

  // DMY numeric: 7/3/2026 or 07/03/2026
  const dmyMatch = text.match(/\b(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})\b/);
  if (dmyMatch) {
    const d = dmyMatch[1].padStart(2, '0');
    const m = dmyMatch[2].padStart(2, '0');
    const y = dmyMatch[3];
    const candidate = `${y}-${m}-${d}`;
    return validDates.includes(candidate) ? candidate : null;
  }

  // Text format: "7 March" / "7 Mac" / "7th March"
  const textMatch = lower.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(january|jan|february|feb|march|mar|mac|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)\b/i);
  if (textMatch) {
    const d = textMatch[1].padStart(2, '0');
    const monthWord = textMatch[2].toLowerCase();
    const m = MONTH_MAP[monthWord];
    if (m) {
      const currentYear = new Date().getFullYear();
      // Try current year first, then next year
      for (const year of [currentYear, currentYear + 1]) {
        const candidate = `${year}-${m}-${d}`;
        if (validDates.includes(candidate)) return candidate;
      }
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Time detection
// ---------------------------------------------------------------------------

/**
 * Extract a valid time slot label from the message.
 *
 * @param {string} text
 * @returns {string|null}  '10:00' | '11:00' | '12:00' | '14:00' | '15:00' | '16:00' | null
 */
function detectTime(text) {
  const lower = text.toLowerCase().replace(/\s/g, '');

  // Try each key in VALID_TIME_SLOTS
  for (const [pattern, value] of Object.entries(VALID_TIME_SLOTS)) {
    if (lower.includes(pattern.replace(/\s/g, ''))) {
      return value;
    }
  }

  // Handle "2pm", "3 pm", "14:00" style with a regex
  const ampmMatch = text.match(/\b(\d{1,2})\s*(am|pm)\b/i);
  if (ampmMatch) {
    let hour = parseInt(ampmMatch[1], 10);
    const meridiem = ampmMatch[2].toLowerCase();
    if (meridiem === 'pm' && hour !== 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    const label = `${String(hour).padStart(2, '0')}:00`;
    return VALID_TIME_SLOTS[label] || null;
  }

  return null;
}

// ---------------------------------------------------------------------------
// License type detection
// ---------------------------------------------------------------------------

/**
 * Extract license type from message text.
 *
 * @param {string} text
 * @returns {'FULL B'|'B2'|null}
 */
function detectLicense(text) {
  const lower = text.toLowerCase();
  if (/\bfull\s*b\b|\blesen\s*b\b(?!\s*2)/.test(lower)) return 'FULL B';
  if (/\bb\s*2\b|\blesen\s*b\s*2\b/.test(lower))         return 'B2';
  return null;
}

// ---------------------------------------------------------------------------
// Main parser
// ---------------------------------------------------------------------------

/**
 * Parse all booking fields from a raw WhatsApp message.
 *
 * @param {string}   text        Raw message text
 * @param {string[]} validDates  Allowed event date strings ('YYYY-MM-DD')
 * @returns {ParsedBooking}
 *
 * @typedef {Object} ParsedBooking
 * @property {'book'|'reschedule'|'cancel'|'info'} action
 * @property {{ name, brand, license, form }|null}  model
 * @property {string|null} requestedDate   'YYYY-MM-DD'
 * @property {string|null} requestedTime   'HH:MM' (24-hour)
 * @property {'FULL B'|'B2'|null} licenseType
 */
function parseBookingDetails(text, validDates = []) {
  if (!text || typeof text !== 'string') {
    throw new TypeError('parseBookingDetails: text must be a non-empty string');
  }

  return {
    action:        detectAction(text),
    model:         detectModel(text),
    requestedDate: detectDate(text, validDates),
    requestedTime: detectTime(text),
    licenseType:   detectLicense(text),
  };
}

module.exports = {
  parseBookingDetails,
  detectAction,
  detectModel,
  detectDate,
  detectTime,
  detectLicense,
  MODELS,
  VALID_TIME_SLOTS,
};
