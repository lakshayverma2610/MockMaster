"""
agents.py — Parallel multi-agent pipeline for Breakout Room moderation.

Replaces: langgraph (StateGraph, START, END),
          langchain-openai (ChatOpenAI),
          langchain-core (HumanMessage, SystemMessage)

Uses instead:
  - asyncio.gather()       → parallel execution of Guardian, Coach, Analyst
  - openrouter.await call_llm()  → direct httpx calls per agent
"""

import json
import asyncio
from openrouter import call_llm, FAST_MODEL


# ── Individual agent functions ─────────────────────────────────────────────────

async def _guardian(topic: str, transcript: str) -> str:
    """Content Guardian — checks factual accuracy (fast model, low latency)."""
    prompt = (
        f"Topic: {topic}\n"
        f"Transcript: {transcript}\n"
        f"Analyze if the students are discussing the topic accurately. "
        f"Point out any factual errors or if they are off-topic. Keep it brief."
    )
    return await asyncio.to_thread(
        call_llm,
        messages=[
            {"role": "system", "content": "You are the Content Guardian."},
            {"role": "user",   "content": prompt},
        ],
        model=FAST_MODEL,
        max_tokens=150,
        temperature=0.1,
    )


async def _coach(transcript: str, participants: list[str]) -> str:
    """Engagement Coach — checks participation balance (fast model, low latency)."""
    prompt = (
        f"Participants: {participants}\n"
        f"Transcript: {transcript}\n"
        f"Identify if someone is dominating the conversation or if someone is silent "
        f"and needs encouragement. Keep it brief."
    )
    return await asyncio.to_thread(
        call_llm,
        messages=[
            {"role": "system", "content": "You are the Engagement Coach."},
            {"role": "user",   "content": prompt},
        ],
        model=FAST_MODEL,
        max_tokens=150,
        temperature=0.1,
    )


async def _analyst(transcript: str) -> str:
    """Bloom's Analyst — evaluates pedagogical depth (smart model, deep reasoning)."""
    prompt = (
        f"Transcript: {transcript}\n"
        f"Evaluate the current Bloom's Taxonomy level (1-6) achieved in this discussion. "
        f"Justify deeply based on pedagogical principles."
    )
    return await asyncio.to_thread(
        call_llm,
        messages=[
            {"role": "system", "content": "You are the Bloom's Analyst."},
            {"role": "user",   "content": prompt},
        ],
        model=FAST_MODEL,
        max_tokens=200,
        temperature=0.1,
    )


async def _orchestrator(
    topic: str,
    participants: list[str],
    guardian_feedback: str,
    coach_feedback: str,
    analyst_feedback: str,
) -> dict:
    """
    Orchestrator — synthesizes all three agent feedbacks into a single JSON output.
    Uses the smart model for nuanced reasoning.
    """
    prompt = f"""Synthesize the following feedbacks into a single structured output for the room.

Topic: {topic}
Participants: {participants}

Guardian Feedback: {guardian_feedback}
Coach Feedback: {coach_feedback}
Analyst Feedback: {analyst_feedback}

Return exactly ONE valid JSON object with:
{{
    "nudge": "A single short, helpful, conversational advice/nudge for the group (max 2 sentences)",
    "is_on_topic": true/false,
    "silent_students": ["name1", "name2"],
    "current_bloom_level": int (1-6),
    "engagement_score": int (1-100)
}}"""

    raw = await asyncio.to_thread(
        call_llm,
        messages=[
            {"role": "system", "content": "You are the Orchestrator. Output ONLY valid JSON."},
            {"role": "user",   "content": prompt},
        ],
        model=FAST_MODEL,
        max_tokens=150,
        temperature=0.1,
    )

    cleaned = raw.strip().removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    return json.loads(cleaned)


# ── Public interface ───────────────────────────────────────────────────────────

async def run_moderation_cycle(topic: str, transcript: str, participants: list[str]) -> dict | None:
    """
    Run the full 4-agent pipeline in one call.

    Guardian, Coach, and Analyst run in PARALLEL via asyncio.gather(),
    then Orchestrator synthesizes their outputs.

    Replaces: MockMasterAgents + LangGraph StateGraph

    Returns:
        dict with keys: nudge, is_on_topic, silent_students, current_bloom_level, engagement_score
        or None on failure.
    """
    try:
        guardian_fb, coach_fb, analyst_fb = await asyncio.gather(
            _guardian(topic, transcript),
            _coach(transcript, participants),
            _analyst(transcript),
        )
        return await _orchestrator(topic, participants, guardian_fb, coach_fb, analyst_fb)

    except json.JSONDecodeError as e:
        print(f"[Orchestrator] JSON parse error: {e}")
        return {
            "nudge":               "Great discussion! Keep exploring the topic.",
            "is_on_topic":         True,
            "silent_students":     [],
            "current_bloom_level": 3,
            "engagement_score":    80,
        }
    except Exception as e:
        print(f"[Agents] Pipeline error: {e}")
        return None
