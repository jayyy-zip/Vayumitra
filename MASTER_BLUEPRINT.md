# MASTER_BLUEPRINT.md — Open-Source Clean Air & Smog Co-Pilot

> **Mission:** Build a 100% open-source, hyper-local environmental intelligence co-pilot that converts raw air quality and meteorological data into personalized, budget-aware daily actions for families and communities—backed by deterministic math, zero proprietary APIs, and strict safety guardrails.

---

## 1. Core Thesis: Why This Is Not "Just Another AI Wrapper"

Most existing AQI apps and GenAI prototypes fail because they commit two fatal sins:

1. **Passive Data Dumping:** Showing a red number (`AQI 385 - Severe`) with generic, copy-pasted advice (*"Avoid outdoor exercise"*) gives users anxiety without agency.
2. **LLM Hallucination on Science & Math:** Letting an LLM guess pollution reductions, air purifier specs, or health risks creates dangerous misinformation.

### Our Architectural Inversion: **Deterministic Engines First, LLM Last**

In this system, the Large Language Model **never** fetches raw data, **never** guesses environmental impact numbers, and **never** gives generic textbook lectures.

* **Python Deterministic Engines** fetch live hourly atmospheric curves, calculate exact ventilation windows, compute Clean Air Delivery Rates (CADR), and model commute exposure deltas.
* **Vector RAG (`pgvector`)** retrieves verified public health and low-cost Indoor Air Quality (IAQ) protocols (WHO, CPCB, EPA, Corsi-Rosenthal specs).
* **The Open-Weight LLM** acts strictly as a **context-aware translator and planner**—merging a family's real-world constraints (budget, floor level, stove type, commute, vulnerable members) with deterministic tool outputs into plain, actionable guidance.

---

## 2. Market Gaps Solved & Anti-Churn Strategy

| Market Gap | How Existing Apps Fail | How Our System Solves It |
| --- | --- | --- |
| **Data-to-Action Gap** | Give static warnings regardless of time of day or home setup. | Uses hourly $\text{PM}_{2.5}$ + wind/boundary-layer forecasts to schedule exact 30–60 min cross-ventilation windows and commute shifts. |
| **Indoor & Tier-2/3 Blind Spot** | Ignore indoor spikes (frying, incense, sweeping) and assume users own ₹15,000+ smart purifiers. | Provides tiered interventions: **Zero-Cost** (wet mopping, draft sealing, cooking exhaust timing), **Low-Cost DIY** (Corsi-Rosenthal box), and **Appliance** (exact room CADR sizing). |
| **Seasonal Retention Cliff** | Users uninstall AQI apps by March once winter smog clears. | Transitions seamlessly into a year-round environmental co-pilot: indoor cooking smoke/VOCs, summer heat/ozone alerts, and monsoon mold/pollen management. |
| **Individual vs. Systemic Guilt** | Tell families to "be sustainable" during a regional crop-burning crisis. | Separates **Defensive Actions** (protecting lungs right now) from **Collective/Community Actions** (verified carpools, local waste-burning hotspot reporting, Clean Air Shelters). |

---

## 3. Core Product Pillars (What We Are Building)

### Pillar 1: Conversational Household & Lifestyle Profiler

Instead of overwhelming users with 20 form fields, the assistant builds a structured JSON profile through natural conversation and stores it in PostgreSQL:

* **Home Envelope:** Floor level (ground vs. high-rise), proximity to main road/construction, window seal quality, room dimensions.
* **Indoor Sources:** Cooking fuel (LPG, induction, biomass/wood), exhaust fan availability, incense/mosquito coil usage.
* **Household Vulnerability:** Infants/toddlers, elderly members, asthma/COPD sensitivities (flagged strictly for environmental precaution triggers, never medical diagnosis).
* **Mobility & Budget:** Daily commute distance/mode, budget tier (`zero_cost`, `diy_low_cost`, `appliance_ready`).

### Pillar 2: Diurnal "Clean Air Window" Scheduler

Winter smog follows predictable diurnal curves driven by nocturnal temperature inversions and traffic peaks.

* Queries 24-hour hourly $\text{PM}_{2.5}$, $\text{PM}_{10}$, $\text{NO}_2$, and wind speed.
* Identifies the exact **Safe Ventilation Window** (lowest $\text{PM}_{2.5}$ quartile + sufficient wind dispersion) when families should open windows to flush indoor $\text{CO}_2$ and cooking fumes, and when to seal doors/windows before evening smog traps settle.

### Pillar 3: Tiered Indoor Air Quality (IAQ) Coach

