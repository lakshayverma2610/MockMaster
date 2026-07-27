from fastapi import APIRouter, Depends, Request, Form, File, UploadFile
from sqlalchemy.orm import Session
from database import get_db
import models
from interview_engine import ask_question as engine_ask
from evaluator import evaluate_answer
import uuid
import json
import random
import os
import shutil

router = APIRouter(prefix="/api/interview", tags=["Interview"])


@router.post("/upload-screen-chunk")
async def upload_screen_chunk(
    chunk: UploadFile = File(...),
    session_id: str = Form(...),
    chunk_index: int = Form(...)
):
    try:
        session_dir = os.path.join("uploads", "recordings", session_id)
        os.makedirs(session_dir, exist_ok=True)
        filename = f"chunk_{chunk_index}.webm"
        file_path = os.path.join(session_dir, filename)
        with open(file_path, "wb") as buffer:
            shutil.copyfileobj(chunk.file, buffer)
        return {"status": "success", "message": f"Saved chunk {chunk_index}"}
    except Exception as e:
        return {"status": "error", "message": str(e)}


def _load_config() -> dict:
    config_path = os.path.normpath(
        os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "interview_config.json")
    )
    if os.path.exists(config_path):
        with open(config_path, "r") as f:
            return json.load(f)
    return {}


@router.post("/ask")
async def ask_question(data: dict, db: Session = Depends(get_db)):
    topic      = data.get("topic", "General")
    difficulty = data.get("difficulty", "easy")

    subject = topic.split(":")[0].strip() if ":" in topic else None
    filter_metadata = {"subject": subject} if subject else None

    config          = _load_config()
    perspectives    = config.get("perspectives", [])
    diff_instructions = config.get("difficulty_instructions", {})

    perspective = random.choice(perspectives) if perspectives else "ask for a concise technical explanation"
    instruction = diff_instructions.get(difficulty, "Ask a standard technical question.")

    result = await engine_ask(
        topic=topic,
        difficulty=difficulty,
        perspective=perspective,
        instruction=instruction,
        asked_questions=data.get("asked_questions", []),
        filter_metadata=filter_metadata
    )
    return {"question": result["answer"]}


@router.post("/evaluate")
async def evaluate(data: dict, request: Request, db: Session = Depends(get_db)):
    user    = getattr(request.state, "user", None)
    user_id = user.id if (user and user.is_authenticated) else 1

    score, feedback, correct_answer = await evaluate_answer(
        data.get("topic"),
        data.get("question"),
        data.get("answer"),
    )

    new_res = models.InterviewResult(
        difficulty=data.get("difficulty", "Mixed"),
        score=score,
        feedback=feedback[0] if isinstance(feedback, list) else feedback,
        topic_name=data.get("topic"),
        question_text=data.get("question"),
        user_answer=data.get("answer"),
        correct_answer=correct_answer,
        session_id=data.get("session_id", str(uuid.uuid4())),
        user_id=user_id,
        is_assignment=data.get("is_assignment", False),
        assignment_id=data.get("assignment_id")
    )
    db.add(new_res)
    db.commit()

    return {"score": score, "feedback": feedback, "correct_answer": correct_answer}
