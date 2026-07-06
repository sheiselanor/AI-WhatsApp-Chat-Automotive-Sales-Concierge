# Architecture Documentation — WhatsApp AI Sales Bot

## 1. System Overview

This system automates first-line WhatsApp sales conversations and test ride bookings for a motorcycle dealership. It is built entirely on n8n as the orchestration layer, with Airtable as the data store, Google Calendar for booking management, and an LLM (via OpenRouter) for natural language understanding and generation.

The defining architectural choice is **polling over webhooks** for inbound message processing — Twilio writes incoming WhatsApp messages to an Airtable queue table, and n8n polls that table every 15 seconds rather than receiving a direct webhook callback for each message.

---

## 2. Why Polling Instead of Direct Webhooks?

A direct Twilio-to-n8n webhook would be the more conventional design. This system instead inserts an Airtable queue in between for several practical reasons:

- **Decoupling.** If n8n is restarted, redeployed, or briefly down, no inbound messages are lost — they simply queue up in Airtable until the next poll cycle picks them up.
- **Replayability.** Any message can be manually re-marked as unprocessed and re-run through the pipeline for debugging, without needing access to Twilio's original webhook payload.
- **Single source of truth.** The Raw Incoming table provides a durable audit log of every inbound message, independent of n8n's own execution history.
- **Simplicity of one-at-a-time processing.** By always pulling exactly one unprocessed record (sorted oldest-first), race conditions between concurrent executions are minimised.

The tradeoff is up to 15 seconds of added latency per message — acceptable for a sales chatbot use case where response time in the single-digit seconds is still well within customer expectations for WhatsApp.

---

## 3. Pipeline Walkthrough

### 3.1 Message Ingestion → Customer Lookup → History

```
Schedule Trigger (15s)
  → Search unprocessed Raw Incoming record (oldest first, limit 1)
  → Normalise fields (MessageSid, From, To, Body, ProfileName)
  → Mark Processed = true (prevents reprocessing)
  → Search Customers by phone number
        ├── New customer → Create Customers record
        └── Existing customer → Search Chatlogs
                                    → Filter empty messages
                                    → Sort oldest→newest
                                    → Take last 6 exchanges
                                    → Format as "👤 User: …\n🤖 Jasmin: …"
```

### 3.2 Intent Classification and FAQ Retrieval

```
Build classification prompt (includes chat history + current message)
  → Call LLM (temperature 0.1 — deterministic)
  → Parse JSON response: {"category": "..."}
        - Strip markdown code fences if present
        - Default to "Other" if parsing fails or category is unrecognised
  → Search Airtable FAQ table by Category
  → Format matched rows as "Q: ... A: ... Remarks: ..." text block
```

The classification step always runs, even for messages that will ultimately trigger a booking action — the booking Switch node intercepts before the FAQ pipeline completes if a clear booking action verb is detected.

### 3.3 Response Generation (the Jasmin Persona)

The single largest piece of logic in the system is the prompt assembly step. It combines:

1. **Greeting policy** — dynamically computed per message (see Section 4)
2. **Chat history** — injected verbatim, or a "new customer" note if absent
3. **FAQ context** — injected verbatim, or a "no matching FAQ" note
4. **Fixed personality and tone rules** — never changes between messages
5. **Fixed escalation rules** — the three exact fallback lines per language

This is intentionally NOT split into multiple LLM calls (e.g. one for tone, one for content) — a single well-structured system prompt with clear sections proved more reliable than chaining multiple smaller prompts, and is significantly cheaper and faster.

### 3.4 Delivery, Logging, and Escalation Gate

```
Send WhatsApp reply via Cloud API
  → Log exchange to Airtable Chatlogs (CustomerID, Intent, UserMessage, BotReply, Timestamp)
  → Check reply text for escalation trigger phrases
        ├── Match found → Group G: Human Escalation
        └── No match    → Group H: 1-Hour Follow-up
```

The escalation gate works on a **post-hoc text match** against the bot's own generated reply, rather than a separate classification step. Since the system prompt strictly constrains Jasmin to output one of exactly three fixed sentences when escalating, this string-matching approach is reliable without needing an additional LLM call.

---

## 4. Greeting Policy Logic

The greeting policy prevents Jasmin from either ignoring a genuine first-time hello, or annoyingly re-greeting a returning customer mid-conversation.

```
function detectGreetingPolicy(message, chatHistory):
    if chatHistory is not empty:
        return FORBID   # never re-greet someone with prior context

    stripped = strip_punctuation_and_whitespace(message).lowercase()
    if stripped in GREETING_WORDS:
        return ALLOW
    else:
        return FORBID
```

This two-condition check (no history AND greeting-only text) means a brand new customer who opens with a real question ("How much is the MT-09?") skips the greeting and goes straight to a helpful answer — matching the "no formal introductions" tone rule.

