# Clean Air & Smog Co-Pilot — Week 1 Backend

Deterministic environmental engines, strict Pydantic v2 schemas (Rule 09), Open-Meteo + OpenAQ v3 integration with automatic 15 km fallback (Rule 10), and dual PostgreSQL/pgvector + SQLite repository adapters.

## Quickstart (Local Without Docker)

Requires Python 3.11+.

```bash
python3.11 -m venv .venv
source .venv/bin/activate
pip install -e "./backend[dev]"

# Run full unit & integration test suite (uses SQLite in-memory + mocked HTTP transport)
pytest

# Run API locally with SQLite adapter
uvicorn app.main:app --app-dir backend --reload
```

## Full Stack (Docker Compose: PostgreSQL 16 + pgvector + Ollama + API)

```bash
cp .env.example .env
docker compose up --build
```

PostgreSQL automatically executes [`db/init.sql`](../db/init.sql) on startup.

## Week 1 Deterministic Tools & Endpoints

- `GET /health` — DB dialect/connectivity and Ollama availability
- `GET /api/v1/air-plan?lat=28.6139&lon=77.2090` — Tool 1 (`get_diurnal_air_plan`)
- `POST /api/v1/tools/cadr` — Tool 2 (`calculate_room_cadr`)
- `POST /api/v1/tools/habit-impact` — Tool 3 (`simulate_habit_impact`)
- `POST/GET/PATCH /api/v1/profiles` — Household profile persistence
- `POST/GET /api/v1/community-pins` — Clean Air Shelters, 24h auto-expiring Smoke Hotspots, Carpool Routes
