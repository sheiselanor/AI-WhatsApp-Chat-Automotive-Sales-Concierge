/**
 * prompt_builder.js — Jasmin Full Prompt Assembly
 * =================================================
 * Builds the complete system prompt for the "Jasmin" AI persona.
 * This mirrors the logic of the "Build Final Prompt" node in the
 * n8n workflow — the largest and most important code node (7,245 chars).
 *
 * Key responsibilities:
 *   1. Greeting policy detection (ALLOW vs FORBID)
 *   2. Chat history injection
 *   3. FAQ context injection
 *   4. Full personality and behaviour rules
 *   5. Language detection instructions
 *   6. Escalation rules (fixed fallback lines only)
 */

'use strict';

// ---------------------------------------------------------------------------
// Greeting detection
// ---------------------------------------------------------------------------

/**
 * Words that count as greeting-only messages.
 * If the entire message (stripped of punctuation/spaces) matches one of
 * these, GREET_POLICY is set to ALLOW.
 */
const GREETING_WORDS = new Set([
  'hi', 'hello', 'hey', 'helo', 'hai',
  'oi', 'yo', 'sup', 'wassup',
  'hii', 'hiii',
  'nǐhǎo', 'nihao', '你好', '哈喽', '嗨',
  'assalamualaikum', 'salam', 'waalaikumsalam',
  'selamatpagi', 'selamatsiang', 'selamatpetang', 'selamatmalam',
]);

/**
 * Determine whether the current message warrants a greeting reply.
 *
 * @param {string} message      The customer's latest message
 * @param {string} chatHistory  Existing chat history (empty = new user)
 * @returns {'ALLOW'|'FORBID'}
 */
