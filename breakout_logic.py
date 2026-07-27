"""
breakout_logic.py — AI moderation and evaluation for Breakout Rooms.

Replaces: langchain-openai (ChatOpenAI), langchain-core (HumanMessage)
Uses instead: openrouter.await call_llm() via httpx
"""

import json
from sqlalchemy.orm import joinedload
from models import BreakoutRoom, BreakoutMessage, BreakoutEvaluation, BreakoutParticipant, Topic, User
from openrouter import call_llm, FAST_MODEL
from dotenv import load_dotenv

load_dotenv()


# ── Participant Manifest ───────────────────────────────────────────────────────

def _build_participant_manifest(room_id_pk: int, db) -> dict:
    """
    INDUSTRY PATTERN — Participant Manifest.

    Assembles a single, normalized identity record for every student in the room
    using ONE eager-loaded JOIN query. All downstream functions (transcript builder,
    prompt constructor, result serializer) reference this manifest by user_id key.

    This eliminates:
      - N+1 Query Problem: No repeated db.query(User).get(id) per message.
      - Null/missing name guessing: Every field has a verified fallback.
      - Name-collision ambiguity: URN is the stable unique key; display labels
        are always fully qualified (Name | URN | Sem-Section).

    Returns:
        dict[int, dict] — keyed by user_id
    """
    participants = (
        db.query(BreakoutParticipant)
        .filter_by(room_id=room_id_pk)
        .options(joinedload(BreakoutParticipant.room))
        .join(User, BreakoutParticipant.user_id == User.id)
        .add_entity(User)
        .all()
    )

    manifest = {}
    for bp, user in participants:
        full_name = (user.full_name or "").strip() or user.username or f"Student#{user.id}"
        urn       = (user.urn or "").strip()       or f"NO-URN-{user.id}"
        semester  = (user.semester or "").strip()  or "N/A"
        section   = (user.class_section or "").strip() or "N/A"
        batch     = (user.batch_year or "").strip()    or "N/A"

        display_label = f"{full_name} [URN:{urn} | Sem:{semester}, Sec:{section}]"

        manifest[user.id] = {
            "user_id":       user.id,
            "display_label": display_label,
            "full_name":     full_name,
            "urn":           urn,
            "semester":      semester,
            "class_section": section,
            "batch_year":    batch,
            "username":      user.username,
        }

    return manifest


# ── Moderation ─────────────────────────────────────────────────────────────────

def moderate_discussion(room_id: str, last_message: str, db) -> str | None:
    """
    Decides if the AI should intervene in the discussion.
    Uses the Participant Manifest so the moderator knows real student names.
    """
    room = db.query(BreakoutRoom).filter_by(room_id=room_id).first()
    if not room:
        return None

    manifest   = _build_participant_manifest(room.id, db)
    topic      = db.query(Topic).get(room.topic_id)
    topic_name = topic.name if topic else "General Discussion"

    messages = (
        db.query(BreakoutMessage)
        .filter_by(room_id=room.id)
        .order_by(BreakoutMessage.timestamp.desc())
        .limit(10)
        .all()
    )

    lines = []
    for m in reversed(messages):
        if m.user_id and m.user_id in manifest:
            speaker = manifest[m.user_id]["display_label"]
        elif m.user_id:
            speaker = f"Student#{m.user_id}"
        else:
            speaker = "AI Moderator"
        lines.append(f"{speaker}: {m.content}")
    transcript = "\n".join(lines)

    prompt = f"""You are an AI Moderator for a student small-group discussion on '{topic_name}'.

TRANSCRIPT (speaker format: Name [URN | Semester, Section]):
{transcript}

GOAL:
- SILENCE IS DEFAULT: If the students are doing great, on-topic, or actively discussing, you MUST return an EMPTY STRING. Do not intervene.
- ONLY intervene if the conversation is completely stalled, completely off-topic, or factually very wrong. Provide a SHORT nudge.
- Do NOT encourage them or say "great job". Just stay silent (return empty string) if they are doing well.

Response (nudge text OR empty string):"""

    try:
        nudge = call_llm(
            messages=[{"role": "user", "content": prompt}],
            model=FAST_MODEL,
            max_tokens=80,
            temperature=0.3,
        ).strip()
        return nudge if nudge else None
    except Exception as exc:
        print(f"[Moderator Error] {exc}")
        return None


