const { buildChatHistory } = require('../core/chat_history');
const { parseClassificationResponse, formatFaqBlock, buildClassificationPrompt } = require('../core/intent_classifier');
const { detectGreetingPolicy, containsEscalationTrigger } = require('../core/prompt_builder');
const { selectNextStaff } = require('../escalation/round_robin');
const { parseBookingDetails, detectAction, detectModel, detectTime, detectLicense } = require('../booking-engine/booking_parser');
const { checkCapacityAndDuplicates, detectSession, normalisePhone, normaliseName } = require('../booking-engine/capacity_checker');
const { buildSlot } = require('../booking-engine/slot_builder');

const VALID_DATES = ['2026-07-11','2026-07-12'];
let pass=0, fail=0;
const t0 = Date.now();
const timings = [];

function test(name, fn) {
  const s = Date.now();
  try { fn(); timings.push({name, status:'PASS', ms: Date.now()-s}); pass++; }
  catch(e) { timings.push({name, status:'FAIL', ms: Date.now()-s, err:e.message}); fail++; }
}
function assert(c, m) { if (!c) throw new Error(m || 'assertion failed'); }

// chat_history
const recs = [
  {fields:{UserMessage:'Hello',    BotReply:'Hi!',    Timestamp:'2026-06-01T09:00:00Z'}},
  {fields:{UserMessage:'Price?',   BotReply:'RM 65k', Timestamp:'2026-06-01T09:01:00Z'}},
  {fields:{UserMessage:'  ',      BotReply:'ok',     Timestamp:'2026-06-01T09:02:00Z'}},
];
test('buildChatHistory: formats 2 valid records, skips whitespace-only', () => {
  const h = buildChatHistory(recs);
  assert(h.includes('User: Hello'));
  assert(h.includes('Jasmin: Hi!'));
  assert(!h.includes('   '));
});
test('buildChatHistory: empty array returns empty string', () => assert(buildChatHistory([]) === ''));
test('buildChatHistory: null UserMessage skipped', () => {
  const r = [{fields:{UserMessage:null, BotReply:'x', Timestamp:'2026-06-01T00:00:00Z'}}];
  assert(buildChatHistory(r) === '');
});
test('buildChatHistory: takes last 6 of 8 records', () => {
  const many = Array.from({length:8}, (_,i) => ({fields:{UserMessage:'msg'+i, BotReply:'rep'+i, Timestamp:'2026-06-01T0'+i+':00:00Z'}}));
  const h = buildChatHistory(many);
  assert(!h.includes('msg0'));
  assert(h.includes('msg7'));
});

// intent_classifier
test('parseClassificationResponse: valid JSON', () => assert(parseClassificationResponse('{"category":"Pricing"}') === 'Pricing'));
test('parseClassificationResponse: strips markdown fences (json)', () => {
  const raw = '```json\n{"category":"Service"}\n```';
  assert(parseClassificationResponse(raw) === 'Service');
});
test('parseClassificationResponse: strips bare fences', () => {
  const raw = '```{"category":"Model Info"}```';
  assert(parseClassificationResponse(raw) === 'Model Info');
});
test('parseClassificationResponse: unknown category → Other', () => assert(parseClassificationResponse('{"category":"NOPE"}') === 'Other'));
test('parseClassificationResponse: empty string → Other', () => assert(parseClassificationResponse('') === 'Other'));
test('parseClassificationResponse: malformed JSON → Other', () => assert(parseClassificationResponse('not json') === 'Other'));
test('parseClassificationResponse: Loan & Financing', () => assert(parseClassificationResponse('{"category":"Loan & Financing"}') === 'Loan & Financing'));
test('formatFaqBlock: empty array → no matching message', () => assert(formatFaqBlock([]).includes('No matching FAQ found')));
test('formatFaqBlock: formats Q/A/Remarks', () => {
  const rows = [{fields:{Question:'Q?', Answer:'A.', Remarks:'Note'}}];
  const b = formatFaqBlock(rows);
  assert(b.includes('Q: Q?') && b.includes('A: A.') && b.includes('Remarks: Note'));
});
test('buildClassificationPrompt: includes user message', () => {
  const p = buildClassificationPrompt('How much is the MT-09?', '');
  assert(p.includes('MT-09'));
});

