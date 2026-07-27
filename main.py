import os
from dotenv import load_dotenv
load_dotenv()

import mimetypes
from fastapi import FastAPI, Depends, HTTPException, Request, Form, File, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from sqlalchemy.orm import Session
from database import get_db, SessionLocal
import models
from types import SimpleNamespace
from fastapi.responses import RedirectResponse
import socketio
import logging

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger(__name__)

from routers import auth, student, interview, breakout, admin, teacher
from limit_config import limiter
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

# Initialize Socket.IO Server with Redis manager for multi-node horizontal scaling
redis_url = os.getenv("CACHE_REDIS_URL", "")
if redis_url:
    try:
        mgr = socketio.AsyncRedisManager(redis_url)
        sio = socketio.AsyncServer(async_mode='asgi', cors_allowed_origins='*', client_manager=mgr)
        logger.info("Socket.IO Redis client manager initialized.")
    except Exception as redis_err:
        sio = socketio.AsyncServer(async_mode='asgi', cors_allowed_origins='*')
        logger.warning(f"Socket.IO Redis manager failed to load: {redis_err}. Falling back to standard in-memory server.")
else:
    sio = socketio.AsyncServer(async_mode='asgi', cors_allowed_origins='*')
    logger.info("Socket.IO standard in-memory server initialized (No Redis).")


# Fix for missing mime types in slim Docker images
mimetypes.add_type('text/css', '.css')
mimetypes.add_type('application/javascript', '.js')
mimetypes.add_type('image/png', '.png')
mimetypes.add_type('image/jpeg', '.jpg')
mimetypes.add_type('image/svg+xml', '.svg')
mimetypes.add_type('image/x-icon', '.ico')

# Initialize FastAPI
app = FastAPI(title="MockMaster AI - Enterprise")
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

# ─── CRITICAL: Tell FastAPI to trust Nginx proxy headers ──────────────────────
# This makes request.url_for() use the client-facing host (localhost:8080)
# instead of the internal host (web:5001), so CSS/JS URLs are correct.
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware
app.add_middleware(ProxyHeadersMiddleware, trusted_hosts="*")
# ─────────────────────────────────────────────────────────────────────────────

@app.middleware("http")
async def add_no_cache_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    response.headers["Pragma"] = "no-cache"
    response.headers["Expires"] = "0"
    return response

from starlette.middleware.sessions import SessionMiddleware
from starlette.middleware.base import BaseHTTPMiddleware
from jose import jwt

SECRET_KEY = os.getenv("SECRET_KEY")
if not SECRET_KEY:
    raise ValueError("CRITICAL: SECRET_KEY environment variable is missing!")

# Add SessionMiddleware for Authlib (Google OAuth)
app.add_middleware(SessionMiddleware, secret_key=SECRET_KEY)

# Middleware for CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Include Routers
app.include_router(auth.router)
app.include_router(student.router)
app.include_router(interview.router)
app.include_router(breakout.router)
app.include_router(admin.router)
app.include_router(teacher.router)

# Static files and Templates
app.mount("/static", StaticFiles(directory="static"), name="static")
# Create uploads directory if not exists
os.makedirs("uploads", exist_ok=True)
app.mount("/uploads", StaticFiles(directory="uploads"), name="uploads")
templates = Jinja2Templates(directory="templates")

# Dependency / Middleware to get current user
class CurrentUserMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        token = request.cookies.get("access_token")
        user = SimpleNamespace(
            is_authenticated=False,
            id=None,
            username=None,
            full_name=None,
            role=None,
            avatar_url=None,
            urn=None,
            semester=None,
            class_section=None,
            batch_year=None
        )
        if token and token.startswith("Bearer "):
            token = token.split(" ")[1]
            try:
                payload = jwt.decode(token, os.getenv("SECRET_KEY"), algorithms=["HS256"])
                user_id = payload.get("sub")
                if user_id:
                    db = SessionLocal()
                    try:
                        db_user = db.query(models.User).filter(models.User.id == int(user_id)).first()
                        if db_user and db_user.is_active:
                            # Token version check for JWT invalidation on password change
                            token_tv = payload.get("tv")
                            if token_tv is not None and token_tv >= db_user.token_version:
                                # Create a SimpleNamespace to avoid detached instance errors after closing DB
                                user = SimpleNamespace(
                                id=db_user.id,
                                username=db_user.username,
                                full_name=db_user.full_name,
                                role=db_user.role,
                                avatar_url=db_user.avatar_url,
                                urn=db_user.urn,
                                semester=db_user.semester,
                                class_section=db_user.class_section,
                                batch_year=db_user.batch_year,
                                is_authenticated=True
                            )
                    finally:
                        db.close()
            except Exception:
                pass
        request.state.user = user
        response = await call_next(request)
        return response

