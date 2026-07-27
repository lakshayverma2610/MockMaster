import os
import uuid
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session
from database import get_db
import models
from breakout_logic import evaluate_breakout_session, moderate_discussion
from livekit import api

router = APIRouter(prefix="/api/breakout", tags=["Breakout Learning"])

@router.get("/rooms")
async def list_rooms(request: Request, db: Session = Depends(get_db)):
    user = getattr(request.state, "user", None)
    if not user or not user.is_authenticated:
        return []

    # Fetch active breakout rooms
    active_rooms = db.query(models.BreakoutRoom).filter(models.BreakoutRoom.status != "completed").all()
    room_ids = [r.id for r in active_rooms]

    if not room_ids:
        return []

    # Pre-fetch participants, topics, and subjects
    participants = db.query(models.BreakoutParticipant).filter(models.BreakoutParticipant.room_id.in_(room_ids)).all()
    topics = db.query(models.Topic).all()
    subjects = db.query(models.Subject).all()

    subject_map = {s.id: s.name for s in subjects}
    topic_map = {t.id: (t.name, t.subject_id) for t in topics}

    participant_count_map = {}
    is_participant_map = {}

    for p in participants:
        if p.status == "admitted":
            participant_count_map[p.room_id] = participant_count_map.get(p.room_id, 0) + 1
        if p.user_id == user.id:
            is_participant_map[p.room_id] = True

    res = []
    for r in active_rooms:
        is_creator = (r.created_by == user.id)
        is_participant = is_participant_map.get(r.id, False)

        # Only show rooms if they created it OR they have joined it via link
        if not (is_creator or is_participant):
            continue

        topic_info = topic_map.get(r.topic_id)
        if topic_info:
            _, sub_id = topic_info
            topic_name = subject_map.get(sub_id, "General Discussion")
        else:
            topic_name = "General Discussion"
            
        participant_count = participant_count_map.get(r.id, 0)
        res.append({
            "room_id": r.room_id,
            "topic": topic_name,
            "created_at": r.created_at.strftime("%H:%M %p") if r.created_at else "",
            "participant_count": participant_count
        })
    return res

@router.get("/setup-data")
async def get_setup_data(request: Request, db: Session = Depends(get_db)):
    user = getattr(request.state, "user", None)
    if not user or not user.is_authenticated:
        return {"peers": [], "subjects": []}

    # Fetch peers in the same class_section and semester
    peers = db.query(models.User).filter(
        models.User.role == 'student',
        models.User.class_section == user.class_section,
        models.User.semester == user.semester,
        models.User.id != user.id
    ).all()
    peer_data = [{"id": p.id, "name": p.full_name or p.username} for p in peers]
    print(f"DEBUG setup-data: User={user.username}, Section={user.class_section}, Peers={len(peers)}", flush=True)

    # Extract numeric part from semester (e.g., 'Semester 1' -> '1')
    import re
    sem_str = str(user.semester)
    sem_match = re.search(r'\d+', sem_str)
    if sem_match:
        sem_str = sem_match.group()

    # Fetch subjects assigned to this class_section and semester
    assignments = db.query(models.FacultyAssignment).filter(
        models.FacultyAssignment.section_name == user.class_section,
        models.FacultyAssignment.semester == sem_str
    ).all()
    
    subject_ids = [a.subject_id for a in assignments if a.subject_id]
    subjects = db.query(models.Subject).filter(models.Subject.id.in_(subject_ids)).all()
    subject_data = [{"id": s.id, "name": s.name} for s in subjects]

    return {"peers": peer_data, "subjects": subject_data}


@router.post("/create")
async def create_room(data: dict, request: Request, db: Session = Depends(get_db)):
    user = getattr(request.state, "user", None)
    created_by_id = user.id if (user and user.is_authenticated) else 1

    subject_id = int(data.get("subject_id", 1))
    invited_peers = data.get("invited_peers", [])

    # Pick the first topic for this subject to fulfill DB constraint
    topic = db.query(models.Topic).filter_by(subject_id=subject_id).first()
    topic_id = topic.id if topic else 1

    room_id = f"room_{uuid.uuid4().hex[:8]}"
    new_room = models.BreakoutRoom(
        room_id=room_id,
        topic_id=topic_id,
        created_by=created_by_id,
        status="active"
    )
    db.add(new_room)
    db.flush()

    # Add creator as admitted
    creator_participant = models.BreakoutParticipant(
        room_id=new_room.id,
        user_id=created_by_id,
        status="admitted"
    )
    db.add(creator_participant)

    # Add invited peers
    for peer_id in invited_peers:
        peer_participant = models.BreakoutParticipant(
            room_id=new_room.id,
            user_id=int(peer_id),
            status="invited"
        )
        db.add(peer_participant)

    db.commit()
    db.refresh(new_room)
    return {"room_id": room_id}

