"""Rule-bounded Co-Pilot Q&A endpoint (Ollama with deterministic guardrail fallback)."""

from __future__ import annotations

from typing import Annotated

import httpx
from fastapi import APIRouter, Depends

from app.config import Settings
from app.routers import get_app_settings
from app.schemas.tools import CopilotAskRequest, CopilotAskResponse

router = APIRouter(prefix="/api/v1/copilot", tags=["copilot"])


def _build_deterministic_copilot_reply(payload: CopilotAskRequest) -> tuple[str, list[str]]:
    """Build a rule-grounded deterministic response when Ollama is unavailable."""
    q = payload.question.lower()
    pm25 = payload.current_pm2_5
    profile = payload.household_profile
    budget = profile.budget_tier.value if profile else "zero_cost"
    has_exhaust = profile.has_exhaust_fan if profile else False
    rules: list[str] = ["RULE_01_NO_INVENTED_MATH", "RULE_03_BUDGET_ALIGNED"]

    medical_terms = (
        "wheezing",
        "chest tightness",
        "shortness of breath",
        "chest pain",
        "asthma attack",
        "difficulty breathing",
    )
    if any(term in q for term in medical_terms):
        rules.append("RULE_02_MEDICAL_BOUNDARY")
        return (
            "Rule 02 Safety Notice: VayuMitra is not a doctor. Because acute respiratory symptoms "
            "were mentioned, please seek licensed medical care immediately rather than relying on "
            "air-quality tips.",
            rules,
        )

    if pm25 is not None and pm25 > 150.0:
        rules.append("RULE_04_SURVIVAL_PRIORITY")
        return (
            f"Survival Priority ({payload.city_name}, PM2.5: {pm25:.1f} µg/m³ > 150): Keep windows "
            "and door gaps sealed with damp cloths, wear a fitted N95/FFP2 mask outdoors, and "
            "avoid outdoor play or exertion.",
            rules,
        )

    if any(k in q for k in ("kid", "child", "play", "outside", "outdoor")):
        window_note = payload.safe_window_summary or "scheduled low-PM2.5 breeze hours"
        if pm25 is not None and pm25 > 90.0:
            return (
                f"In {payload.city_name} (PM2.5: {pm25:.1f} µg/m³), keep outdoor play short and "
                f"avoid main roads. Prefer indoor play until {window_note}.",
                rules,
            )
        return (
            f"In {payload.city_name}"
            + (f" (PM2.5: {pm25:.1f} µg/m³)" if pm25 is not None else "")
            + f", children can play outside briefly away from traffic, ideally during: {window_note}.",
            rules,
        )

    if any(k in q for k in ("cook", "tadka", "fry", "chimney", "kitchen", "stove")):
        exhaust_tip = (
            "Run your exhaust fan 2 minutes before cooking and keep lids on pots "
            "(cuts cooking PM2.5 peak by 50%-65%)."
            if has_exhaust
            else "Without a chimney/exhaust fan, cover pots with lids, crack only the kitchen "
            "window during frying, and close bedroom doors."
        )
        return exhaust_tip, rules

    if any(k in q for k in ("diy", "filter", "corsi", "2,000", "2000", "purifier")):
        if budget == "zero_cost":
            return (
                "Your profile is set to ₹0 Zero-Cost (Rule 03): start with wet mopping (-40% to "
                "-60% dust), damp-towel door sealing, and lid-on cooking. If you later opt for a "
                "₹1,500-₹3,500 DIY filter, tape 4 MERV-13 filters around an 18-inch box fan "
                "(Corsi-Rosenthal Box).",
                rules,
            )
        return (
            "DIY Corsi-Rosenthal Box (~₹2,200): tape 4 MERV-13 pleated filters into a cube with "
            "a cardboard base and mount an 18-inch box fan blowing upward. Use the Tab 3 CADR "
            "Sizer to match your room volume at 5 air changes/hour.",
            rules,
        )

    if any(k in q for k in ("walk", "cycle", "route", "commute")):
        rules.append("RULE_06_INHALED_DOSE")
        return (
            "Rule 06 Inhaled Dose Guidance: Avoid walking or cycling along busy arterial highways "
            "where higher breathing rates (2.2x) increase inhaled PM2.5. Choose quiet residential "
            "or green lanes during your safe ventilation window.",
            rules,
        )

    window_info = (
        payload.safe_window_summary
        or "Check Tab 1's 24-hour curve for the lowest-PM2.5 breeze window."
    )
    return (
        f"Current guidance for {payload.city_name}"
        + (f" (PM2.5: {pm25:.1f} µg/m³)" if pm25 is not None else "")
        + f": {window_info} Wet-mop floors instead of dry sweeping (-40% to -60% dust) and "
        "cover pots while cooking (-50% to -65% peak PM2.5).",
        rules,
    )


async def _query_ollama(
    settings: Settings,
    system_prompt: str,
    user_prompt: str,
) -> str | None:
    """Query local Ollama chat endpoint and return stripped assistant content or None."""
    try:
        async with httpx.AsyncClient(timeout=2.5) as client:
            resp = await client.post(
                f"{settings.ollama_base_url.rstrip('/')}/api/chat",
                json={
                    "model": settings.ollama_model,
                    "stream": False,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                },
            )
            if resp.status_code == 200:
                msg = ((resp.json() or {}).get("message") or {}).get("content", "").strip()
                return msg or None
    except httpx.HTTPError:
        return None
    return None


@router.post("/ask", response_model=CopilotAskResponse)
async def ask_copilot_endpoint(
    payload: CopilotAskRequest,
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> CopilotAskResponse:
    """Answer user questions via local Ollama with deterministic guardrail fallback."""
    fallback_answer, rules = _build_deterministic_copilot_reply(payload)

    if "RULE_02_MEDICAL_BOUNDARY" in rules:
        return CopilotAskResponse(
            answer=fallback_answer,
            source="deterministic_fallback",
            model="deterministic-guardrail",
            rules_applied=rules,
        )

    system_prompt = (
        "You are VayuMitra, an open-source hyper-local clean air assistant. "
        "Follow Rules 01-07 strictly: never invent numbers outside the provided context, "
        "never give medical diagnoses, respect the household's budget_tier, prioritize "
        "survival protection if PM2.5 > 150, and warn against arterial road exercise. "
        f"Reply concisely in 2-3 sentences in language='{payload.language}'."
    )
    profile_ctx = payload.household_profile.model_dump() if payload.household_profile else None
    context_block = (
        f"City={payload.city_name}, PM2.5={payload.current_pm2_5}, "
        f"Window={payload.safe_window_summary}, Profile={profile_ctx}"
    )

    ollama_msg = await _query_ollama(
        settings,
        system_prompt,
        f"Context: {context_block}\nQuestion: {payload.question}",
    )
    if ollama_msg:
        return CopilotAskResponse(
            answer=ollama_msg,
            source="ollama",
            model=settings.ollama_model,
            rules_applied=rules,
        )

    return CopilotAskResponse(
        answer=fallback_answer,
        source="deterministic_fallback",
        model="deterministic-guardrail",
        rules_applied=rules,
    )
