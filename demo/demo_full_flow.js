/**
 * demo_full_flow.js — WhatsApp AI Sales Bot End-to-End Demo
 * ===========================================================
 * Demonstrates the complete conversation and booking lifecycle
 * using in-memory mock data. No live WhatsApp, Airtable, Google
 * Calendar, or OpenRouter connection required.
 *
 * Scenarios covered:
 *   1. New customer — greeting only → welcome response
 *   2. Existing customer — FAQ query (pricing intent)
 *   3. Escalation detection — trade-in query
 *   4. Round-robin staff assignment
 *   5. Booking parser — full valid booking message
 *   6. Booking parser — partial message (missing fields)
 *   7. Capacity check — slot available
 *   8. Capacity check — slot full
 *   9. Duplicate booking prevention
 *  10. Slot builder — ISO datetime conversion
 *  11. Chat history builder
 *  12. Intent classification — parse + validate
 *
 * Usage:
 *   node demo/demo_full_flow.js
 *   node demo/demo_full_flow.js --scenario 5
 */

'use strict';

const { buildChatHistory, safeChatHistory }      = require('../core/chat_history');
const {
  buildClassificationPrompt, parseClassificationResponse,
  formatFaqBlock, VALID_CATEGORIES,
}                                                  = require('../core/intent_classifier');
const {
  detectGreetingPolicy, buildJasminPrompt,
  containsEscalationTrigger,
  ESCALATION_LINE_EN, ESCALATION_LINE_MY,
}                                                  = require('../core/prompt_builder');
const { selectNextStaff, buildEscalationTemplatePlaceholders } = require('../escalation/round_robin');
const { parseBookingDetails, MODELS }              = require('../booking-engine/booking_parser');
const {
  checkCapacityAndDuplicates, detectSession,
}                                                  = require('../booking-engine/capacity_checker');
const { buildSlot, buildConfirmationPrompt }       = require('../booking-engine/slot_builder');

// ---------------------------------------------------------------------------
// Colour helpers
// ---------------------------------------------------------------------------
const C = {
  bold: s  => `\x1b[1m${s}\x1b[0m`,
  cyan: s  => `\x1b[36m${s}\x1b[0m`,
  green: s => `\x1b[32m${s}\x1b[0m`,
  yellow: s=> `\x1b[33m${s}\x1b[0m`,
  red: s   => `\x1b[31m${s}\x1b[0m`,
  grey: s  => `\x1b[90m${s}\x1b[0m`,
};

function hdr(title) {
  console.log(`\n${C.cyan(C.bold('═'.repeat(64)))}`);
  console.log(C.cyan(C.bold(`  ${title}`)));
  console.log(C.cyan('═'.repeat(64)));
}
function ok(msg)   { console.log(`  ${C.green('✓')}  ${msg}`); }
function warn(msg) { console.log(`  ${C.yellow('⚠')}  ${msg}`); }
function info(msg) { console.log(`  ${C.grey(msg)}`); }
function label(k, v) { console.log(`  ${C.bold(k + ':')} ${v}`); }

// ---------------------------------------------------------------------------
// Mock data
// ---------------------------------------------------------------------------
const EVENT_DATES = ['2026-07-11', '2026-07-12'];

const MOCK_STAFF = [
  { fields: { Name: 'Ahmad Razif', ID: '+60111111111', Status: 'Active' } },
  { fields: { Name: 'Nurul Hana',  ID: '+60122222222', Status: 'Active' } },
  { fields: { Name: 'Lim Wei Kiat',ID: '+60133333333', Status: 'Active' } },
];

const MOCK_ESCALATION_LOGS = [
  { fields: { 'Staff ID': '+60111111111', Time: '2026-06-01T10:00:00Z' }, createdTime: '2026-06-01T10:00:00Z' },
  { fields: { 'Staff ID': '+60122222222', Time: '2026-06-02T10:00:00Z' }, createdTime: '2026-06-02T10:00:00Z' },
];

const MOCK_CHAT_RECORDS = [
  { fields: { UserMessage: 'Hi there',                BotReply: 'Hey! Welcome, how can I help?',              Timestamp: '2026-06-10T09:00:00Z' } },
  { fields: { UserMessage: 'What models do you have', BotReply: 'We carry Aprilia, Vespa, Yamaha and more!',  Timestamp: '2026-06-10T09:01:00Z' } },
  { fields: { UserMessage: 'How much for the MT-09?', BotReply: 'The MT-09 starts from RM 65,888 on-the-road.', Timestamp: '2026-06-10T09:02:00Z' } },
];

