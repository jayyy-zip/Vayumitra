# INTERACTIVE_UX_BLUEPRINT.md — Making VayuMitra Effortless for Local Families

> **Design North Star ("The 5-Second Kitchen-Table Test"):** A parent, student, or grandparent in Chikhli, Akola, Pune, or Delhi should open VayuMitra and know **exact actions to take right now within 5 seconds**—without reading instructions, creating an account, or understanding technical terms like $\text{PM}_{2.5}$ or $\text{CADR}$.

---

## 1. Frictionless Onboarding (Zero-Typing First Experience)

Technical sliders and multi-field forms intimidate everyday users. Replace cold configuration with **1-Tap Visual Presets** and a **3-Step Guided Wizard**:

### A. One-Tap "My Home Type" Cards
Instead of asking users to configure floor level, road proximity, and fuel type separately on first visit, offer 4 visual cards at the top of **My Home & IAQ Coach**:
1. **🏘️ Ground / 1st Floor Near Main Road** (`floor: 1, near_road: true, fuel: lpg`) — Automatically prioritizes dust-trapping wet mopping and draft sealing.
2. **🏢 High-Rise Apartment (4th+ Floor)** (`floor: 6, near_road: false, fuel: lpg`) — Focuses on cross-ventilation wind timing and kitchen exhaust.
3. **🏡 Semi-Urban / Village Home** (`floor: 0, near_road: false, fuel: mixed`) — Prioritizes zero-cost ventilation windows and chulha/biomass smoke isolation.
4. **👶 Family with Toddlers or Elders** (`vulnerable: ["child", "elderly"]`) — Activates the "Clean Air Safe Room" protocol and stricter $\text{PM}_{2.5}$ alerts.

### B. Interactive 3-Question Welcome Drawer (First-Time Visit Only)
Show a lightweight, dismissible 3-step card on first open:
* **Step 1:** *"Where is your home?"* → Big **[📍 Use My GPS]** button + 1-tap city pills.
* **Step 2:** *"Who lives with you?"* → Tap icons for **Kids**, **Elders (60+)**, or **Breathing Sensitivity**.
* **Step 3:** *"What is your budget for air fixes?"* → **₹0 Free Habits** vs. **₹2,000 DIY Filter** vs. **Air Purifier**.

---

## 2. High-Tactility Micro-Interactions & Visual Storytelling

### A. Live Countdown Timer on Safe Ventilation Windows
Instead of only displaying *"Open windows between 2:00 PM & 4:00 PM"*, show a live ticking status pill:
* **When inside a Safe Window:** `🟢 OPEN WINDOWS NOW • 1 hr 24 mins remaining before smog rises`
* **When approaching a Safe Window:** `🟡 SAFE WINDOW OPENS IN 45 MINS • Get ready to air out kitchen`
* **When Sealed (Peak Smog / Rule 04):** `🔴 KEEP DOORS SEALED • Next safe breeze expected tomorrow at 2:00 PM`

### B. Relatable Everyday Metaphors in the Impact Ledger
Raw numbers like `7.1 kg CO2 saved` or `−53% PM2.5` feel abstract. Pair every deterministic number with a visual real-world comparison:
* **Commute Savings:** Show *"Saves ₹420/week in fuel + avoids smoke equal to 18 cigarettes/month"* alongside exact $\text{CO}_2$ kilograms.
* **Room CADR Sizer:** Draw a visual **2D room box** that scales dynamically as the user drags Length/Width sliders, showing how many DIY Corsi-Rosenthal fans fit inside.

### C. Daily "Clean Air Habit Checklist" (Local Gamification)
Add a 3-item interactive tap-to-check card on the main screen (saved in `localStorage` with a daily streak counter):
* `[ ]` **Checked today's safe window** before opening balcony/front doors
* `[ ]` **Used wet mop** instead of dry broom in living areas
* `[ ]` **Turned on kitchen exhaust / opened kitchen window** while cooking
* Completing all 3 triggers a subtle emerald badge: *"Your home's indoor dust load is ~50% lower today!"*

---

## 3. True Local Accessibility (Voice + Regional Languages)

Many elderly family members and local residents prefer listening or speaking in **Marathi (मराठी)** or **Hindi (हिंदी)** rather than reading small English text.

### A. Zero-Cost Voice Readout ("Listen to Today's Plan" / "आजचा सल्ला ऐका")
Use the browser's built-in **Web Speech API** (`window.speechSynthesis` — 100% open web standard, zero API keys, works offline) to add a prominent **[🔊 Listen in Marathi / Hindi / English]** button on the Hero Card.

### B. Full `i18n` Dictionary Coverage
Expand the **Simple Local Mode** toggle so that **100% of UI cards, buttons, tool labels, and DIY Corsi-Rosenthal steps** switch seamlessly between English and conversational Marathi/Hindi—avoiding stiff textbook translations in favor of everyday household words (e.g., *"ओला फडका"* instead of *"आर्द्र स्वच्छता"*).

### C. One-Tap WhatsApp Family Alert Share
Local families coordinate daily routines on WhatsApp. Add a **[📲 Share on WhatsApp]** button next to the Hero Directive that opens `https://wa.me/?text=...` with a crisp, pre-formatted message.

---

## 4. Wiring Your FastAPI Backend (`127.0.0.1:8000`) Seamlessly

Your FastAPI backend (`Clean Air & Smog Co-Pilot API`) already exposes `/api/v1/air-plan`, `/api/v1/tools/cadr`, `/api/v1/tools/habit-impact`, `/api/v1/profiles`, and `/api/v1/community-pins`.

---

## 5. Offline Resilience & Installable PWA Setup

1. **Smart Local Cache (`localStorage`):** Cache the last fetched 24-hour Open-Meteo forecast with a timestamp (`cached_at`).
2. **Add-to-Home-Screen Manifest (`manifest.json`):** Include a lightweight PWA manifest with `display: "standalone"` and `theme_color: "#14171A"`.

---

## 6. NON-NEGOTIABLE UX & AGENT RULES (Interactive Guardrails)

1. **UX RULE 01 — 3-TAP MAXIMUM DEPTH:** No core action may ever be buried more than **2 taps/clicks** away from the home screen.
2. **UX RULE 02 — ZERO MANDATORY LOGIN WALL:** Full access immediately upon opening the app.
3. **UX RULE 03 — MOBILE-FIRST 360px VIEWPORT GUARANTEE:** Every card, SVG chart, slider, and modal renders cleanly down to `360px` with minimum `44px × 44px` touch targets.
4. **UX RULE 04 — INSTANT DETERMINISTIC FEEDBACK (< 50ms):** Sliders and budget-tier toggles update immediately on the client.
5. **UX RULE 05 — GRACEFUL BACKEND DEGRADATION:** Silently falls back to direct keyless Open-Meteo APIs and client-side deterministic math if `127.0.0.1:8000` is unreachable.