def moderate_discussion_forced(room_id: str, db) -> str | None:
    """
    Guarantees a constructive nudge or discussion starter (used on manual host trigger).
    """
    room = db.query(BreakoutRoom).filter_by(room_id=room_id).first()
    if not room:
        return None

    manifest   = _build_participant_manifest(room.id, db)
    topic      = db.query(Topic).get(room.topic_id)
    topic_name = topic.name if topic else "General Discussion"

    messages = (
        db.query(BreakoutMessage)
        .filter_by(room_id=room.id)
        .order_by(BreakoutMessage.timestamp.desc())
        .limit(15)
        .all()
    )

    lines = []
    for m in reversed(messages):
        if m.user_id and m.user_id in manifest:
            speaker = manifest[m.user_id]["display_label"]
        elif m.user_id:
            speaker = f"Student#{m.user_id}"
        else:
            speaker = "AI Moderator"
        lines.append(f"{speaker}: {m.content}")
    transcript = "\n".join(lines)

    prompt = f"""You are an AI Moderator (Engagement Coach & Bloom's Taxonomy Analyst) for a student small-group discussion on the topic: '{topic_name}'.

TRANSCRIPT:
{transcript}

GOAL:
- Analyze the current transcript and provide a helpful, constructive nudge, guiding feedback, or a thought-provoking follow-up question to keep the discussion engaging and push students to think deeper (max 2 sentences).
- Do not repeat what they said. Address them or the topic directly.
- Be concise.

Response:"""

    try:
        nudge = call_llm(
            messages=[{"role": "user", "content": prompt}],
            model=FAST_MODEL,
            max_tokens=80,
            temperature=0.3,
        ).strip()
        return nudge or "Let's keep the discussion going! What are your thoughts on the topic?"
    except Exception as exc:
        print(f"[Forced Moderator Error] {exc}")
        return "Let's keep the discussion going! What are your thoughts on the topic?"


def generate_ai_chat_response(topic_name: str, message: str) -> str:
    """
    Acts as a NotebookLM-like participant in the chat.
    Answers direct questions about the topic or the discussion.
    """
    prompt = f"""You are an AI learning assistant (like Google NotebookLM) participating in a student breakout room.
The topic of discussion is: '{topic_name}'

A student just asked you or the group this:
"{message}"

Respond directly, concisely, and helpfully. Do not be overly verbose. Be encouraging.
Response:"""

    try:
        return call_llm(
            messages=[{"role": "user", "content": prompt}],
            model=FAST_MODEL,
            max_tokens=150,
            temperature=0.4,
        ).strip()
    except Exception as exc:
        print(f"[AI Chat Error] {exc}")
        return "I'm having trouble thinking right now, but please continue your discussion!"


# ── Bloom's Evaluation ─────────────────────────────────────────────────────────