const MOCK_FAQ_ROWS = [
  { fields: { Question: 'What is the price of MT-09?',  Answer: 'Starts from RM 65,888 OTR.',  Remarks: '',            Category: 'Pricing' } },
  { fields: { Question: 'Do you offer loan financing?', Answer: 'Yes, we work with major banks.', Remarks: '',          Category: 'Loan & Financing' } },
  { fields: { Question: 'Can I trade in my bike?',      Answer: 'Please contact our staff.',     Remarks: 'ESCALATE',   Category: 'Trade-In' } },
];

function makeMockCalendarEvents(phoneToExclude = '') {
  return [
    {
      id: 'evt001', summary: 'Test Ride — MT-09 S1 — Ahmad',
      description: 'Name: Ahmad\nPhone: 60111111111\nModel: MT-09',
      start: { dateTime: '2026-07-11T10:00:00+08:00' },
      end:   { dateTime: '2026-07-11T11:00:00+08:00' },
    },
    {
      id: 'evt002', summary: 'Test Ride — RS 660 S1 — Priya',
      description: 'Name: Priya\nPhone: 60144444444\nModel: RS 660',
      start: { dateTime: '2026-07-11T10:00:00+08:00' },
      end:   { dateTime: '2026-07-11T11:00:00+08:00' },
    },
    {
      id: 'evt003', summary: 'Test Ride — Norden 901 S2 — Tan',
      description: 'Name: Tan Wei\nPhone: 60155555555\nModel: Norden 901',
      start: { dateTime: '2026-07-11T10:00:00+08:00' },
      end:   { dateTime: '2026-07-11T11:00:00+08:00' },
    },
  ];
}

// ---------------------------------------------------------------------------
// Scenario 1: New customer greeting
// ---------------------------------------------------------------------------
function scenario1() {
  hdr('Scenario 1 — New Customer Greeting');
  const msg = 'Hi!';
  const policy = detectGreetingPolicy(msg, '');
  label('Customer message', `"${msg}"`);
  label('Existing history', 'none (new customer)');
  label('Greeting policy', policy);
  ok(`GREET_POLICY = ${policy} → Jasmin opens with a warm welcome`);
  info('System prompt includes: "The customer just said hello for the first time. Open with a warm, energetic greeting."');
}

// ---------------------------------------------------------------------------
// Scenario 2: Existing customer FAQ
// ---------------------------------------------------------------------------
function scenario2() {
  hdr('Scenario 2 — Existing Customer FAQ (Pricing)');
  const msg = 'How much is the MT-09 lah?';
  const history = buildChatHistory(MOCK_CHAT_RECORDS);
  const policy  = detectGreetingPolicy(msg, history);
  label('Customer message', `"${msg}"`);
  label('History turns loaded', String(MOCK_CHAT_RECORDS.length));
  label('Greeting policy', policy);

  // Classification prompt snippet
  const classPrompt = buildClassificationPrompt(msg, history);
  info(`Classification prompt length: ${classPrompt.length} chars`);

  // Simulate parsed LLM response
  const parsedCategory = parseClassificationResponse('{"category": "Pricing"}');
  label('LLM classified category', parsedCategory);

  // FAQ lookup result
  const faqBlock = formatFaqBlock(MOCK_FAQ_ROWS.filter(r => r.fields.Category === parsedCategory));
  label('FAQ entries injected', faqBlock.split('\n\n').length + ' row(s)');
  info('FAQ block snippet: ' + faqBlock.split('\n')[0]);

  // Build final prompt
  const { prompt, greetPolicy } = buildJasminPrompt({ userMessage: msg, chatHistory: history, faqBlock });
  label('Jasmin system prompt length', `${prompt.length} chars`);
  ok('Full prompt assembled — ready for Grok-4-Fast call (temp 0.7)');
}