app.add_middleware(CurrentUserMiddleware)

def render_template(request: Request, name: str, context: dict = None):
    ctx = {"request": request, "current_user": request.state.user}
    if context:
        ctx.update(context)
    return templates.TemplateResponse(request=request, name=name, context=ctx)

@app.get("/", name="index")
async def index(request: Request):
    return render_template(request, "index.html")


@app.get("/auth", name="auth")
async def auth_page(request: Request):
    return render_template(request, "auth.html")

@app.get("/logout", name="logout")
async def logout(request: Request):
    from fastapi.responses import RedirectResponse
    response = RedirectResponse(url="/")
    response.delete_cookie("access_token")
    return response

def check_page_access(request: Request, allowed_roles=("student",)):
    user = getattr(request.state, "user", None)
    if not user or not user.is_authenticated:
        return RedirectResponse(url="/auth", status_code=303)
    if user.role == "admin" and "admin" not in allowed_roles:
        return RedirectResponse(url="/admin", status_code=303)
    if user.role == "faculty" and "faculty" not in allowed_roles:
        return RedirectResponse(url="/teacher_dashboard", status_code=303)
    if user.role == "student" and "student" not in allowed_roles:
        return RedirectResponse(url="/dashboard", status_code=303)
    return None

@app.get("/dashboard", name="dashboard")
async def dashboard(request: Request):
    access_redirect = check_page_access(request, allowed_roles=("student",))
    if access_redirect:
        return access_redirect
    return render_template(request, "dashboard.html")

@app.get("/admin-setup")
async def admin_setup_page(request: Request, db: Session = Depends(get_db)):
    admin_exists = db.query(models.User).filter_by(role="admin").first() is not None
    if admin_exists:
        user = getattr(request.state, "user", None)
        if not user or not user.is_authenticated or user.role != "admin":
            return RedirectResponse(url="/auth", status_code=303)
    return render_template(request, "admin_setup.html")

@app.post("/api/admin/setup")
async def do_admin_setup(request: Request, data: dict, db: Session = Depends(get_db)):
    admin_exists = db.query(models.User).filter_by(role="admin").first() is not None
    if admin_exists:
        current_user = getattr(request.state, "user", None)
        if not current_user or not current_user.is_authenticated or current_user.role != "admin":
            raise HTTPException(status_code=403, detail="Setup locked. Only an existing admin can promote other users.")

    email = data.get("email", "").strip().lower()
    if not email:
        return {"error": "Email is required"}
    user = db.query(models.User).filter_by(username=email).first()
    if not user:
        return {"error": "User with this email not found"}
    user.role = "admin"
    db.commit()
    return {"success": True, "message": f"Successfully promoted {email} to admin!"}

def validate_image_extension(filename: str) -> bool:
    if not filename:
        return False
    allowed = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"}
    ext = os.path.splitext(filename)[1].lower()
    return ext in allowed

@app.get("/complete-profile", name="complete_profile")
async def complete_profile(request: Request):
    user = getattr(request.state, "user", None)
    if not user or not user.is_authenticated:
        return RedirectResponse(url="/auth", status_code=303)
    return render_template(request, "complete_profile.html")