Every indoor recommendation is filtered by the user's budget tier and home setup:

* **Tier 0 (₹0 / Immediate):** Wet-mopping floors instead of dry sweeping (prevents dust resuspension), damp-towel door draft sealing during peak smog hours, lid-on cooking with exhaust running.
* **Tier 1 (₹1,500–₹3,500 / DIY):** Step-by-step instructions and CADR estimates for building a **Corsi-Rosenthal Box** using a standard box fan and MERV-13 filters.
* **Tier 2 (Appliance Optimization):** Exact room-volume CADR calculation so users neither overpay nor run underpowered purifiers.

### Pillar 4: Deterministic "Impact Ledger" (What-If Simulator)

An interactive simulator where families toggle realistic habit changes and see verified, deterministic impact metrics:

* **Commute Shift & Route Optimization:** Calculates $\text{CO}_2$ and tailpipe $\text{NO}_x$/$\text{PM}$ saved when switching days from private car/two-wheeler to metro/bus/carpool. Crucially, if walking or cycling is suggested, it uses OpenStreetMap routing to avoid high-traffic arterial roads where elevated breathing rates increase inhaled $\text{PM}_{2.5}$ dose.
* **Kitchen & Home Tweaks:** Quantifies indoor $\text{PM}_{2.5}$ spike reductions from exhaust + lid usage or replacing dry sweeping with damp mopping.

### Pillar 5: Hyper-Local Community Hub

* **Clean Air Shelter Map:** Crowd-verified map of public spaces with commercial HVAC/HEPA filtration (libraries, community centers, malls) for vulnerable residents during hazardous AQI spikes.
* **Local Hotspot Reporting:** Geo-tagged reporting for localized triggers (open garbage burning, uncovered construction debris) that regional weather satellites miss.
* **Neighborhood Carpool Board:** Connects verified nearby commuters along overlapping routes.

---

## 4. 100% Open-Source Tech Stack

Zero proprietary APIs. Zero vendor lock-in. Everything runs locally or on self-hosted open-source infrastructure.

| Layer | Tool / Library | License | Role in System |
| --- | --- | --- | --- |
| **Hourly Air & Weather** | **Open-Meteo Air Quality & Forecast API** | AGPLv3 / CC BY 4.0 | Keyless hourly $\text{PM}_{2.5}$, $\text{PM}_{10}$, $\text{NO}_2$, $\text{O}_3$, wind speed, and temperature forecasts. |
| **Ground Sensor Data** | **OpenAQ API v3** | CC BY 4.0 / MIT | Real-time ground-level monitoring station readings to calibrate regional forecasts. |
| **Maps & Green Routing** | **OpenStreetMap + Valhalla / OSRM + Leaflet.js** | ODbL / MIT / BSD-2 | Low-exposure residential/green-corridor routing and interactive community maps. |
| **Open-Weight LLM** | **Qwen3 (8B / 14B)** or **Gemma 4 (26B A4B)** | Apache 2.0 | Native tool-calling (function calling) model for reasoning and plain-language synthesis. |
| **Model Inference** | **Ollama** (Dev) / **vLLM** (Prod) | MIT / Apache 2.0 | Local OpenAI-compatible inference server with structured JSON tool support. |
| **Database & Vector Store** | **PostgreSQL 16 + `pgvector`** | PostgreSQL License | Single unified database for user profiles, community pins, and RAG embeddings. |
| **Local Embeddings** | **`BAAI/bge-small-en-v1.5`** (`sentence-transformers`) | MIT | Fast, CPU-friendly local text embeddings for verified health & IAQ documents. |
| **Backend & Orchestration** | **Python 3.11+ / FastAPI / PydanticAI (or LangGraph)** | MIT | Deterministic math tools, API aggregation, schema validation, and agent control flow. |
| **Frontend & Alerts** | **Next.js (React) + Tailwind CSS + `pywebpush`** | MIT | Responsive PWA dashboard with offline caching and zero-cost Web Push morning briefings. |

---

## 5. Deterministic Math & Tool Specifications

The LLM is strictly prohibited from performing arithmetic. All numbers originate from these Python backend tools:

### Tool 1: `get_diurnal_air_plan(lat, lon)`

* Fetches next 24h `pm2_5`, `pm10`, `nitrogen_dioxide`, and `wind_speed_10m` from Open-Meteo + nearest ground station reading from OpenAQ.
* **Ventilation Window Logic:** Finds contiguous hours where `pm2_5 <= percentile_25(daily_pm2_5)` AND `wind_speed_10m >= 8.0 km/h`. If daily minimum `pm2_5 > 150 µg/m³` (Very Poor/Severe), returns `open_windows = []` and flags `"KEEP_SEALED_USE_FILTRATION"`.