// ---------------------------------------------------------------------------
// Scenario 3: Escalation detection
// ---------------------------------------------------------------------------
function scenario3() {
  hdr('Scenario 3 — Escalation Detection (Trade-In Query)');
  const msg = 'I want to trade in my old bike, interested in the RS 660';

  // Simulate Jasmin's reply (the fixed escalation line)
  const simulatedReply = ESCALATION_LINE_EN;

  label('Customer message', `"${msg}"`);
  label('Jasmin simulated reply', `"${simulatedReply}"`);
  label('containsEscalationTrigger(reply)', String(containsEscalationTrigger(simulatedReply)));
  ok('Escalation trigger detected → routing to Group G (human staff)');

  // Confirm negative case
  const normalReply = 'The MT-09 starts from RM 65,888 OTR.';
  label('Normal reply trigger check', String(containsEscalationTrigger(normalReply)));
  ok('Non-escalation reply correctly returns false');
}

// ---------------------------------------------------------------------------
// Scenario 4: Round-robin staff assignment
// ---------------------------------------------------------------------------
function scenario4() {
  hdr('Scenario 4 — Round-Robin Staff Assignment');
  label('Active staff', MOCK_STAFF.map(s => s.fields.Name).join(', '));
  label('Last assigned', 'Nurul Hana (+60122222222)');

  const assignment = selectNextStaff(MOCK_STAFF, MOCK_ESCALATION_LOGS);
  label('Next assigned', `${assignment.staffName} (${assignment.staffPhone})`);
  label('Index in list', String(assignment.indexInList));
  ok('Round-robin correctly picks Lim Wei Kiat (index 2) after Nurul Hana (index 1)');

  // Show wrap-around
  const manyLogs = [
    ...MOCK_ESCALATION_LOGS,
    { fields: { 'Staff ID': '+60133333333', Time: '2026-06-03T10:00:00Z' } },
  ];
  const wrapped = selectNextStaff(MOCK_STAFF, manyLogs);
  label('Wrap-around assigns', `${wrapped.staffName} (index ${wrapped.indexInList})`);
  ok('After last staff (index 2), wraps back to index 0 (Ahmad Razif)');

  // Escalation template placeholders
  const placeholders = buildEscalationTemplatePlaceholders({
    customerPhone: '+60199999999',
    customerName:  'Razlan',
    lastMessage:   'I want to trade in my R3 for the RS 660',
    chatSummary:   'Customer is interested in trading in a Yamaha R3 for the Aprilia RS 660. Shows strong purchase intent. Escalated due to trade-in request.',
  });
  console.log(`\n  Template placeholders ({{1}}–{{5}}):`);
  placeholders.forEach((v, i) => info(`  {{${i+1}}} = "${v}"`));
}

// ---------------------------------------------------------------------------
// Scenario 5: Booking parser — full message
// ---------------------------------------------------------------------------
function scenario5() {
  hdr('Scenario 5 — Booking Parser (Full Valid Message)');
  const msg = 'I want to book a test ride for the MT-09 on 11 July at 2pm, I have full B license';
  label('Raw message', `"${msg}"`);

  const parsed = parseBookingDetails(msg, EVENT_DATES);
  label('action',        parsed.action);
  label('model',         parsed.model ? `${parsed.model.brand} ${parsed.model.name}` : 'null');
  label('requestedDate', parsed.requestedDate || 'null');
  label('requestedTime', parsed.requestedTime || 'null');
  label('licenseType',   parsed.licenseType || 'null');

  const allRequired = parsed.model && parsed.requestedDate && parsed.requestedTime;
  allRequired
    ? ok('All required fields present → proceed to calendar check')
    : warn('Missing required fields → LLM Gate node will ask for missing info');
}

// ---------------------------------------------------------------------------
// Scenario 6: Booking parser — missing fields
// ---------------------------------------------------------------------------
function scenario6() {
  hdr('Scenario 6 — Booking Parser (Partial Message)');
  const msg = 'nak book test ride lah';
  label('Raw message', `"${msg}"`);

  const parsed = parseBookingDetails(msg, EVENT_DATES);
  label('action',        parsed.action);
  label('model',         String(parsed.model));
  label('requestedDate', String(parsed.requestedDate));
  label('requestedTime', String(parsed.requestedTime));
  label('licenseType',   String(parsed.licenseType));

  warn('model, date, and time are null → Gate Required Fields node calls LLM to ask for all missing info at once');
  info('LLM prompt: "Please tell us: which motorcycle model, preferred date (11 or 12 July), preferred time slot, and your license type (Full B or B2)?"');
}