def evaluate_breakout_session(room_id: str, db):
    """
    Performs a deep evaluation of the session using Bloom's Taxonomy.

    INDUSTRY PATTERN APPLIED:
    1. Build the Participant Manifest in ONE query before touching any messages.
    2. Build the transcript in a single pass using the manifest (zero per-row queries).
    3. Inject fully-qualified academic context (URN, semester, section) into the
       LLM prompt so the output is actionable for faculty — not just "Student A".
    4. Store results keyed by URN (stable, unique) rather than name (mutable).
    """
    room = db.query(BreakoutRoom).filter_by(room_id=room_id).first()
    if not room:
        return None

    topic      = db.query(Topic).get(room.topic_id)
    topic_name = topic.name if topic else "General Discussion"

    manifest = _build_participant_manifest(room.id, db)
    if not manifest:
        print(f"[Evaluator] No participants found for room {room_id}. Skipping.")
        return None

    messages = (
        db.query(BreakoutMessage)
        .filter_by(room_id=room.id)
        .order_by(BreakoutMessage.timestamp.asc())
        .all()
    )

    if len(messages) < 1:
        print(f"[Evaluator] Session {room_id} is completely empty. Skipping evaluation.")
        room.status = "completed"
        db.commit()
        return None

    transcript_lines = []
    for m in messages:
        if m.user_id and m.user_id in manifest:
            speaker = manifest[m.user_id]["display_label"]
        elif m.user_id:
            speaker = f"Student#{m.user_id}"
        else:
            speaker = "AI Moderator"
        transcript_lines.append(f"{speaker}: {m.content}")
    transcript = "\n".join(transcript_lines) or "NO DISCUSSION TOOK PLACE."

    roster_lines = [
        f"  - Name: {p['full_name']} | URN: {p['urn']} | "
        f"Semester: {p['semester']} | Section: {p['class_section']} | Batch: {p['batch_year']}"
        for p in manifest.values()
    ]
    roster_text  = "\n".join(roster_lines)
    num_students = len(manifest)

    _urn_list     = [p["urn"] for p in manifest.values()]
    urn_to_label = {p["urn"]: p["display_label"] for p in manifest.values()}
    label_map    = "\n".join(f"  {urn} → {label}" for urn, label in urn_to_label.items())

    prompt = f"""You are an expert educational AI evaluator reviewing a university breakout discussion session.

SESSION CONTEXT:
  Topic:            {topic_name}
  Total Students:   {num_students}

OFFICIAL STUDENT ROSTER (from the university database — use these EXACTLY):
{roster_text}

URN → DISPLAY LABEL MAP (for your reference):
{label_map}

SESSION TRANSCRIPT (speaker format: Full Name [URN | Semester, Section]):
{transcript}

EVALUATION RULES:
  1. Use ONLY the {num_students} students listed in the OFFICIAL ROSTER above.
  2. In 'student_participation', use each student's URN as the JSON key (NOT their name).
  3. If a student's name does not appear in the transcript, their value MUST be "Did not participate".
  4. If the transcript is empty or contains only greetings, set overall_score to 0.
  5. Bloom's Taxonomy scores are percentages (0–100) representing depth achieved.
  6. instructor_summary should be 2-3 sentences, professional, and faculty-facing.

TASK:
  - Score Bloom's Taxonomy levels achieved by the group as a whole.
  - Identify 3-5 key academic themes discussed.
  - Provide an overall quality score (0–100).
  - Write a concise instructor summary.
  - Summarize each student's individual contribution, keyed by their URN.

RESPONSE FORMAT — RETURN JSON ONLY, NO MARKDOWN FENCES:
{{
    "overall_score": <int 0-100>,
    "bloom_analysis": {{
        "Knowledge": <int>, "Comprehension": <int>, "Application": <int>,
        "Analysis": <int>, "Synthesis": <int>, "Evaluation": <int>
    }},
    "instructor_summary": "<2-3 sentence faculty-facing summary>",
    "key_themes": ["<theme_1>", "<theme_2>", "<theme_3>"],
    "student_participation": {{
        "<URN_of_student_1>": "<participation summary>",
        "<URN_of_student_2>": "<participation summary>"
    }}
}}"""

    try:
        raw        = call_llm(
            messages=[{"role": "user", "content": prompt}],
            model=FAST_MODEL,
            max_tokens=1000,
            temperature=0.1,
        ).strip()
        clean_json = raw.replace("```json", "").replace("```", "").strip()
        eval_data  = json.loads(clean_json)

        raw_participation = eval_data.get("student_participation", {})
        enriched = {}
        for urn, note in raw_participation.items():
            matched = next((p for p in manifest.values() if p["urn"] == urn), None)
            enriched[urn] = {
                "full_name":     matched["full_name"]     if matched else "Unknown",
                "urn":           urn,
                "semester":      matched["semester"]      if matched else "N/A",
                "class_section": matched["class_section"] if matched else "N/A",
                "batch_year":    matched["batch_year"]    if matched else "N/A",
                "note":          note,
            }

        evaluation = BreakoutEvaluation(
            room_id=room.id,
            overall_score=eval_data.get("overall_score", 0),
            bloom_analysis=eval_data.get("bloom_analysis", {}),
            instructor_summary=eval_data.get("instructor_summary", ""),
            key_themes=eval_data.get("key_themes", []),
            student_participation=enriched,
        )
        db.add(evaluation)
        room.status = "completed"
        db.commit()

        print(f"[Evaluator] Session {room_id} evaluated. Score: {evaluation.overall_score}/100")
        return evaluation

    except json.JSONDecodeError as exc:
        print(f"[Evaluator] JSON parse error for room {room_id}: {exc}")
        room.status = "completed"
        db.commit()
        return None
    except Exception as exc:
        err_str = str(exc)
        if "402" in err_str or "credits" in err_str.lower():
            print(f"[Evaluator] OpenRouter credits exhausted for room {room_id}.")
        else:
            print(f"[Evaluator] Unexpected error for room {room_id}: {exc}")
        try:
            room.status = "completed"
            db.commit()
        except Exception:
            pass
        return None