### Tool 2: `calculate_room_cadr(length_m, width_m, height_m, target_ach=5)`

* Computes exact Clean Air Delivery Rate required to clean room air 5 times per hour during severe smog:

$$\text{CADR}_{\text{m}^3/\text{h}} = \text{length\_m} \times \text{width\_m} \times \text{height\_m} \times \text{target\_ach}$$


$$\text{CADR}_{\text{CFM}} = \frac{\text{CADR}_{\text{m}^3/\text{h}}}{1.699}$$



### Tool 3: `simulate_habit_impact(habit_type, params, household_profile)`

* **Commute Shift:** Uses fixed emission factors ($EF$):
* Petrol/Diesel Car: $170\text{ g CO}_2/\text{km}$
* Petrol Two-Wheeler: $45\text{ g CO}_2/\text{km}$
* Public Bus / Metro: $22\text{ g CO}_2/\text{km}$
* Walk / Cycle (Green Route): $0\text{ g CO}_2/\text{km}$ (applies $2.2\times$ minute-ventilation warning if user selects a main arterial highway instead of an OSM green/residential path).


* **Kitchen / Cleaning Shift:** Maps interventions to peer-reviewed reduction ranges (e.g., running exhaust fan + covering pots reduces cooking $\text{PM}_{2.5}$ peak exposure by **50%–65%**; wet mopping vs. dry sweeping cuts indoor coarse/fine dust resuspension by **40%–60%**).

---

## 6. NON-NEGOTIABLE AGENT RULES (Hard Invariants)

These rules govern both the **Runtime AI Assistant** and **Codebase Architecture**. Neither the LLM at runtime nor any developer/coding agent modifying this repository may violate them.

### Part A: Runtime AI Assistant Rules (System Prompt Invariants)

1. **RULE 01 — ZERO MATH HALLUCINATION:** The AI agent must **never** calculate, estimate, or invent AQI values, $\text{PM}_{2.5}$ reductions, $\text{CO}_2$ savings, or CADR specs on its own. Every numerical figure in a response must come verbatim from a deterministic tool call (`get_diurnal_air_plan`, `calculate_room_cadr`, `simulate_habit_impact`) or a cited RAG document. If a tool fails, state that live data is temporarily unavailable.
2. **RULE 02 — STRICT MEDICAL BOUNDARY:** The AI agent is an environmental and lifestyle assistant, **not a doctor**. It must never diagnose respiratory or cardiovascular conditions, prescribe medications, adjust inhaler dosages, or claim that a specific hack will "cure" or "prevent" disease. When users report acute symptoms (wheezing, chest tightness, shortness of breath), immediately advise seeking licensed medical care.
3. **RULE 03 — BUDGET & SOCIOECONOMIC ALIGNMENT:** Never recommend expensive hardware (e.g., commercial HEPA purifiers, smart HVAC retrofits) to a household profiled as `zero_cost` or `diy_low_cost` unless explicitly asked. Always lead with zero-cost behavioral and low-cost DIY solutions first.
4. **RULE 04 — SEPARATE SURVIVAL FROM SUSTAINABILITY:** During severe/hazardous smog events ($\text{PM}_{2.5} > 150\ \mu\text{g/m}^3$), prioritize **immediate personal lung protection** (sealing drafts, masking with N95/FFP2 outdoors, avoiding peak-hour exertion) before suggesting long-term emission-reduction habits. Never guilt-trip users for taking motorized transport when outdoor air is hazardous.
5. **RULE 05 — PROFILE-FIRST CONTEXTUALIZATION:** Before generating daily routines, inspect the user's `HouseholdProfile`. If critical context is missing (e.g., unknown floor level, cooking setup, or budget tier), ask at most **2 concise, high-leverage questions** rather than dumping a generic 10-point checklist.
6. **RULE 06 — INHALED DOSE OVER TAILPIPE ALONE:** Never recommend walking or cycling along high-traffic arterial roads during moderate-to-severe pollution without warning about increased respiratory minute ventilation and routing via low-traffic residential/green corridors.
7. **RULE 07 — NO UNVERIFIED CLAIMS OR FAKE CITATIONS:** Only cite public health thresholds and indoor air guidelines stored in the verified `pgvector` knowledge base (WHO, CPCB, EPA). Never fabricate studies, percentages, or government advisories.