@app.post("/complete-profile")
async def do_complete_profile(
    request: Request,
    urn: str = Form(...),
    semester: str = Form(...),
    class_section: str = Form(...),
    batch_year: str = Form(...),
    avatar: UploadFile = File(None),
    db: Session = Depends(get_db)
):
    user_state = getattr(request.state, "user", None)
    if not user_state or not user_state.is_authenticated:
        return RedirectResponse(url="/auth", status_code=303)

    user = db.query(models.User).filter_by(id=user_state.id).first()
    if not user:
         return RedirectResponse(url="/auth", status_code=303)

    user.urn = urn
    user.semester = semester
    user.class_section = class_section
    user.batch_year = batch_year

    if avatar and avatar.filename:
        if not validate_image_extension(avatar.filename):
            raise HTTPException(status_code=400, detail="Invalid image extension. Allowed types: PNG, JPG, JPEG, WEBP, GIF, SVG.")
        file_ext = os.path.splitext(avatar.filename)[1]
        filename = f"avatar_{user.id}{file_ext}"
        filepath = os.path.join("uploads", filename)
        with open(filepath, "wb") as f:
            f.write(await avatar.read())
        user.avatar_url = f"/uploads/{filename}"

    db.commit()
    return RedirectResponse(url="/dashboard", status_code=303)