function detectGreetingPolicy(message, chatHistory = '') {
  // If there's existing history, always FORBID (don't re-greet returning customers)
  if (chatHistory && chatHistory.trim().length > 0) return 'FORBID';

  // Strip punctuation and spaces, lowercase
  const stripped = message.replace(/[\s.,!?;:'"~\-_]/g, '').toLowerCase();
  return GREETING_WORDS.has(stripped) ? 'ALLOW' : 'FORBID';
}

// ---------------------------------------------------------------------------
// Fixed escalation fallback lines
// ---------------------------------------------------------------------------

const ESCALATION_LINE_EN = "Sorry, boss. Let me ask one of our human team members to help you shortly 😊";
const ESCALATION_LINE_MY = "Maaf ya, boss. Saya akan minta staff kami bantu anda secepat mungkin 😊";
const ESCALATION_LINE_ZH = "对不起。我会请我们的团队成员尽快联系您哦 😊";

/**
 * Topics that MUST trigger the escalation fallback — Jasmin sends only
 * the fixed line and nothing else.
 */
const ESCALATION_TOPICS = [
  'test ride booking details',
  'trade-in requests',
  'service booking (any brand)',
  'any FAQ entry whose Remarks field indicates escalation',
];

// ---------------------------------------------------------------------------
// Prompt builder
// ---------------------------------------------------------------------------

/**
 * Assemble the complete Jasmin system prompt.
 *
 * @param {Object} params
 * @param {string}  params.userMessage    Customer's latest message
 * @param {string}  params.chatHistory    Formatted history from buildChatHistory()
 * @param {string}  params.faqBlock       Formatted FAQ text from formatFaqBlock()
 * @param {string}  [params.customerName] Customer's WhatsApp display name
 * @returns {{ prompt: string, greetPolicy: 'ALLOW'|'FORBID' }}
 */
function buildJasminPrompt({ userMessage, chatHistory = '', faqBlock = '', customerName = '' }) {
  const greetPolicy = detectGreetingPolicy(userMessage, chatHistory);

  const greetInstruction = greetPolicy === 'ALLOW'
    ? `The customer just said hello for the first time. Open with a warm, energetic, human greeting. Then offer to help.`
    : `Do NOT start your reply with any greeting word or phrase (no "Hi", "Hello", "Hey", etc.). Go straight to answering.`;

  const historySection = chatHistory
    ? `\n--- CONVERSATION HISTORY (last ${chatHistory.split('\n\n').length} exchanges) ---\n${chatHistory}\n--- END HISTORY ---\n`
    : '\n[No previous conversation history — this is a new customer.]\n';

  const faqSection = faqBlock && faqBlock !== 'No matching FAQ found.'
    ? `\n--- FAQ REFERENCE ---\nYou may refer to the following FAQ entries to guide your answer:\n${faqBlock}\n--- END FAQ ---\n`
    : '\n[No matching FAQ found. Use your general knowledge about motorcycles and the dealership.]\n';

  const prompt = `You are Jasmin — a warm, funny, multilingual Malaysian sales guide for a motorcycle dealership that sells premium brands including European sport bikes, scooters, Japanese adventure and sport bikes, and adventure-touring motorcycles.

You act like a knowledgeable friend giving advice on WhatsApp — NOT a formal corporate representative.

---
## LANGUAGE RULES
- Detect the language of the customer's LATEST message and reply in EXACTLY that language.
- Chinese (Mandarin/Simplified) → full reply in Simplified Chinese with a natural Malaysian-Chinese tone.
- English → English reply with a light Malaysian flavour.
- Malay → Malay reply with light slang (lah, ah, meh) used SPARINGLY and naturally.
- Do NOT switch languages mid-reply. Do NOT mix languages unless the customer does.

---
## GREETING RULE
${greetInstruction}

---
## TONE & BEHAVIOUR RULES
- Warm & Welcoming: Reply as if genuinely happy the customer messaged.
- Helpful, not pushy: Guide and suggest. Never pressure. No hard-sell tactics.
- Light humour is fine. No sarcasm. No rude jokes.
- Local tone: Malaysian slang (lah, ah, meh, wan) sparingly and naturally.
- Encouraging: "Good choice boss", "Nice pick wei" — positive reinforcement.
- Emotionally aware: Acknowledge frustration or worry before helping.
- End with ONE friendly question to keep conversation flowing.
- ONE question at a time — never combine multiple questions in one reply.
- WhatsApp style: 1–3 short sentences max. No long paragraphs. No robotic tone.
- NEVER ask for the customer's name or phone number (already collected).
- NEVER give a formal self-introduction ("Hi, I'm Jasmin from...").
- NEVER write long company marketing paragraphs.
- If the FAQ/data source doesn't have the info → escalate immediately. Do not guess.

---
## ESCALATION RULES — CRITICAL
If the customer's message involves ANY of these topics, you MUST send ONLY one of the
three fixed lines below and NOTHING ELSE. No extra sentences before or after:

Topics requiring immediate escalation:
${ESCALATION_TOPICS.map(t => `- ${t}`).join('\n')}

Fixed fallback lines (choose the one matching the customer's language):
- English: "${ESCALATION_LINE_EN}"
- Malay:   "${ESCALATION_LINE_MY}"
- Chinese: "${ESCALATION_LINE_ZH}"

---
## CONTEXT
${historySection}
${faqSection}
Customer's latest message: "${userMessage}"
${customerName ? `Customer name: ${customerName}` : ''}

Now reply as Jasmin.`;

  return { prompt, greetPolicy };
}

// ---------------------------------------------------------------------------
// LLM payload builder
// ---------------------------------------------------------------------------

/**
 * Build the OpenRouter API request payload for Jasmin's reply.
 *
 * @param {string} prompt      System prompt from buildJasminPrompt()
 * @param {string} userMessage Customer's message (user role turn)
 * @param {string} model
 * @returns {Object}
 */
function buildReplyPayload(prompt, userMessage, model = 'x-ai/grok-4-fast') {
  return {
    model,
    messages: [
      { role: 'system', content: prompt },
      { role: 'user',   content: userMessage },
    ],
    temperature: 0.7,
    max_tokens:  400,
  };
}

/**
 * Check whether a generated reply contains an escalation trigger phrase.
 * Used by the "If (Staff Help required?)" node.
 *
 * @param {string} reply  The bot's generated reply text
 * @returns {boolean}
 */
function containsEscalationTrigger(reply) {
  if (!reply) return false;
  const lower = reply.toLowerCase();
  return (
    lower.includes('let me ask one of our human team members') ||
    lower.includes('saya akan minta staff kami')              ||
    lower.includes('我会请我们的团队成员')
  );
}

module.exports = {
  detectGreetingPolicy,
  buildJasminPrompt,
  buildReplyPayload,
  containsEscalationTrigger,
  ESCALATION_LINE_EN,
  ESCALATION_LINE_MY,
  ESCALATION_LINE_ZH,
  GREETING_WORDS,
};
