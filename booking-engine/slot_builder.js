/**
 * slot_builder.js — ISO Datetime Slot Builder
 * =============================================
 * Converts a human-readable date (YYYY-MM-DD) and time label (HH:MM)
 * into ISO 8601 datetimes for Google Calendar event creation.
 * Applies Malaysia timezone offset (UTC+8).
 */

'use strict';

const SLOT_DURATION_HOURS = 1;
const TIMEZONE_OFFSET     = '+08:00'; // Malaysia Standard Time

/**
 * Build ISO 8601 start and end datetimes for a 1-hour calendar slot.
 *
 * @param {string} dateStr   'YYYY-MM-DD'
 * @param {string} timeLabel 'HH:MM' (24-hour, e.g. '10:00')
 * @returns {{ startIso: string, endIso: string, slotLabel: string }}
 */
function buildSlot(dateStr, timeLabel) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new Error(`buildSlot: invalid dateStr "${dateStr}"`);
  }
  if (!timeLabel || !/^\d{2}:\d{2}$/.test(timeLabel)) {
    throw new Error(`buildSlot: invalid timeLabel "${timeLabel}"`);
  }

  const [startH, startM] = timeLabel.split(':').map(Number);
  const endH = (startH + SLOT_DURATION_HOURS) % 24;

  const startIso = `${dateStr}T${pad(startH)}:${pad(startM)}:00${TIMEZONE_OFFSET}`;
  const endIso   = `${dateStr}T${pad(endH)}:${pad(startM)}:00${TIMEZONE_OFFSET}`;

  const slotLabel = formatSlotLabel(startH, endH);

  return { startIso, endIso, slotLabel };
}

function pad(n) { return String(n).padStart(2, '0'); }

function formatSlotLabel(startH, endH) {
  const fmt = h => {
    if (h === 0 || h === 12) return `${h === 0 ? 12 : 12}:00 ${h < 12 ? 'AM' : 'PM'}`;
    return h < 12 ? `${h}:00 AM` : `${h - 12}:00 PM`;
  };
  return `${fmt(startH)} – ${fmt(endH)}`;
}

// ---------------------------------------------------------------------------
// Confirmation message builder
// ---------------------------------------------------------------------------

/**
 * Indemnity form URLs keyed by form group identifier.
 * Update these URLs if they change.
 */
const INDEMNITY_FORMS = {
  vespa_aprilia:     'https://forms.example.com/vespa-aprilia',
  yamaha:            'https://forms.example.com/yamaha',
  zontes_husqvarna:  'https://forms.example.com/zontes-husqvarna',
};

/**
 * Build the booking confirmation prompt for the LLM.
 * The LLM uses this to write a WhatsApp-friendly confirmation message.
 *
 * @param {Object} params
 * @param {string} params.customerName
 * @param {string} params.model          Model name (e.g. 'RS 457')
 * @param {string} params.brand          Brand name
 * @param {string} params.licenseType    'FULL B' or 'B2'
 * @param {string} params.formGroup      'vespa_aprilia' | 'yamaha' | 'zontes_husqvarna'
 * @param {string} params.dateStr        'YYYY-MM-DD'
 * @param {string} params.slotLabel      Human-readable time range
 * @param {string} params.session        'S1' | 'S2' | 'S3'
 * @param {string} params.language       'en' | 'my' | 'zh'
 * @returns {string}  Prompt string
 */
function buildConfirmationPrompt({
  customerName,
  model,
  brand,
  licenseType,
  formGroup,
  dateStr,
  slotLabel,
  session,
  language = 'en',
}) {
  const formUrl = INDEMNITY_FORMS[formGroup] || INDEMNITY_FORMS.yamaha;

  const dateDisplay = new Date(dateStr + 'T00:00:00+08:00')
    .toLocaleDateString('en-MY', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur',
    });

  const langInstruction = {
    en: 'Reply in English with a light Malaysian friendly tone.',
    my: 'Reply in Malay with light Malaysian slang (lah, ah) used sparingly.',
    zh: 'Reply in Simplified Chinese with a warm Malaysian-Chinese tone.',
  }[language] || 'Reply in English.';

  return `You are Jasmin, a warm WhatsApp sales assistant for a motorcycle dealership.
Write a short WhatsApp booking confirmation message. ${langInstruction}

Booking details:
- Customer: ${customerName}
- Motorcycle: ${brand} ${model}
- Date: ${dateDisplay}
- Time: ${slotLabel} (Session ${session})
- Location: Our dealership showroom

Include ALL of the following in a concise, friendly WhatsApp message (max 6 short lines):
1. Confirmation that the test ride is booked ✅
2. The date, time, and model
3. A reminder to complete the digital indemnity form BEFORE arriving: ${formUrl}
4. Compulsory riding gear: helmet, gloves, riding jacket, covered shoes
5. License reminder: ${licenseType === 'FULL B' ? 'Full B license required for this model' : 'B2 license or above required'}
6. A warm closing line

Do not add any preamble. Write the message directly as Jasmin would send it.`;
}

module.exports = {
  buildSlot,
  buildConfirmationPrompt,
  INDEMNITY_FORMS,
  SLOT_DURATION_HOURS,
};