// prompt_builder
test('detectGreetingPolicy: greeting-only + no history → ALLOW', () => assert(detectGreetingPolicy('Hi', '') === 'ALLOW'));
test('detectGreetingPolicy: question → FORBID', () => assert(detectGreetingPolicy('How much is the RS 660?', '') === 'FORBID'));
test('detectGreetingPolicy: greeting + existing history → FORBID', () => assert(detectGreetingPolicy('hi', 'old chat') === 'FORBID'));
test('detectGreetingPolicy: HELLO uppercase', () => assert(detectGreetingPolicy('HELLO', '') === 'ALLOW'));
test('detectGreetingPolicy: assalamualaikum', () => assert(detectGreetingPolicy('assalamualaikum', '') === 'ALLOW'));
test('containsEscalationTrigger: EN phrase detected', () =>
  assert(containsEscalationTrigger('Let me ask one of our human team members to help you shortly') === true));
test('containsEscalationTrigger: MY phrase detected', () =>
  assert(containsEscalationTrigger('Saya akan minta staff kami bantu anda secepat mungkin') === true));
test('containsEscalationTrigger: normal reply → false', () =>
  assert(containsEscalationTrigger('The MT-09 starts from RM 65,888.') === false));
test('containsEscalationTrigger: empty string → false', () => assert(containsEscalationTrigger('') === false));

// round_robin
const staff = [
  {fields:{Name:'Ahmad', ID:'+60111', Status:'Active'}},
  {fields:{Name:'Lim',   ID:'+60133', Status:'Active'}},
  {fields:{Name:'Nurul', ID:'+60122', Status:'Active'}},
];
test('selectNextStaff: no logs → first staff (alpha)', () => {
  const r = selectNextStaff(staff, []);
  assert(r.staffName === 'Ahmad');
});
test('selectNextStaff: after Ahmad → Lim (alpha next)', () => {
  const logs = [{fields:{'Staff ID':'+60111', Time:'2026-01-01T00:00:00Z'}}];
  const r = selectNextStaff(staff, logs);
  assert(r.staffName === 'Lim');
});
test('selectNextStaff: after Nurul (last) → wraps to Ahmad', () => {
  const logs = [{fields:{'Staff ID':'+60122', Time:'2026-01-01T00:00:00Z'}}];
  const r = selectNextStaff(staff, logs);
  assert(r.staffName === 'Ahmad' && r.indexInList === 0);
});
test('selectNextStaff: missing staff → fallback to first', () => {
  const logs = [{fields:{'Staff ID':'+60999GONE', Time:'2026-01-01T00:00:00Z'}}];
  const r = selectNextStaff(staff, logs);
  assert(r.staffName === 'Ahmad');
});
test('selectNextStaff: empty staff throws', () => {
  let threw = false; try { selectNextStaff([], []); } catch { threw = true; }
  assert(threw);
});

// booking_parser
test('detectAction: book', () => assert(detectAction('I want to book a test ride') === 'book'));
test('detectAction: cancel', () => assert(detectAction('cancel my booking') === 'cancel'));
test('detectAction: reschedule', () => assert(detectAction('reschedule to 12 July') === 'reschedule'));
test('detectAction: info fallback', () => assert(detectAction('tell me about the MT-09') === 'info'));
test('detectAction: Malay cancel (batalkan)', () => assert(detectAction('batalkan booking saya') === 'cancel'));
test('detectModel: MT-09 detected', () => { const m = detectModel('book MT-09'); assert(m && m.name === 'MT-09'); });
test('detectModel: RS 660 detected', () => { const m = detectModel('I want RS 660'); assert(m && m.name === 'RS 660'); });
test('detectModel: no model → null', () => assert(detectModel('just browsing') === null));
test('detectTime: 2pm → 14:00', () => assert(detectTime('I want 2pm slot') === '14:00'));
test('detectTime: 10am → 10:00', () => assert(detectTime('10am session') === '10:00'));
test('detectTime: 16:00 → 16:00', () => assert(detectTime('at 16:00') === '16:00'));
test('detectLicense: full b', () => assert(detectLicense('i have full b license') === 'FULL B'));
test('detectLicense: b2', () => assert(detectLicense('my lesen b2') === 'B2'));
test('detectLicense: none → null', () => assert(detectLicense('no mention') === null));
test('parseBookingDetails: full valid message', () => {
  const r = parseBookingDetails('book MT-09 on 11 July at 2pm full b', VALID_DATES);
  assert(r.action === 'book');
  assert(r.model && r.model.name === 'MT-09');
  assert(r.requestedDate === '2026-07-11');
  assert(r.requestedTime === '14:00');
  assert(r.licenseType === 'FULL B');
});
test('parseBookingDetails: partial message — all nulls except action', () => {
  const r = parseBookingDetails('nak book test ride lah', VALID_DATES);
  assert(r.action === 'book' && r.model === null && r.requestedDate === null);
});
test('parseBookingDetails: throws on empty string', () => {
  let threw = false; try { parseBookingDetails(''); } catch { threw = true; }
  assert(threw);
});