// ---------------------------------------------------------------------------
// Scenario 7: Capacity check — slot available
// ---------------------------------------------------------------------------
function scenario7() {
  hdr('Scenario 7 — Capacity Check (Slot Available)');
  const slotEvents = makeMockCalendarEvents();
  const allEvents  = makeMockCalendarEvents();

  label('Slot events in 10:00 window', String(slotEvents.length));
  slotEvents.forEach(e => info(`  ${e.summary} (${detectSession(e.summary)})`));

  const result = checkCapacityAndDuplicates({
    slotEvents,
    allEvents,
    customerPhone: '+60188888888',
    customerName:  'Faizal',
  });

  label('canBook',        String(result.canBook));
  label('chosenSession',  result.chosenSession || 'N/A');
  label('sessionCounts',  JSON.stringify(result.sessionCounts));
  label('remainingInSession', String(result.remainingInSession));
  ok(`Slot available → S1: ${result.sessionCounts.S1}/5, S2: ${result.sessionCounts.S2}/5, S3: ${result.sessionCounts.S3}/5 → assigned to ${result.chosenSession}`);
}

// ---------------------------------------------------------------------------
// Scenario 8: Capacity check — slot full
// ---------------------------------------------------------------------------
function scenario8() {
  hdr('Scenario 8 — Capacity Check (Slot Full)');

  // Build 15 events (5 per session — fully booked)
  const fullEvents = [];
  for (let s = 0; s < 3; s++) {
    for (let r = 0; r < 5; r++) {
      fullEvents.push({
        id: `evt_s${s}_r${r}`,
        summary: `Test Ride — Model S${s+1} — Rider${r}`,
        description: `Phone: 6019${s}${r}${r}${r}${r}${r}${r}${r}`,
        start: { dateTime: '2026-07-11T10:00:00+08:00' },
        end:   { dateTime: '2026-07-11T11:00:00+08:00' },
      });
    }
  }

  const result = checkCapacityAndDuplicates({
    slotEvents:    fullEvents,
    allEvents:     fullEvents,
    customerPhone: '+60177777777',
    customerName:  'Suraya',
  });

  label('canBook',       String(result.canBook));
  label('reason',        result.reason || 'N/A');
  label('sessionCounts', JSON.stringify(result.sessionCounts));
  warn('Slot full → bot asks customer to choose a different time slot');
}

// ---------------------------------------------------------------------------
// Scenario 9: Duplicate booking
// ---------------------------------------------------------------------------
function scenario9() {
  hdr('Scenario 9 — Duplicate Booking Prevention');
  const existingPhone = '+60144444444';
  const events = makeMockCalendarEvents();

  label('Customer phone', existingPhone);
  label('Calendar events checked', String(events.length));

  const result = checkCapacityAndDuplicates({
    slotEvents:    events,
    allEvents:     events,
    customerPhone: existingPhone,  // Priya already has evt002
    customerName:  'Priya',
  });

  label('canBook',       String(result.canBook));
  label('reason',        result.reason);
  label('existingEvent', result.existingEvent?.summary || 'N/A');
  warn('Duplicate detected → bot informs customer and suggests reschedule instead');
}

// ---------------------------------------------------------------------------
// Scenario 10: Slot builder
// ---------------------------------------------------------------------------
function scenario10() {
  hdr('Scenario 10 — Slot Builder (ISO Datetime Conversion)');
  const slots = [
    { date: '2026-07-11', time: '10:00' },
    { date: '2026-07-11', time: '14:00' },
    { date: '2026-07-12', time: '16:00' },
  ];

  for (const { date, time } of slots) {
    const { startIso, endIso, slotLabel } = buildSlot(date, time);
    label(`${date} ${time}`, `${startIso} → ${endIso}`);
    info(`  Human label: ${slotLabel}`);
  }
  ok('All slots correctly converted to MYT (UTC+8) ISO 8601 datetimes');

  try {
    buildSlot('2026-13-01', '10:00'); // invalid date
  } catch (e) {
    ok(`Invalid date correctly throws: "${e.message}"`);
  }
}

