/**
 * escalation.js — Round-Robin Staff Assignment
 * ==============================================
 * Implements the round-robin algorithm for assigning escalations to
 * human staff members. Mirrors the logic in the "Select Staff" node
 * (Group G) of the n8n workflow.
 *
 * Algorithm:
 *   1. Get all active staff (Status != "Inactive"), sorted by Name
 *   2. Get all past escalation log records, sorted by Time ascending
 *   3. Find the most recent escalation → identify which staff handled it
 *   4. Pick the NEXT staff in the sorted list
 *   5. Wrap back to staff[0] after the last staff member
 *   6. If no prior escalations → assign staff[0]
 *   7. If last assigned staff no longer in active list → fallback to staff[0]
 */

'use strict';

/**
 * Select the next staff member to receive an escalation using round-robin.
 *
 * @param {StaffRecord[]}      staffList        Active staff from Airtable Staff table
 * @param {EscalationRecord[]} escalationLogs   All past escalation log records
 * @returns {StaffAssignment}
 *
 * @typedef {Object} StaffRecord
 * @property {string} fields.Name    Staff display name
 * @property {string} fields.ID      WhatsApp phone number (+60xxxxxxxxx)
 * @property {string} fields.Status  "Active" or "Inactive"
 *
 * @typedef {Object} EscalationRecord
 * @property {Object} fields
 * @property {string} fields['Staff ID']   Phone number of last assigned staff
 * @property {string} [fields.Time]        ISO timestamp of escalation
 * @property {string} [createdTime]        Fallback timestamp
 *
 * @typedef {Object} StaffAssignment
 * @property {string} staffName       Display name
 * @property {string} staffPhone      WhatsApp number
 * @property {number} indexInList     Position in the active staff list
 * @property {string} assignedAt      ISO timestamp of this assignment
 */
function selectNextStaff(staffList, escalationLogs = []) {
  if (!Array.isArray(staffList) || staffList.length === 0) {
    throw new Error('selectNextStaff: staffList is empty — no active staff available');
  }

  // Sort staff alphabetically by Name for consistent ordering
  const sorted = [...staffList].sort((a, b) =>
    (a.fields?.Name || '').localeCompare(b.fields?.Name || '')
  );

  // No prior escalations → assign first staff
  if (!escalationLogs || escalationLogs.length === 0) {
    return buildAssignment(sorted[0], 0);
  }

  // Find the most recent escalation record
  const latest = escalationLogs.reduce((prev, curr) => {
    const prevTime = Date.parse(prev.fields?.Time || prev.createdTime || '0');
    const currTime = Date.parse(curr.fields?.Time || curr.createdTime || '0');
    return currTime > prevTime ? curr : prev;
  });

  const lastStaffPhone = (latest.fields?.['Staff ID'] || '').trim();

  // Find this staff member's position in the current active list
  const lastIndex = sorted.findIndex(s =>
    (s.fields?.ID || '').trim() === lastStaffPhone
  );

  if (lastIndex === -1) {
    // Previously assigned staff is no longer in active list → fallback to first
    return buildAssignment(sorted[0], 0);
  }

  // Assign the NEXT staff, wrapping around
  const nextIndex = (lastIndex + 1) % sorted.length;
  return buildAssignment(sorted[nextIndex], nextIndex);
}

/**
 * Build a StaffAssignment object from a staff record.
 *
 * @param {StaffRecord} record
 * @param {number}      index
 * @returns {StaffAssignment}
 */
function buildAssignment(record, index) {
  return {
    staffName:   (record.fields?.Name || '').trim(),
    staffPhone:  (record.fields?.ID   || '').trim(),
    indexInList: index,
    assignedAt:  new Date().toISOString(),
  };
}

/**
 * Build the WhatsApp Business template placeholders for the escalation
 * notification sent to the assigned staff member.
 *
 * Template variables ({{1}}–{{5}}):
 *   {{1}} Customer's WhatsApp phone number
 *   {{2}} Customer's display name
 *   {{3}} The customer's exact last message
 *   {{4}} Timestamp in local timezone (human-readable)
 *   {{5}} AI-generated 3–4 sentence chat summary
 *
 * @param {Object} params
 * @param {string} params.customerPhone   Customer's WhatsApp number
 * @param {string} params.customerName    Customer's WhatsApp display name
 * @param {string} params.lastMessage     Customer's latest message text
 * @param {string} params.chatSummary     LLM-generated summary
 * @param {string} [params.timezone]      IANA timezone string (default: 'Asia/Kuala_Lumpur')
 * @returns {string[]}  Array of 5 placeholder values
 */
function buildEscalationTemplatePlaceholders({
  customerPhone,
  customerName,
  lastMessage,
  chatSummary,
  timezone = 'Asia/Kuala_Lumpur',
}) {
  const timestamp = new Date().toLocaleString('en-MY', {
    timeZone: timezone,
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  return [
    customerPhone,   // {{1}}
    customerName,    // {{2}}
    lastMessage,     // {{3}}
    timestamp,       // {{4}}
    chatSummary,     // {{5}}
  ];
}

/**
 * Build the LLM prompt for generating the escalation chat summary.
 * The LLM is asked to produce a 3–4 sentence summary (280–400 chars)
 * covering: pricing intent, cash/proceed signals, models mentioned,
 * and the reason for escalation.
 *
 * @param {string} chatHistory  Full formatted chat history for the customer
 * @returns {string}  Summary prompt to send to the LLM
 */
function buildSummaryPrompt(chatHistory) {
  return `You are summarising a WhatsApp conversation between a customer and a motorcycle dealership AI assistant.

Conversation:
${chatHistory}

Write a 3–4 sentence summary (280–400 characters) for the human staff member who will follow up. Cover:
- What the customer is interested in (model, pricing, test ride, trade-in, service, etc.)
- Any signals of purchase intent (cash buyer, loan enquiry, ready to proceed)
- The specific reason this conversation was escalated to human staff

Be concise and factual. Write in English. Do not add any preamble or closing line.`;
}

module.exports = {
  selectNextStaff,
  buildEscalationTemplatePlaceholders,
  buildSummaryPrompt,
};