---

## 5. Escalation: Round-Robin Staff Assignment

```
1. Fetch all active staff (Status != "Inactive"), sort alphabetically by Name
2. Fetch all past Escalation Log records
3. If no past escalations exist:
       assign staff[0]
4. Else:
       find the most recent escalation record (by Time/createdTime)
       look up that staff member's index in the CURRENT sorted active list
       if found:
           assign staff[(index + 1) % length]   ← next staff, wraps around
       if not found (staff member removed since):
           assign staff[0]                       ← fallback
```

This design has one notable property: because the active staff list is re-sorted alphabetically on every run, adding or removing a staff member shifts everyone's position in the rotation. This is an accepted tradeoff for simplicity — round-robin fairness is approximate, not strictly guaranteed, across staff roster changes.

---

## 6. Booking System Architecture

### 6.1 Deterministic Parsing, Not LLM Parsing

The booking field extractor (`booking_parser.js`) is **intentionally regex-based, not LLM-based**. Structured fields like dates, times, and model names from a fixed list are far more reliably extracted with deterministic pattern matching than with an LLM, which can hallucinate plausible-looking but incorrect values. The LLM is reserved for the harder problem: deciding what's missing and writing a natural-sounding follow-up question.

### 6.2 The Two-Stage Field Validation

```
Stage 1 (deterministic): parseBookingDetails(message)
    → extracts action, model, date, time, license via regex
    → fields not found in the message are null

Stage 2 (LLM-assisted): Gate Required Fields
    → LLM receives the partially-parsed fields + chat history
    → LLM can fill gaps using context from earlier messages
      (e.g. customer said "MT-09" two messages ago)
    → LLM returns { status: "all_given" | "missing", ...fields }
    → If "missing": LLM also writes a single WhatsApp message
      asking for ALL missing fields at once (avoids multi-turn back-and-forth)
```

### 6.3 Capacity and Duplicate Checking

Two independent checks run against Google Calendar event data for the requested slot:

**Capacity** — Counts riders per session (S1/S2/S3) by parsing the session label out of each event's summary text. The session with the most remaining capacity is chosen automatically; the customer is never asked to pick a session number.

**Duplicate prevention** — Scans the ENTIRE calendar (not just the requested slot) for any existing event whose description contains the customer's phone number (primary) or name (fallback). This enforces "one booking per rider for the whole event," not just "one booking per slot."

For the Reschedule flow, the rider's own existing event is explicitly excluded from both checks (`excludePhone` parameter) — otherwise a customer trying to move their booking would always be flagged as a duplicate of themselves.

### 6.4 Brand-Mapped Confirmation Messages

Each motorcycle model is mapped to one of three indemnity form groups based on the distributor relationship. The booking confirmation prompt builder selects the correct form URL automatically based on the model the customer booked — the LLM never has to guess which form to link.

---

## 7. Data Model

### Airtable — 3 Bases

```
Base: AI Logs
├── Raw Incoming        — inbound message queue (Processed flag controls polling)
├── Customers           — CustomerID (phone) as primary key, Name
├── Chatlogs            — full conversation history, Intent label per turn
└── Escalation Logs     — Staff ID + Time, used for round-robin lookup

Base: FAQ
└── General             — Question, Answer, Remarks (escalation flag), Category

Base: Staff Directory
└── Staff                — Name, ID (phone), Status (Active/Inactive)
```

### Google Calendar

A single shared calendar account holds all test ride bookings as individual events. Each event's `description` field carries the structured booking metadata (customer name, phone, model, license type) that the capacity and duplicate checkers parse back out — there is no separate booking database table; Google Calendar IS the booking database.

---

## 8. Follow-Up Automation

```
After sending the main reply (non-escalation path):
  Wait 1 hour
  → Check Raw Incoming for any new message from this customer
    timestamped AFTER the bot's reply
        ├── Found  → customer already replied, no action needed
        └── Not found → generate and send an automated follow-up message
                          (re-engages customers who went quiet)
```

This follow-up uses the same FAQ + LLM response generation pipeline as the main flow, just triggered on a delay rather than immediately.

---

## 9. Operational Considerations

### Changing the AI model
All LLM calls reference a single model string (`x-ai/grok-4-fast`) passed as a parameter to each payload builder function. Swapping models means updating the default parameter in each `build*Payload()` function — there is no central model configuration object in this version, which is a known area for future refactoring.

### Updating event dates
Booking event dates are validated against an explicit array (`VALID_EVENT_DATES` / `validDates` parameter) rather than computed dynamically. For each new test ride event, this array must be updated along with any prompt text that references specific dates.

### FAQ content updates
FAQ rows can be edited directly in Airtable with no deployment required — the next message processing cycle picks up changes immediately, since FAQ lookup happens fresh on every classified message.
