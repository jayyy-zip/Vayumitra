<div align="center">

# 🌬️ VayuMitra
### Open-Source Clean Air & Smog Co-Pilot

**Deterministic Atmospheric Math • Hyper-Local Ventilation Windows • Multilingual Family IAQ Coach**

[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-14171A?style=flat-square&logo=python&logoColor=10B981)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115%2B-14171A?style=flat-square&logo=fastapi&logoColor=10B981)](https://fastapi.tiangolo.com/)
[![PostgreSQL + pgvector](https://img.shields.io/badge/PostgreSQL_16-pgvector-14171A?style=flat-square&logo=postgresql&logoColor=10B981)](https://github.com/pgvector/pgvector)
[![Ollama](https://img.shields.io/badge/LLM-Ollama_Qwen3%2FGemma4-14171A?style=flat-square)](https://ollama.com/)
[![Open-Meteo & OpenAQ](https://img.shields.io/badge/Data-Open--Meteo_%2B_OpenAQ_v3-10B981?style=flat-square&labelColor=14171A)](https://open-meteo.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-10B981?style=flat-square&labelColor=14171A)](#license)

[Launch Quickstart](#-quickstart) · [Architecture](#-architecture-deterministic-first-llm-last) · [API Playground](#-api-endpoints--curl-examples)

</div>

---

> **Core Thesis:** Most AQI apps dump red numbers without actionable steps. **VayuMitra** puts deterministic Python engines first—computing exact safe cross-ventilation windows, room CADR sizing, and commute/indoor exposure deltas—while keeping open-weight LLMs strictly bounded by safety guardrails.

---

## ✨ Key Capabilities

| Pillar | What It Does | Status |
| :--- | :--- | :--- |
| 🟢 **Diurnal Clean-Air Windows** | Merges hourly `pm2_5`, `pm10`, `no2` & `wind_speed_10m` to schedule contiguous safe ventilation windows (or triggers `KEEP_SEALED_USE_FILTRATION` above 150 µg/m³). | Live |
| 📡 **15 km Ground Calibration** | Calibrates with nearest **OpenAQ v3** ground station within 15 km; automatically degrades to Open-Meteo regional estimates with an explicit UI badge when unavailable. | Live |
| 🏠 **Budget-Tiered IAQ Coach** | 1-tap home presets + 30s profiler tailoring guidance across `zero_cost` (wet mopping, draft sealing), `diy_low_cost` (Corsi-Rosenthal box), and `appliance_ready`. | Live |
| 🧮 **CADR & Impact Ledger** | Real-time 2D room-box CADR sizer (`m³/h` & `CFM`), commute $\text{CO}_2$/₹ fuel savings, and inhaled-dose warnings along arterial roads. | Live |
| 🗣️ **Local Voice, i18n & PWA** | Full **English / मराठी / हिंदी** switcher, Web Speech API readout (`speechSynthesis`), WhatsApp alert sharing, `localStorage` offline cache, and `manifest.json`. | Live |
| 📍 **Community Hub** | OpenStreetMap + Leaflet map for Clean Air Shelters, 24h auto-expiring Smoke Hotspots, and Neighborhood Carpools. | Live |

---

## 🏗️ Architecture: Deterministic First, LLM Last

```mermaid
flowchart LR
    UI["VayuMitra PWA<br/>(EN / मराठी / हिंदी + Leaflet)"] -->|"REST + JSON"| API["FastAPI Backend<br/>(Strict Pydantic v2)"]
    API -->|"Hourly AQ + Wind"| OM["Open-Meteo APIs<br/>(Keyless Open Data)"]
    API -->|"Nearest Station ≤ 15 km"| OAQ["OpenAQ v3 API<br/>(Auto-Fallback)"]
    API -->|"Pure Math"| ENG["Deterministic Engines<br/>(Windows, CADR, CO2)"]
    API -->|"Async ORM"| DB[("PostgreSQL 16 + pgvector<br/>or Local SQLite Adapter")]
    API -->|"Bounded Context"| LLM["Ollama (qwen3:8b)<br/>+ Guardrail Fallback"]
```

---

## 🚀 Quickstart

<details open>
<summary><b>Option A — Local Run Without Docker (SQLite Adapter + Live Open-Meteo)</b></summary>

Requires **Python 3.11+**.

```bash
python3.11 -m venv .venv
source .venv/bin/activate
.venv/bin/pip install -e "./backend[dev]"

# Start API + Interactive Web App at http://127.0.0.1:8000
.venv/bin/uvicorn app.main:app --app-dir backend --reload
```

Open **`http://127.0.0.1:8000`** for the VayuMitra UI or **`http://127.0.0.1:8000/docs`** for OpenAPI Swagger docs.

</details>

<details>
<summary><b>Option B — Full Stack via Docker Compose (PostgreSQL 16 + pgvector + Ollama + API)</b></summary>

```bash
cp .env.example .env
docker compose up --build
```

- PostgreSQL initializes [`db/init.sql`](db/init.sql) (`household_profiles`, `knowledge_chunks`, `community_pins`) automatically on first start.
- Pull your local model inside the Ollama container: `docker exec -it cleanair_ollama ollama pull qwen3:8b`.

</details>

---

## 🔌 API Endpoints & cURL Examples

<details>
<summary><b>Explore Endpoints (Click to Expand)</b></summary>

| Method & Path | Description | Try It |
| :--- | :--- | :--- |
| `GET /` | Interactive VayuMitra Web App (PWA) | `open http://127.0.0.1:8000` |
| `GET /health` | DB dialect/status & Ollama reachability | `curl http://127.0.0.1:8000/health` |
| `GET /api/v1/air-plan` | 24h diurnal curve, windows & 15 km badge | `curl "http://127.0.0.1:8000/api/v1/air-plan?lat=28.6139&lon=77.2090"` |
| `POST /api/v1/tools/cadr` | Exact room CADR (`m³/h` & `CFM`) | `curl -X POST http://127.0.0.1:8000/api/v1/tools/cadr -H "Content-Type: application/json" -d '{"length_m":4,"width_m":5,"height_m":3,"target_ach":5}'` |
| `POST /api/v1/tools/habit-impact` | Commute CO₂ & indoor PM₂.₅ simulator | `curl -X POST http://127.0.0.1:8000/api/v1/tools/habit-impact -H "Content-Type: application/json" -d '{"habit_type":"wet_mopping_over_dry_sweeping","params":{"sessions_per_week":7}}'` |
| `POST /api/v1/copilot/ask` | Rule-bounded Ollama / deterministic Q&A | `curl -X POST http://127.0.0.1:8000/api/v1/copilot/ask -H "Content-Type: application/json" -d '{"question":"Can kids play outside right now?","city_name":"Pune","current_pm2_5":42}'` |
| `POST/GET/PATCH /api/v1/profiles` | Household profile CRUD | — |
| `POST/GET /api/v1/community-pins` | Shelters, 24h Smoke Hotspots & Carpools | — |

</details>

---

## 🛡️ Guardrails & Engineering Invariants

<details>
<summary><b>Built-In Safety & Reliability Rules (Zero Compromises)</b></summary>

- **Zero Math Hallucination:** Every pollutant value, CADR capacity, and CO₂ metric originates from deterministic Python code or curated guidelines—never LLM guesses.
- **Strict Medical Boundary:** Acute symptoms (*wheezing, chest tightness, shortness of breath*) trigger immediate referral to licensed medical care.
- **Budget-First Filtering:** `zero_cost` profiles never receive commercial hardware pitches.
- **Survival Priority (`PM2.5 > 150`):** Severe smog disables ventilation windows and prioritizes sealing + N95/FFP2 protection.
- **100% Open-Source Stack:** Zero paid APIs, zero proprietary SDKs, and seamless fallback between PostgreSQL/`pgvector`, SQLite, OpenAQ, and Open-Meteo.

</details>

---

## 🧪 Verification & Project Layout

```bash
# Lint & static checks
.venv/bin/ruff check --config backend/pyproject.toml backend

# Unit + integration test suite (Python + JS)
.venv/bin/pytest -c backend/pyproject.toml -v backend/tests
node --test frontend/tests/*.mjs
```

<details>
<summary><b>Repository Structure</b></summary>

```text
.
├── .github/workflows/ci.yml     # Automated ruff, pytest & node test gate
├── docker-compose.yml           # pgvector:pg16 + ollama + FastAPI
├── render.yaml                  # Render Docker Blueprint
├── db/init.sql                  # Relational + 384-d vector schema
├── frontend/
│   ├── index.html               # Accessible semantic HTML5 PWA shell
│   ├── manifest.json            # Standalone PWA manifest
│   ├── css/styles.css           # Styles & WCAG focus-visible rules
│   ├── js/                      # Modular ES modules (config, api, calculators, chart, map, ui, tools-ui, app)
│   └── tests/                   # Node built-in JS unit tests
└── backend/
    ├── Dockerfile
    ├── pyproject.toml
    ├── requirements.txt
    ├── app/
    │   ├── main.py              # FastAPI + configured CORS + static mounts
    │   ├── config.py            # Environment settings & ALLOWED_ORIGINS
    │   ├── routers/             # Modular endpoints (system, air_plan, tools, profiles, community, copilot)
    │   ├── db/                  # SQLAlchemy async models & repositories
    │   ├── schemas/             # Strict Pydantic v2 schemas
    │   └── services/            # Open-Meteo/OpenAQ clients, validation & math engines
    └── tests/                   # Engine, fallback, guardrail & API tests
```

</details>

---

## 📄 License

<a id="license"></a>Released under the **MIT License**. Built with 100% open-source tools and open atmospheric data.