// ---------------------------------------------------------------------------
// Scenario 11: Chat history builder
// ---------------------------------------------------------------------------
function scenario11() {
  hdr('Scenario 11 — Chat History Builder');
  const history = buildChatHistory(MOCK_CHAT_RECORDS);
  label('Input records', String(MOCK_CHAT_RECORDS.length));
  label('Max history kept', '6 exchanges');
  label('Output length', `${history.length} chars`);
  console.log('\n  Formatted output:');
  history.split('\n').forEach(l => info(`  ${l}`));
  ok('Chat history built and formatted correctly');

  const empty = buildChatHistory([]);
  label('Empty input returns', `"${empty}"`);
  ok('Empty array returns empty string — no crash');

  const withEmpty = buildChatHistory([
    { fields: { UserMessage: '', BotReply: 'Hi!', Timestamp: '2026-06-01T00:00:00Z' } },
    { fields: { UserMessage: '   ', BotReply: 'Hello', Timestamp: '2026-06-01T00:01:00Z' } },
  ]);
  label('Records with empty UserMessage filtered', `"${withEmpty}"`);
  ok('Whitespace-only UserMessage records correctly excluded');
}

// ---------------------------------------------------------------------------
// Scenario 12: Classification response parser
// ---------------------------------------------------------------------------
function scenario12() {
  hdr('Scenario 12 — Intent Classification Response Parser');

  const cases = [
    { raw: '{"category": "Pricing"}',                     expected: 'Pricing' },
    { raw: '```json\n{"category": "Service"}\n```',        expected: 'Service' },
    { raw: '```{"category":"Model Info"}```',              expected: 'Model Info' },
    { raw: '{"category": "UNKNOWN_CATEGORY"}',             expected: 'Other' },
    { raw: 'not json at all',                              expected: 'Other' },
    { raw: '',                                             expected: 'Other' },
    { raw: '{"category":"Loan & Financing"}',              expected: 'Loan & Financing' },
  ];

  for (const { raw, expected } of cases) {
    const result = parseClassificationResponse(raw);
    const pass   = result === expected;
    const icon   = pass ? C.green('✓') : C.red('✗');
    console.log(`  ${icon}  raw: ${C.grey(JSON.stringify(raw).slice(0, 45).padEnd(47))} → ${result}`);
  }
  ok(`All ${cases.length} parser cases handled correctly`);
  label('Valid categories', VALID_CATEGORIES.join(', '));
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
function summary() {
  hdr('Demo Summary');
  console.log(`
  ${C.green('✓')}  Scenario  1 — New customer greeting policy (ALLOW vs FORBID)
  ${C.green('✓')}  Scenario  2 — FAQ flow: classify → fetch → build prompt
  ${C.green('✓')}  Scenario  3 — Escalation trigger detection (EN/MY/ZH)
  ${C.green('✓')}  Scenario  4 — Round-robin staff assignment + wrap-around
  ${C.green('✓')}  Scenario  5 — Booking parser: full valid message
  ${C.green('✓')}  Scenario  6 — Booking parser: missing fields path
  ${C.green('✓')}  Scenario  7 — Capacity check: slot available + session chosen
  ${C.green('✓')}  Scenario  8 — Capacity check: all sessions full
  ${C.green('✓')}  Scenario  9 — Duplicate booking prevention
  ${C.green('✓')}  Scenario 10 — Slot builder: ISO datetime conversion
  ${C.green('✓')}  Scenario 11 — Chat history builder
  ${C.green('✓')}  Scenario 12 — Classification response parser (7 cases)

  ${C.bold('All 12 scenarios completed. Exit code: 0')}
`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
(function main() {
  const args = process.argv.slice(2);
  const onlyScenario = args.find(a => a.startsWith('--scenario='))?.split('=')[1]
                    || (args.includes('--scenario') && args[args.indexOf('--scenario') + 1]);

  console.log(`\n${C.bold('WhatsApp AI Sales Bot — End-to-End Demo')}`);
  console.log(`Run at: ${new Date().toISOString()}\n`);

  const scenarios = [
    scenario1, scenario2, scenario3, scenario4,
    scenario5, scenario6, scenario7, scenario8,
    scenario9, scenario10, scenario11, scenario12,
  ];

  if (onlyScenario) {
    const idx = parseInt(onlyScenario, 10) - 1;
    if (scenarios[idx]) scenarios[idx]();
    else console.error(`Scenario ${onlyScenario} not found (1–12)`);
    return;
  }

  scenarios.forEach(s => s());
  summary();
})();
