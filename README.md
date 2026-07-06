# WhatsApp AI Sales Bot

A production-grade AI-powered WhatsApp sales assistant and test ride booking system built on n8n. Deployed for a multi-brand motorcycle dealership, it handles inbound customer enquiries 24/7, manages test ride bookings against Google Calendar, and routes complex requests to human staff via round-robin escalation.

---

## Overview

The bot operates as a polling pipeline rather than a live webhook — Twilio delivers inbound WhatsApp messages to an Airtable queue, and n8n polls every 15 seconds to process them asynchronously. This decoupled design makes the system resilient to transient failures and easy to inspect.

The AI persona ("Jasmin") is a warm, multilingual Malaysian sales advisor who replies naturally in whichever language the customer uses (English, Malay, or Mandarin Chinese).

---

## Architecture

```
Customer (WhatsApp)
      │
      ▼
Twilio WhatsApp
      │  writes to
      ▼
Airtable — Raw Incoming queue
      ▲
      │  polls every 15s
      ▼
n8n Workflow (141 nodes)
  │
  ├── A: Message Ingestion      fetch oldest unprocessed record → mark processed
  ├── B: Customer Management    lookup / create customer record
  ├── C: Conversation History   load last 6 exchanges → build ChatHistory string
  ├── D: Intent & FAQ           LLM classifies intent → fetch FAQ rows from Airtable
  ├── E: Response Generation    build Jasmin prompt → call Grok-4-Fast → format reply
  ├── F: Message Delivery       send via WhatsApp Cloud API → log to Airtable Chatlogs
  ├── G: Escalation             detect trigger phrases → round-robin staff assignment
  │                             → LLM chat summary → WhatsApp Business template
  ├── H: Follow-up              1-hour wait → check if customer replied → follow-up if not
  ├── I: Booking                parse details → validate fields → Calendar check
  │                             → capacity + duplicate check → create event → confirm
  ├── J: Reschedule             same as booking, deletes old event first
  └── K: Cancellation           find event by phone/name → delete → confirm
      │
      ├── Airtable (Customers, Chatlogs, Escalation Logs, FAQ)
      ├── Google Calendar (slot availability, event CRUD)
      └── OpenRouter → xAI Grok-4-Fast
```

---

## Key Features

| Feature | Details |
|---|---|
| **Multilingual replies** | Detects English / Malay / Mandarin and replies in-kind |
| **FAQ retrieval** | LLM classifies intent → Airtable FAQ lookup → context-injected reply |
| **Greeting policy** | Dynamically suppresses greeting prefix when customer asks a real question |
| **Test ride booking** | Full Book / Reschedule / Cancel lifecycle against Google Calendar |
| **Capacity enforcement** | 3 sessions × 5 riders = 15 max per hour slot; per-session tracking |
| **Duplicate prevention** | One booking per rider for entire event weekend (phone + name match) |
| **Round-robin escalation** | Finds last-assigned staff → assigns next in sorted list → wraps around |
| **Chat summary for staff** | LLM generates 3–4 sentence summary injected into escalation template |
| **1-hour follow-up** | Waits 1 hour after reply; sends follow-up only if customer did not respond |
| **Fully logged** | Every exchange written to Airtable Chatlogs with intent label |

---

## Workflow Groups

### A — Message Ingestion
Schedule Trigger (every 15s) → query Airtable Raw Incoming for oldest unprocessed record → mark as `Processed = true` → normalise field names.

### B — Customer Management
Lookup customer by phone number. New customer → create Airtable record. Existing → fetch chat history.

### C — Conversation History
Load all Chatlogs for customer → filter empty records → sort by timestamp → take last 6 exchanges → format as `👤 User: … 🤖 Jasmin: …`.

### D — Intent Classification & FAQ
Build classification prompt → call Grok (temp 0.1) → parse `{"category": "…"}` → search Airtable FAQ by category → concatenate as `Q: … A: … Remarks: …` block.

### E — Response Generation
Assemble full Jasmin system prompt with personality, language rules, escalation rules, greeting policy, chat history, and FAQ context → call Grok (temp 0.7) → extract reply text.