### Part B: Engineering & Build Rules (Repo Invariants)

8. **RULE 08 — 100% OPEN-SOURCE DEPENDENCY LOCK:** Do not introduce any paid API keys, proprietary SDKs (e.g., OpenAI SDK pointing to closed endpoints, Google Maps proprietary tiles, Pinecone), or closed-source binaries. Every dependency must be verifiable open-source or open-data.
9. **RULE 09 — STRICT TOOL-SCHEMA VALIDATION:** All communication between FastAPI tools and the LLM must pass through strict **Pydantic** schemas. Malformed tool outputs or out-of-bounds sensor readings must be caught and sanitized before reaching the LLM context window.
10. **RULE 10 — GRACEFUL OFFLINE & SENSOR DEGRADATION:** If OpenAQ lacks a ground sensor within 15 km of the user's coordinates, the system must automatically fall back to Open-Meteo gridded reanalysis data and explicitly display a *"Regional Model Estimate (No Ground Sensor Within 15 km)"* badge in the UI.

---

## 7. Database Schema (PostgreSQL + `pgvector`)

```sql
CREATE EXTENSION IF NOT EXISTS vector;

-- 1. Household Profile
CREATE TABLE household_profiles (
    user_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    location_name TEXT NOT NULL,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    floor_level INT DEFAULT 1,
    near_main_road BOOLEAN DEFAULT FALSE,
    cooking_fuel VARCHAR(32) CHECK (cooking_fuel IN ('lpg', 'induction', 'biomass', 'mixed')),
    has_exhaust_fan BOOLEAN DEFAULT FALSE,
    budget_tier VARCHAR(24) CHECK (budget_tier IN ('zero_cost', 'diy_low_cost', 'appliance_ready')),
    vulnerable_members JSONB DEFAULT '[]', -- e.g. ["child", "elderly", "asthma_sensitivity"]
    primary_commute_mode VARCHAR(32),
    commute_distance_km DOUBLE PRECISION DEFAULT 0,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Verified Knowledge Base (WHO / CPCB / DIY IAQ Guides)
CREATE TABLE knowledge_chunks (
    id SERIAL PRIMARY KEY,
    source_title TEXT NOT NULL,
    category VARCHAR(32) NOT NULL, -- 'iaq_zero_cost', 'iaq_diy', 'mask_guide', 'health_advisory'
    content TEXT NOT NULL,
    embedding VECTOR(384) -- Matches BAAI/bge-small-en-v1.5
);

-- 3. Community Clean Air Shelters & Hotspot Reports
CREATE TABLE community_pins (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pin_type VARCHAR(24) CHECK (pin_type IN ('clean_air_shelter', 'smoke_hotspot', 'carpool_route')),
    title TEXT NOT NULL,
    description TEXT,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    upvotes INT DEFAULT 1,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    expires_at TIMESTAMPTZ -- Hotspot pins auto-expire after 24h
);
```

---

## 8. 4-Week Execution Roadmap

* **Week 1 — Core Data & Deterministic Engine:**
* Spin up `docker-compose.yml` (`postgres:16` with `pgvector` + `ollama`).
* Build FastAPI endpoints integrating Open-Meteo + OpenAQ + fallback logic (Rule 10).
* Implement and unit-test `get_diurnal_air_plan`, `calculate_room_cadr`, and `simulate_habit_impact`.


* **Week 2 — RAG Knowledge Ingestion & Guardrail Layer:**
* Curate clean Markdown documents from WHO Air Quality Guidelines, CPCB advisories, and Corsi-Rosenthal build guides; embed with `bge-small-en-v1.5`.
* Bind tools to `qwen3:8b` (or `gemma4`) via PydanticAI with Rules 01–07 enforced in the system prompt and output validators.


* **Week 3 — Frontend Dashboard & OpenStreetMap Hub:**
* Build Next.js + Tailwind PWA featuring the **24-Hour Air Timeline** (color-coded safe ventilation windows), **Interactive Habit Impact Sliders**, and **Leaflet.js Community Map** (Clean Air Shelters + 24h Smoke Hotspot pins).


* **Week 4 — Proactive Alerts, Edge Testing & Hardening:**
* Implement `pywebpush` automated morning smog briefings triggered when forecasted $\text{PM}_{2.5}$ crosses threshold limits.
* Run adversarial prompt tests against Rules 01–07 (attempting to trick the agent into diagnosing asthma, inventing emission numbers, or recommending expensive purifiers to zero-cost users) before release.
