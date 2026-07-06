/**
 * capacity_checker.js — Slot Capacity & Duplicate Booking Checker
 * =================================================================
 * Enforces two business rules against Google Calendar event data.
 * Mirrors the "Capacity + Duplicate Check" node — the most complex
 * node in the workflow (6,936 chars in the n8n workflow).
 *
 * Business Rules:
 *   CAPACITY: 3 sessions per hour (S1, S2, S3); max 5 riders each = 15/hr
 *   DUPLICATE: One booking per rider for the entire event weekend
 *
 * Input: Array of Google Calendar event objects for a given time window.
 * Output: { canBook, reason, chosenSession }
 */

'use strict';

const MAX_RIDERS_PER_SESSION = 5;
const SESSION_LABELS = ['S1', 'S2', 'S3'];

// ---------------------------------------------------------------------------
// Phone/name normalisation
// ---------------------------------------------------------------------------

/**
 * Normalise a phone number to digits only for comparison.
 *
 * @param {string} phone
 * @returns {string}
 */
function normalisePhone(phone) {
  return (phone || '').replace(/\D/g, '');
}

/**
 * Normalise a name for fuzzy comparison.
 *
 * @param {string} name
 * @returns {string}
 */
function normaliseName(name) {
  return (name || '').toLowerCase().trim();
}

// ---------------------------------------------------------------------------
// Session detection
// ---------------------------------------------------------------------------

/**
 * Detect which session (S1/S2/S3) a calendar event belongs to,
 * based on the event summary text.
 *
 * @param {string} summary  Google Calendar event title/summary
 * @returns {'S1'|'S2'|'S3'|null}
 */
function detectSession(summary) {
  const upper = (summary || '').toUpperCase();
  for (const label of SESSION_LABELS) {
    if (upper.includes(label)) return label;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Duplicate detection
// ---------------------------------------------------------------------------

/**
 * Check whether a rider already has a booking anywhere in the calendar
 * (not just the requested slot — one booking per rider per event weekend).
 *
 * @param {CalendarEvent[]} allEvents       ALL events in the calendar (full weekend)
 * @param {string}          customerPhone   Rider's WhatsApp number
 * @param {string}          customerName    Rider's display name (fallback)
 * @param {string}          [excludePhone]  Phone to EXCLUDE from check (for reschedule)
 * @returns {CalendarEvent|null}  Existing booking event, or null if none
 *
 * @typedef {Object} CalendarEvent
 * @property {string} summary     Event title
 * @property {string} description Event description (contains phone + name)
 * @property {Object} start       { dateTime: ISO string }
 * @property {Object} end         { dateTime: ISO string }
 * @property {string} [id]        Event ID
 */
function findExistingBooking(allEvents, customerPhone, customerName, excludePhone = '') {
  const normPhone    = normalisePhone(customerPhone);
  const normName     = normaliseName(customerName);
  const normExclude  = normalisePhone(excludePhone);

  for (const event of allEvents) {
    const desc = (event.description || '').toLowerCase();

    // Skip excluded phone (used during reschedule to allow changing own slot)
    const eventPhones = (desc.match(/\d{10,12}/g) || []);
    const isExcluded  = normExclude && eventPhones.some(p => p === normExclude);
    if (isExcluded) continue;

    // Primary: phone number match
    if (normPhone && eventPhones.some(p => p === normPhone)) {
      return event;
    }

    // Fallback: name match in description
    if (normName && desc.includes(normName)) {
      return event;
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Capacity check
// ---------------------------------------------------------------------------

/**
 * Count riders already booked per session for the requested slot.
 *
 * @param {CalendarEvent[]} slotEvents  Events overlapping the requested slot
 * @param {string} excludePhone         Phone to exclude (for reschedule)
 * @returns {Object.<string, number>}   e.g. { S1: 3, S2: 5, S3: 1 }
 */
function countRidersPerSession(slotEvents, excludePhone = '') {
  const counts = { S1: 0, S2: 0, S3: 0 };
  const normExclude = normalisePhone(excludePhone);

  for (const event of slotEvents) {
    const session = detectSession(event.summary);
    if (!session) continue;

    // Exclude the rider's own event (reschedule path)
    if (normExclude) {
      const desc = event.description || '';
      const phones = (desc.match(/\d{10,12}/g) || []);
      if (phones.some(p => p === normExclude)) continue;
    }

    counts[session] = (counts[session] || 0) + 1;
  }

  return counts;
}

// ---------------------------------------------------------------------------
// Main checker
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} CapacityResult
 * @property {boolean} canBook         Whether the booking can proceed
 * @property {string}  [reason]        Reason if canBook = false
 * @property {string}  [chosenSession] 'S1' | 'S2' | 'S3' (if canBook = true)
 * @property {Object}  [sessionCounts] Current counts per session
 */

/**
 * Run both capacity and duplicate checks.
 *
 * @param {Object} params
 * @param {CalendarEvent[]} params.slotEvents      Events in the requested hour slot
 * @param {CalendarEvent[]} params.allEvents       All events in the calendar (for dupe check)
 * @param {string}          params.customerPhone   Rider's WhatsApp number
 * @param {string}          params.customerName    Rider's display name
 * @param {string}          [params.excludePhone]  Own phone to exclude (reschedule)
 * @returns {CapacityResult}
 */
function checkCapacityAndDuplicates({
  slotEvents,
  allEvents,
  customerPhone,
  customerName,
  excludePhone = '',
}) {
  // 1. Duplicate check (entire weekend)
  const existing = findExistingBooking(allEvents, customerPhone, customerName, excludePhone);
  if (existing) {
    return {
      canBook: false,
      reason:  'duplicate_booking',
      existingEvent: {
        summary: existing.summary,
        start:   existing.start?.dateTime,
      },
    };
  }

  // 2. Capacity check for the requested slot
  const counts = countRidersPerSession(slotEvents, excludePhone);

  // Find the session with the most remaining capacity
  let bestSession   = null;
  let bestRemaining = -1;

  for (const session of SESSION_LABELS) {
    const current   = counts[session] || 0;
    const remaining = MAX_RIDERS_PER_SESSION - current;
    if (remaining > bestRemaining) {
      bestRemaining = remaining;
      bestSession   = session;
    }
  }

  if (bestRemaining <= 0) {
    return {
      canBook:       false,
      reason:        'capacity_full_hour_all_sessions',
      sessionCounts: counts,
    };
  }

  return {
    canBook:        true,
    chosenSession:  bestSession,
    sessionCounts:  counts,
    remainingInSession: bestRemaining,
  };
}

module.exports = {
  checkCapacityAndDuplicates,
  findExistingBooking,
  countRidersPerSession,
  detectSession,
  normalisePhone,
  normaliseName,
  MAX_RIDERS_PER_SESSION,
  SESSION_LABELS,
};