@router.get("/token/{room_id}")
async def get_breakout_token(room_id: str, request: Request, db: Session = Depends(get_db)):
    user = getattr(request.state, "user", None)
    if not user or not user.is_authenticated:
        raise HTTPException(status_code=401, detail="Unauthorized")

    # Add user to the participant list for tracking
    room = db.query(models.BreakoutRoom).filter_by(room_id=room_id).first()
    if room:
        existing = db.query(models.BreakoutParticipant).filter_by(room_id=room.id, user_id=user.id).first()
        if not existing:
            participant = models.BreakoutParticipant(
                room_id=room.id,
                user_id=user.id,
                status="admitted"
            )
            db.add(participant)
            db.commit()
        elif existing.status == "invited":
            existing.status = "admitted"
            db.commit()

    # Generate LiveKit Token
    api_key = os.getenv("LIVEKIT_API_KEY")
    api_secret = os.getenv("LIVEKIT_API_SECRET")

    if not api_key or not api_secret:
        raise HTTPException(status_code=500, detail="LiveKit credentials are not configured on the server.")

    try:
        is_host = False
        if room and room.created_by == user.id:
            is_host = True

        # Create LiveKit Video grant
        grant = api.VideoGrants(
            room_join=True,
            room=room_id,
            room_admin=is_host,
            can_update_own_metadata=True
        )
        token_generator = api.AccessToken(api_key, api_secret) \
            .with_identity(user.username) \
            .with_name(user.full_name or user.username) \
            .with_grants(grant)
        token_jwt = token_generator.to_jwt()
        return {"token": token_jwt, "is_host": is_host}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to generate LiveKit Token: {str(e)}")


@router.get("/close/{room_id}")
def close_room(room_id: str, request: Request, db: Session = Depends(get_db)):
    room = db.query(models.BreakoutRoom).filter_by(room_id=room_id).first()
    if room:
        room.status = "completed"
        db.commit()
        # Fire AI evaluation in the Huey background worker durably
        import tasks
        tasks.evaluate_breakout_task(room_id)
    return RedirectResponse(url=f"/breakout-analytics/{room_id}", status_code=303)


@router.get("/evaluation/{room_id}")
def get_evaluation(room_id: str, db: Session = Depends(get_db)):
    room = db.query(models.BreakoutRoom).filter_by(room_id=room_id).first()
    if not room:
        raise HTTPException(status_code=404, detail="Room not found")

    eval_result = db.query(models.BreakoutEvaluation).filter_by(room_id=room.id).first()
    if not eval_result:
        # Trigger dynamic evaluation if not already done
        eval_result = evaluate_breakout_session(room_id, db)
        if not eval_result:
            raise HTTPException(status_code=500, detail="Evaluation results not available yet")

    return {
        "overall_score": eval_result.overall_score,
        "bloom_analysis": eval_result.bloom_analysis,
        "instructor_summary": eval_result.instructor_summary,
        "key_themes": eval_result.key_themes if hasattr(eval_result, 'key_themes') else [],
        "student_participation": eval_result.student_participation if hasattr(eval_result, 'student_participation') else {}
    }

@router.post("/nudge/{room_id}")
def get_nudge(room_id: str, data: dict, db: Session = Depends(get_db)):
    nudge = moderate_discussion(room_id, data.get("last_message", ""), db)
    return {"nudge": nudge}

@router.get("/my-sessions")
def get_my_sessions(request: Request, db: Session = Depends(get_db)):
    """Return all completed breakout sessions the logged-in student participated in."""
    from sqlalchemy.orm import joinedload
    user = getattr(request.state, "user", None)
    if not user or not user.is_authenticated:
        raise HTTPException(status_code=401, detail="Unauthorized")

    participations = (
        db.query(models.BreakoutParticipant)
        .options(joinedload(models.BreakoutParticipant.room))
        .filter_by(user_id=user.id)
        .all()
    )

    room_ids = [p.room_id for p in participations if p.room and p.room.status == "completed"]
    if not room_ids:
        return []

    evaluations = db.query(models.BreakoutEvaluation).filter(models.BreakoutEvaluation.room_id.in_(room_ids)).all()
    eval_map = {e.room_id: e for e in evaluations}

    topics = db.query(models.Topic).all()
    topic_map = {t.id: t.name for t in topics}

    results = []
    for p in participations:
        room = p.room
        if not room or room.status != "completed":
            continue

        topic_name = topic_map.get(room.topic_id, "General Discussion")
        eval_result = eval_map.get(room.id)

        results.append({
            "room_id": room.room_id,
            "topic": topic_name,
            "date": room.created_at.strftime("%d %b %Y, %I:%M %p") if room.created_at else "",
            "overall_score": eval_result.overall_score if eval_result else None,
            "has_report": eval_result is not None,
        })

    # Most recent first
    results.reverse()
    return results
