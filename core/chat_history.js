/**
 * chat_history.js — Conversation History Builder
 * ================================================
 * Processes raw Airtable Chatlogs records into a clean, formatted
 * chat history string suitable for injection into the Jasmin prompt.
 *
 * Rules:
 *   - Filter out any record where UserMessage is empty or whitespace
 *   - Sort remaining records by timestamp (oldest first)
 *   - Take only the last MAX_HISTORY exchanges
 *   - Format each turn as "👤 User: [msg]\n🤖 Jasmin: [reply]"
 *   - Join all turns with double newlines
 */

'use strict';

const MAX_HISTORY = 6;

/**
 * Parse a timestamp string from Airtable into a sortable number.
 * Handles ISO strings (Timestamp field) and date strings (Date field).
 *
 * @param {Object} record  Airtable record with fields
 * @returns {number}  Milliseconds since epoch, or 0 if unparseable
 */
function parseTimestamp(record) {
  const ts =
    record.fields?.Timestamp ||
    record.fields?.Date ||
    record.createdTime ||
    '';
  const ms = Date.parse(ts);
  return isNaN(ms) ? 0 : ms;
}

/**
 * Build a formatted chat history string from Airtable Chatlogs records.
 *
 * @param {Object[]} records  Array of Airtable record objects
 * @returns {string}  Formatted history string, or '' if no valid records
 */
function buildChatHistory(records) {
  if (!Array.isArray(records) || records.length === 0) {
    return '';
  }

  // 1. Filter: keep only records with a non-empty UserMessage
  const valid = records.filter(r => {
    const msg = (r.fields?.UserMessage || '').trim();
    return msg.length > 0;
  });

  if (valid.length === 0) return '';

  // 2. Sort oldest → newest
  valid.sort((a, b) => parseTimestamp(a) - parseTimestamp(b));

  // 3. Take last MAX_HISTORY exchanges
  const recent = valid.slice(-MAX_HISTORY);

  // 4. Format each turn
  const turns = recent.map(r => {
    const userMsg  = (r.fields?.UserMessage || '').trim();
    const botReply = (r.fields?.BotReply    || '').trim();
    return `👤 User: ${userMsg}\n🤖 Jasmin: ${botReply}`;
  });

  // 5. Join with double newlines
  return turns.join('\n\n');
}

/**
 * Safely read ChatHistory from an n8n node result object.
 * Used when the ChatHistory (OldUser) node may not have executed
 * (e.g. for a brand-new customer).
 *
 * @param {Object|null} nodeOutput  Output from the ChatHistory node
 * @returns {string}
 */
function safeChatHistory(nodeOutput) {
  try {
    return nodeOutput?.json?.ChatHistory || '';
  } catch {
    return '';
  }
}

module.exports = { buildChatHistory, safeChatHistory, MAX_HISTORY };