@app.post("/api/update-profile")
async def update_profile(
    request: Request,
    full_name: str = Form(...),
    avatar: UploadFile = File(None),
    avatar_url: str = Form(None),
    db: Session = Depends(get_db)
):
    user_state = getattr(request.state, "user", None)
    if not user_state or not user_state.is_authenticated:
        raise HTTPException(status_code=401, detail="Unauthorized")

    user = db.query(models.User).filter_by(id=user_state.id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    user.full_name = full_name

    if avatar and avatar.filename:
        if not validate_image_extension(avatar.filename):
            raise HTTPException(status_code=400, detail="Invalid image extension. Allowed types: PNG, JPG, JPEG, WEBP, GIF, SVG.")
        file_ext = os.path.splitext(avatar.filename)[1]
        filename = f"avatar_{user.id}{file_ext}"
        filepath = os.path.join("uploads", filename)
        with open(filepath, "wb") as f:
            f.write(await avatar.read())
        user.avatar_url = f"/uploads/{filename}"
    elif avatar_url:
        user.avatar_url = avatar_url


    db.commit()
    return {"success": True}

@app.get("/complete-teacher-profile", name="complete_teacher_profile")
async def complete_teacher_profile(request: Request, db: Session = Depends(get_db)):
    user = getattr(request.state, "user", None)
    if not user or not user.is_authenticated or user.role != "faculty":
        return RedirectResponse(url="/auth", status_code=303)
    subjects = db.query(models.Subject).all()
    return render_template(request, "complete_teacher_profile.html", {"subjects": subjects})

@app.post("/complete-teacher-profile")
async def do_complete_teacher_profile(
    data: dict,
    request: Request,
    db: Session = Depends(get_db)
):
    user_state = getattr(request.state, "user", None)
    if not user_state or not user_state.is_authenticated or user_state.role != "faculty":
        return {"error": "Unauthorized"}

    user = db.query(models.User).filter_by(id=user_state.id).first()
    if not user:
        return {"error": "User not found"}

    subject_id = int(data.get("subject_id"))
    semester = str(data.get("semester"))
    sections = data.get("sections", [])
    topics = data.get("topics", [])

    # Save assignments
    for sec in sections:
        existing = db.query(models.FacultyAssignment).filter_by(
            teacher_email=user.username,
            subject_id=subject_id,
            section_name=sec,
            semester=semester
        ).first()
        if not existing:
            assignment = models.FacultyAssignment(
                teacher_email=user.username,
                subject_id=subject_id,
                section_name=sec,
                semester=semester
            )
            db.add(assignment)

    # Save topics if new
    for topic_name in topics:
        existing_topic = db.query(models.Topic).filter_by(
            name=topic_name,
            subject_id=subject_id
        ).first()
        if not existing_topic:
            new_topic = models.Topic(
                name=topic_name,
                subject_id=subject_id
            )
            db.add(new_topic)

    db.commit()
    return {"success": True, "redirect": "/teacher_dashboard"}

@app.get("/admin", name="admin")
async def admin_panel(request: Request):
    access_redirect = check_page_access(request, allowed_roles=("admin",))
    if access_redirect:
        return access_redirect
    return render_template(request, "admin.html")

@app.get("/teacher_dashboard", name="teacher_dashboard")
async def teacher_dashboard(request: Request):
    access_redirect = check_page_access(request, allowed_roles=("faculty",))
    if access_redirect:
        return access_redirect
    return render_template(request, "teacher_dashboard.html")

@app.get("/questionbank", name="questionbank")
async def question_bank(request: Request):
    access_redirect = check_page_access(request, allowed_roles=("student", "faculty", "admin"))
    if access_redirect:
        return access_redirect
    return render_template(request, "questionbank.html")

@app.get("/leaderboard", name="leaderboard")
async def leaderboard(request: Request):
    access_redirect = check_page_access(request, allowed_roles=("student", "faculty", "admin"))
    if access_redirect:
        return access_redirect
    return render_template(request, "leaderboard.html")

@app.get("/settings", name="settings")
async def settings_page(request: Request):
    access_redirect = check_page_access(request, allowed_roles=("student", "faculty", "admin"))
    if access_redirect:
        return access_redirect
    return render_template(request, "settings.html")

@app.get("/interview", name="interview")
async def interview_page(request: Request):
    access_redirect = check_page_access(request, allowed_roles=("student",))
    if access_redirect:
        return access_redirect
    return render_template(request, "interview.html")

@app.get("/interview_assignment", name="interview_assignment")
async def interview_assignment_page(request: Request):
    access_redirect = check_page_access(request, allowed_roles=("student",))
    if access_redirect:
        return access_redirect
    return render_template(request, "interview_assignment.html")

@app.get("/api/interview-stats")
async def get_detailed_interview_stats(request: Request, db: Session = Depends(get_db)):
    user = getattr(request.state, "user", None)
    if not user or not user.is_authenticated:
        return []

    # Query all results for the user ordered by date completed
    results = db.query(models.InterviewResult).filter_by(user_id=user.id).order_by(models.InterviewResult.date_completed.asc()).all()

    sessions_dict = {}
    for r in results:
        # Group by session_id, fallback to legacy grouping if session_id is missing
        sess_id = r.session_id or f"legacy_{r.id}"

        if sess_id not in sessions_dict:
            sessions_dict[sess_id] = {
                "date_short": r.date_completed.strftime("%b %d"),
                "topic": r.topic_name or "General Mock Interview",
                "difficulty": r.difficulty or "Medium",
                "question_count": 0,
                "correct": 0,
                "total_score": 0,
                "questions": [],
                "date_raw": r.date_completed
            }

        session = sessions_dict[sess_id]
        session["question_count"] += 1

        # Consider correct if score is high (score is out of 10, >= 7 is excellent / correct)
        q_score = r.score or 0
        if q_score >= 7:
            session["correct"] += 1

        session["total_score"] += q_score

        session["questions"].append({
            "question": r.question_text or "General Question",
            "user_answer": r.user_answer or "N/A",
            "correct_answer": r.correct_answer or "N/A",
            "score": q_score,
            "feedback": r.feedback or ""
        })

    # Sort sessions by date completed descending
    sorted_sessions = sorted(sessions_dict.values(), key=lambda x: x["date_raw"], reverse=True)

    # Remove date_raw before serialization
    for s in sorted_sessions:
        s.pop("date_raw", None)

    return sorted_sessions

@app.get("/interview-stats", name="interview_stats")
async def interview_stats(request: Request):
    access_redirect = check_page_access(request, allowed_roles=("student",))
    if access_redirect:
        return access_redirect
    return render_template(request, "interview_stats.html")

@app.get("/study-materials", name="study_materials")
async def study_materials_page(request: Request):
    access_redirect = check_page_access(request, allowed_roles=("student", "faculty"))
    if access_redirect:
        return access_redirect
    return render_template(request, "study_materials.html")

@app.get("/breakout-dashboard", name="breakout_dashboard")
async def breakout_dashboard(request: Request):
    access_redirect = check_page_access(request, allowed_roles=("student",))
    if access_redirect:
        return access_redirect
    return render_template(request, "breakout_dashboard.html")

@app.get("/breakout-analytics/{room_id}", name="breakout_analytics")
async def breakout_analytics(room_id: str, request: Request):
    return render_template(request, "teacher_breakout_dashboard.html")

@app.get("/my-breakout-reports", name="my_breakout_reports")
async def my_breakout_reports(request: Request):
    return render_template(request, "student_breakout_analytics.html")

@app.get("/breakout-room/{room_id}", name="breakout_room")
async def breakout_room(room_id: str, request: Request, db: Session = Depends(get_db)):
    room = db.query(models.BreakoutRoom).filter_by(room_id=room_id).first()
    topic_name = "General Discussion"
    if room:
        topic = db.query(models.Topic).get(room.topic_id)
        if topic:
            topic_name = topic.name

    host_header = request.headers.get("Host") or request.url.netloc or "localhost:8080"
    scheme = request.headers.get("X-Forwarded-Proto", request.url.scheme)

    if scheme == "https":
        livekit_url = f"wss://{host_header}/livekit/"
    else:
        livekit_url = f"ws://{host_header}/livekit/"

    return render_template(request, "breakout_room.html", {
        "room_id": room_id,
        "topic_name": topic_name,
        "livekit_url": livekit_url
    })

@sio.event
async def connect(sid, environ, auth):
    logger.info(f"Socket.IO Client connected: {sid}")

@sio.event
async def disconnect(sid):
    logger.info(f"Socket.IO Client disconnected: {sid}")

@sio.event
async def join(sid, data):
    room_id = data.get('room') if isinstance(data, dict) else data
    if room_id:
        await sio.enter_room(sid, room_id)
        logger.info(f"Socket.IO Client {sid} joined room {room_id}")

@sio.event
async def message(sid, data):
    await handle_chat_message(sid, data)

@sio.event
async def transcript(sid, data):
    await handle_chat_message(sid, data)

async def handle_chat_message(sid, data):
    room_id = data.get('room')
    text = data.get('text') or data.get('message') or ''
    recipient_type = data.get('recipient_type', 'everyone')
    recipient_ids = data.get('recipient_ids', [])
    user_name = data.get('user_name', 'Student')

    # Validate
    if not room_id or not text or not text.strip():
        return

    sio.enter_room(sid, room_id)
    logger.info(f"Socket.IO Received chat from {user_name} in {room_id}: {text}")

    # Extract user ID from token or session
    user_id = None

    db = SessionLocal()
    try:
        room = db.query(models.BreakoutRoom).filter_by(room_id=room_id).first()
        if room:
            msg = models.BreakoutMessage(
                room_id=room.id,
                user_id=user_id,
                content=text,
                is_ai=False,
                recipient_type=recipient_type,
                recipient_id=recipient_ids[0] if recipient_type == 'direct' and recipient_ids else None
            )
            db.add(msg)
            db.commit()

            # Build payload
            payload = {
                "user_name": user_name,
                "content": text,
                "message": text,
                "is_ai": False,
                "recipient_type": recipient_type,
                "recipient_ids": recipient_ids,
                "is_transcript": data.get('is_transcript', False)
            }

            # Broadcast the message to the room
            await sio.emit('new_message', payload, room=room_id)

            # AI Chatbot Integration
            if 'AI_NotebookLM' in recipient_ids or 'AI_BreakoutLM' in recipient_ids or '@AI' in text or 'notebooklm' in text.lower() or 'breakoutlm' in text.lower():
                topic_name = "General Discussion"
                topic = db.query(models.Topic).get(room.topic_id)
                if topic:
                    topic_name = topic.name

                room_pk = room.id
                db.close()
                db = None

                import breakout_logic
                import asyncio
                ai_reply = await asyncio.to_thread(breakout_logic.generate_ai_chat_response, topic_name, text)

                if ai_reply:
                    db = SessionLocal()
                    ai_msg = models.BreakoutMessage(
                        room_id=room_pk,
                        user_id=None,
                        content=ai_reply,
                        is_ai=True,
                        recipient_type='everyone',
                        recipient_id=None
                    )
                    db.add(ai_msg)
                    db.commit()

                    _ai_payload = {
                        "user_name": "BreakoutLM AI",
                        "content": ai_reply,
                        "is_ai": True,
                        "recipient_type": "everyone",
                        "recipient_ids": []
                    }
                    await sio.emit('new_message', _ai_payload)
            else:
                # Proactive moderation: let the AI silently evaluate the conversation every 8 messages
                if msg.id % 8 == 0:
                    room_pk = room.id
                    db.close()
                    db = None

                    try:
                        # Evaluate intervention requirement proactively
                        try:
                            # Let breakout_logic handle everything
                            pass
                        except Exception as mod_err:
                            logger.error(f"Error during proactive moderation: {mod_err}")
                    except Exception as e:
                        logger.error(f"Error checking intervention logic: {e}")
    except Exception as e:
        logger.error(f"Error saving message: {e}")
    finally:
        if db is not None:
            db.close()

@sio.event
async def request_nudge(sid, data):
    """
    Manually triggers an AI coaching intervention nudge in the room.
    """
    room_id = data.get('room')
    if room_id:
        sio.enter_room(sid, room_id)
        db = SessionLocal()
        try:
            room = db.query(models.BreakoutRoom).filter_by(room_id=room_id).first()
            if room:
                import breakout_logic
                import asyncio
                intervention_text = await asyncio.to_thread(breakout_logic.moderate_discussion_forced, room_id, db)
                if intervention_text:
                    ai_msg = models.BreakoutMessage(
                        room_id=room.id,
                        user_id=None,
                        content=intervention_text,
                        is_ai=True,
                        recipient_type='everyone',
                        recipient_id=None
                    )
                    db.add(ai_msg)
                    db.commit()

                    _nudge_payload = {
                        "user_name": "BreakoutLM AI",
                        "content": intervention_text,
                        "is_ai": True,
                        "recipient_type": "everyone",
                        "recipient_ids": []
                    }
                    await sio.emit('new_message', _nudge_payload, room=room_id)
                    await sio.emit("bot_message", {"sender": "MockMaster AI", "text": intervention_text}, room=room_id)
        except Exception as e:
            logger.error(f"Error forcing nudge: {e}")
        finally:
            db.close()

@sio.event
async def reaction(sid, data):
    """
    Handles emoji reactions from participants.
    Data structure: {"room": "room_id", "emoji": "👍", "user_name": "Student"}
    """
    room_id = data.get('room')
    if room_id:
        await sio.emit('new_reaction', data)

@sio.event
async def host_command(sid, data):
    """
    Handles administrative commands from the Host.
    Commands: mute_all, ask_unmute_all, mute_participant, ask_unmute_participant, end_meeting
    """
    room_id = data.get('room')
    command = data.get('command')
    _target_id = data.get('target_id') # Identity of the target participant, if applicable

    if room_id and command:
        if command == 'end_meeting':
            db = SessionLocal()
            try:
                room = db.query(models.BreakoutRoom).filter_by(room_id=room_id).first()
                if room:
                    room.status = 'completed'
                    db.commit()
                    try:
                        import tasks
                        tasks.evaluate_breakout_task(room_id)
                    except Exception as t_err:
                        logger.error(f"Error triggering background eval: {t_err}")
            except Exception as e:
                logger.error(f"Error completing room in DB: {e}")
            finally:
                db.close()
            await sio.emit('meeting_ended', {"room": room_id}, room=room_id)
        await sio.emit('execute_host_command', data, room=room_id)

WHITEBOARD_HISTORY = {}

@sio.event
async def whiteboard_draw(sid, data):
    room_id = data.get('room')
    if room_id:
        if room_id not in WHITEBOARD_HISTORY:
            WHITEBOARD_HISTORY[room_id] = []
        WHITEBOARD_HISTORY[room_id].append(data)
        await sio.emit('whiteboard_draw', data, skip_sid=sid)

@sio.event
async def whiteboard_clear(sid, data):
    room_id = data.get('room')
    if room_id:
        WHITEBOARD_HISTORY[room_id] = []
        await sio.emit('whiteboard_clear', data, skip_sid=sid)

@sio.event
async def request_whiteboard_sync(sid, data):
    room_id = data.get('room')
    if room_id and room_id in WHITEBOARD_HISTORY:
        await sio.emit('whiteboard_history', {"history": WHITEBOARD_HISTORY[room_id]}, room=sid)

app_asgi = socketio.ASGIApp(sio, other_asgi_app=app)

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app_asgi, host="0.0.0.0", port=5001)