// capacity_checker
const mockEvts = [
  {id:'e1', summary:'Test Ride S1 — Ahmad', description:'Phone: 60111111111', start:{dateTime:'2026-07-11T10:00:00+08:00'}, end:{dateTime:'2026-07-11T11:00:00+08:00'}},
  {id:'e2', summary:'Test Ride S2 — Priya', description:'Phone: 60144444444', start:{dateTime:'2026-07-11T10:00:00+08:00'}, end:{dateTime:'2026-07-11T11:00:00+08:00'}},
];
test('detectSession: S1', () => assert(detectSession('Test Ride S1 — Alice') === 'S1'));
test('detectSession: S3', () => assert(detectSession('Booking S3 John') === 'S3'));
test('detectSession: no label → null', () => assert(detectSession('random event') === null));
test('normalisePhone: strips non-digits', () => assert(normalisePhone('+60-12 345 6789') === '60123456789'));
test('normaliseName: lowercases and trims', () => assert(normaliseName('  Ahmad Razif  ') === 'ahmad razif'));
test('checkCapacityAndDuplicates: slot available, chooses S3', () => {
  const r = checkCapacityAndDuplicates({slotEvents:mockEvts, allEvents:mockEvts, customerPhone:'+60199999999', customerName:'New Rider'});
  assert(r.canBook === true && r.chosenSession === 'S3');
});
test('checkCapacityAndDuplicates: duplicate booking detected', () => {
  const r = checkCapacityAndDuplicates({slotEvents:mockEvts, allEvents:mockEvts, customerPhone:'+60111111111', customerName:'Ahmad'});
  assert(r.canBook === false && r.reason === 'duplicate_booking');
});
test('checkCapacityAndDuplicates: all sessions full', () => {
  const full = ['S1','S2','S3'].flatMap(s => Array.from({length:5}, (_,i) => ({
    id:'e_'+s+i, summary:'Test Ride '+s, description:'Phone: 6099'+s+i,
    start:{dateTime:'2026-07-11T10:00:00+08:00'}, end:{dateTime:'2026-07-11T11:00:00+08:00'},
  })));
  const r = checkCapacityAndDuplicates({slotEvents:full, allEvents:full, customerPhone:'+60177777777', customerName:'New'});
  assert(r.canBook === false && r.reason === 'capacity_full_hour_all_sessions');
});

// slot_builder
test('buildSlot: 10:00 → correct ISO +08:00', () => {
  const {startIso, endIso} = buildSlot('2026-07-11', '10:00');
  assert(startIso === '2026-07-11T10:00:00+08:00');
  assert(endIso   === '2026-07-11T11:00:00+08:00');
});
test('buildSlot: 14:00 → 15:00', () => {
  const {startIso, endIso} = buildSlot('2026-07-11', '14:00');
  assert(startIso.includes('14:00') && endIso.includes('15:00'));
});
test('buildSlot: 16:00 → 17:00', () => {
  const {endIso} = buildSlot('2026-07-12', '16:00');
  assert(endIso.includes('17:00'));
});
test('buildSlot: slotLabel human-readable', () => {
  const {slotLabel} = buildSlot('2026-07-11', '10:00');
  assert(slotLabel.includes('10:00 AM') && slotLabel.includes('11:00 AM'));
});
test('buildSlot: invalid date throws', () => {
  let threw = false; try { buildSlot('bad-date', '10:00'); } catch { threw = true; }
  assert(threw);
});
test('buildSlot: invalid time throws', () => {
  let threw = false; try { buildSlot('2026-07-11', 'badtime'); } catch { threw = true; }
  assert(threw);
});

// Output
timings.forEach(r => {
  const err = r.err ? ' | ' + r.err : '';
  console.log(r.status + ' | ' + r.name + ' | ' + r.ms + 'ms' + err);
});
const totalMs = Date.now() - t0;
console.log('\nResults: ' + pass + ' passed, ' + fail + ' failed, ' + (pass+fail) + ' total | ' + totalMs + 'ms');