### F — Delivery & Logging
Send reply via WhatsApp Cloud API → write `CustomerID / UserMessage / BotReply / Intent / Timestamp` to Airtable Chatlogs → brief Wait node.

### G — Human Escalation
Check if reply contains any of the 3 fixed escalation phrases (EN/MY/ZH) → if yes: fetch active staff, find last escalation, pick next staff (round-robin) → LLM summarises chat → send WhatsApp Business template to staff.

### H — Follow-up Automation
1-hour Wait → check Raw Incoming for any new message from this customer → if none: generate follow-up via LLM → send → log.

### I — Test Ride Booking
Deterministic parser extracts `action / model / date / time / license` → Switch on action → load chat history → LLM validates all required fields (asks for ALL missing at once) → build ISO slot datetimes → check Google Calendar → capacity + duplicate check → create event → LLM writes confirmation with brand-correct indemnity form link.

### J — Reschedule
Same as Booking but deletes old calendar event before creating the new one. Duplicate check excludes the rider's current booking.

### K — Cancellation
Search all calendar events for customer's phone/name → delete matched event → LLM writes cancellation confirmation.

---

## Test Ride Business Rules

| Parameter | Value |
|---|---|
| Sessions per hour | 3 (S1, S2, S3) |
| Max riders per session | 5 |
| Max riders per hour | 15 |
| Max bookings per rider | 1 (entire event weekend) |
| Valid time slots | 10:00, 11:00, 12:00, 14:00, 15:00, 16:00 |
| Booking identifier | Phone number in Google Calendar event description |

---

## Tech Stack

| Layer | Technology |
|---|---|
| Automation | n8n (self-hosted) |
| Messaging | Twilio WhatsApp + WhatsApp Cloud API |
| AI / LLM | xAI Grok-4-Fast via OpenRouter |
| Database | Airtable (3 bases) |
| Calendar | Google Calendar API v3 |

---

## Project Structure

```
whatsapp-ai-sales-bot/
├── README.md
├── core/
│   ├── message_pipeline.js      # Groups A–F: ingestion → delivery
│   ├── chat_history.js          # Conversation history builder
│   ├── intent_classifier.js     # FAQ category classification logic
│   ├── prompt_builder.js        # Jasmin full prompt assembly
│   └── escalation.js            # Round-robin staff assignment + summary
├── booking-engine/
│   ├── booking_parser.js        # Deterministic field extractor (no LLM)
│   ├── slot_builder.js          # ISO datetime conversion
│   ├── capacity_checker.js      # Session capacity + duplicate prevention
│   └── confirmation_builder.js  # Brand-mapped confirmation prompt
├── escalation/
│   └── round_robin.js           # Staff rotation algorithm
├── demo/
│   └── demo_full_flow.js        # End-to-end demo (no live services needed)
├── tests/
│   └── test_results.md          # Test case results with demo output
└── docs/
    └── architecture.md
```

---

## Airtable Schema (3 Bases)

### Base 1 — AI Logs
| Table | Key Fields |
|---|---|
| Raw Incoming | MessageSid, From, To, Body, ProfileName, Processed (bool), processed_at, Timestamp |
| Customers | CustomerID (phone), Name |
| Chatlogs | CustomerID, Name, Intent, UserMessage, BotReply, Date, Timestamp |
| Escalation Logs | Staff ID, Time, CustomerID, CustomerName |

### Base 2 — FAQ
| Table | Key Fields |
|---|---|
| General | Question, Answer, Remarks, Category |

### Base 3 — Staff Directory
| Table | Key Fields |
|---|---|
| Staff | Name, ID (phone +60xxxxxxxxx), Status ("Active"/"Inactive") |

---

## Security Notes

- All API keys stored as n8n credential objects — never hardcoded in workflow JSON
- WhatsApp template must be pre-approved by Meta before escalation can send
- Google Calendar OAuth2 token requires periodic re-authorisation
- Airtable Personal Access Token scopes: `data.records:read`, `data.records:write`, `schema.bases:read`

---

## License

MIT License

---

## Author

Designed and built end-to-end as a client project. n8n workflow engineering, LLM prompt design, booking system, Google Calendar integration, and Airtable schema by [Your Name].
