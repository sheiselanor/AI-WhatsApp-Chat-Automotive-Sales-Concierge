/**
 * intent_classifier.js — FAQ Category Intent Classifier
 * =======================================================
 * Builds the classification prompt and parses the LLM response
 * for the FAQ category routing step (Group D in the pipeline).
 *
 * The LLM is called with temperature 0.1 (highly deterministic)
 * and instructed to return exactly one JSON object: {"category":"…"}.
 *
 * Supported categories (the LLM picks from these):
 *   Pricing, Loan & Financing, Test Ride, Trade-In, Model Info,
 *   Accessories, Service, Warranty, General, Promotions,
 *   Availability, Other
 *
 * If the LLM response cannot be parsed, the category defaults to "Other".
 */

'use strict';

/**
 * All valid FAQ categories.
 * The LLM is shown this list and instructed to return one of them.
 */
const VALID_CATEGORIES = [
  'Pricing',
  'Loan & Financing',
  'Test Ride',
  'Trade-In',
  'Model Info',
  'Accessories',
  'Service',
  'Warranty',
  'General',
  'Promotions',
  'Availability',
  'Other',
];

/**
 * Build the classification system prompt.
 *
 * @param {string} userMessage  The customer's latest WhatsApp message
 * @param {string} chatHistory  Last N exchanges (may be empty for new users)
 * @returns {string}  Full prompt string to send to the LLM
 */
function buildClassificationPrompt(userMessage, chatHistory = '') {
  const historySection = chatHistory
    ? `\nRecent conversation:\n${chatHistory}\n`
    : '';

  return `You are a message classifier for a motorcycle dealership WhatsApp chatbot.
${historySection}
Customer's latest message: "${userMessage}"

Classify this message into EXACTLY ONE of the following categories:
${VALID_CATEGORIES.map(c => `- ${c}`).join('\n')}

Rules:
- The customer may write in English, Malay, or Mandarin Chinese. Translate internally if needed.
- Return ONLY a JSON object with a single key "category".
- Example: {"category": "Pricing"}
- If you are unsure, use "Other".
- Do not include any explanation, markdown, or extra text.`;
}

/**
 * Build the full OpenRouter API request payload for classification.
 *
 * @param {string} prompt  Output of buildClassificationPrompt()
 * @param {string} model   LLM model string (default: 'x-ai/grok-4-fast')
 * @returns {Object}  JSON-serialisable API request body
 */
function buildClassificationPayload(prompt, model = 'x-ai/grok-4-fast') {
  return {
    model,
    messages: [
      { role: 'system', content: prompt },
      { role: 'user',   content: 'Classify now.' },
    ],
    temperature: 0.1,
    max_tokens:  50,
  };
}

/**
 * Parse the LLM response and extract the category string.
 * Strips markdown code fences if present. Defaults to "Other" on failure.
 *
 * @param {string} rawContent  choices[0].message.content from the API
 * @returns {string}  Category string (one of VALID_CATEGORIES)
 */
function parseClassificationResponse(rawContent) {
  if (!rawContent || typeof rawContent !== 'string') return 'Other';

  // Strip markdown code fences: ```json ... ``` or ``` ... ```
  const clean = rawContent.replace(/```(?:json)?\s*/gi, '').replace(/```/g, '').trim();

  let parsed;
  try {
    parsed = JSON.parse(clean);
  } catch {
    // Attempt to extract just the category value with a regex
    const match = clean.match(/"category"\s*:\s*"([^"]+)"/i);
    if (match) {
      const candidate = match[1].trim();
      return VALID_CATEGORIES.includes(candidate) ? candidate : 'Other';
    }
    return 'Other';
  }

  const candidate = (parsed?.category || '').trim();
  return VALID_CATEGORIES.includes(candidate) ? candidate : 'Other';
}

/**
 * Format a list of Airtable FAQ rows into a single text block
 * for injection into the Jasmin prompt.
 *
 * @param {Object[]} faqRows  Airtable records from the FAQ General table
 * @returns {string}  Formatted FAQ block, or "No matching FAQ found."
 */
function formatFaqBlock(faqRows) {
  if (!Array.isArray(faqRows) || faqRows.length === 0) {
    return 'No matching FAQ found.';
  }

  return faqRows
    .map(row => {
      const q       = (row.fields?.Question || '').trim();
      const a       = (row.fields?.Answer   || '').trim();
      const remarks = (row.fields?.Remarks  || '').trim();
      const parts   = [`Q: ${q}`, `A: ${a}`];
      if (remarks) parts.push(`Remarks: ${remarks}`);
      return parts.join('\n');
    })
    .join('\n\n');
}

module.exports = {
  VALID_CATEGORIES,
  buildClassificationPrompt,
  buildClassificationPayload,
  parseClassificationResponse,
  formatFaqBlock,
};
