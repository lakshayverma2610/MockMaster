from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session
from database import get_db
import models
from jose import jwt
from datetime import datetime, timedelta
import os
import uuid
from limit_config import limiter

from authlib.integrations.starlette_client import OAuth
from starlette.config import Config

router = APIRouter(prefix="/auth", tags=["Authentication"])

SECRET_KEY = os.getenv("SECRET_KEY")
if not SECRET_KEY:
    raise ValueError("CRITICAL: SECRET_KEY environment variable is missing!")
ALGORITHM = "HS256"

# Load config and initialize OAuth
config = Config(environ=os.environ)
oauth = OAuth(config)
oauth.register(
    name='google',
    client_id=os.getenv("GOOGLE_CLIENT_ID"),
    client_secret=os.getenv("GOOGLE_CLIENT_SECRET"),
    server_metadata_url='https://accounts.google.com/.well-known/openid-configuration',
    client_kwargs={
        'scope': 'openid email profile'
    }
)

def create_jwt_cookie(response: Response, user: models.User):
    token_data = {
        "sub": str(user.id),
        "exp": datetime.utcnow() + timedelta(days=1),
        "jti": str(uuid.uuid4()),
        "tv": user.token_version
    }
    token = jwt.encode(token_data, SECRET_KEY, algorithm=ALGORITHM)
    cookie_secure = os.getenv("COOKIE_SECURE", "false").lower() == "true"
    response.set_cookie(
        key="access_token",
        value=f"Bearer {token}",
        httponly=True,
        samesite="lax",
        secure=cookie_secure
    )

@router.post("/login")
@limiter.limit("5/minute")
def login(request: Request, data: dict, response: Response, db: Session = Depends(get_db)):
    user = db.query(models.User).filter(models.User.username == data.get("email").lower()).first()
    if user and user.check_password(data.get("password")):
        create_jwt_cookie(response, user)
        redirect_url = "/dashboard"
        if user.role == "admin":
            redirect_url = "/admin"
        elif user.role == "faculty":
            # Check if teacher has completed onboarding (has assignments)
            has_assignments = db.query(models.FacultyAssignment).filter_by(teacher_email=user.username).first()
            if not has_assignments:
                redirect_url = "/complete-teacher-profile"
            else:
                redirect_url = "/teacher_dashboard"
        elif user.role == "student":
            redirect_url = "/dashboard"
        return {"redirect": redirect_url, "access_token": "cookie-set"}
    return Response(content='{"error": "Authentication failed. Invalid email or password."}', status_code=401, media_type="application/json")

@router.get("/login/google", name="login_google")
async def login_google(request: Request):
    # Determine the absolute redirect URI.
    # Use request.url_for so it automatically includes the proxy Host (e.g. localhost:8080)
    redirect_uri = request.url_for('auth_google_callback')
    return await oauth.google.authorize_redirect(request, str(redirect_uri))

@router.get("/login/google/callback", name="auth_google_callback")
async def auth_google_callback(request: Request, db: Session = Depends(get_db)):
    try:
        token = await oauth.google.authorize_access_token(request)
    except Exception:
        return RedirectResponse(url="/auth?error=google_auth_failed")

    user_info = token.get('userinfo')

    if not user_info:
        return RedirectResponse(url="/auth?error=no_user_info")

    email = user_info.get("email")
    google_id = user_info.get("sub")
    full_name = user_info.get("name")

    if not email:
        return RedirectResponse(url="/auth?error=no_user_info")

    email_lower = email.lower()

    # Check if user exists
    user = db.query(models.User).filter(models.User.username == email_lower).first()
    if not user:
        # Determine role based on email or seeded faculty
        is_faculty_email = db.query(models.FacultyAssignment).filter_by(teacher_email=email_lower).first() is not None or "teacher" in email_lower or "faculty" in email_lower
        if email_lower.startswith("admin"):
            role = "admin"
        elif is_faculty_email:
            role = "faculty"
        else:
            role = "student"

        # Create a new user account
        user = models.User(
            username=email_lower,
            full_name=full_name,
            google_id=google_id,
            role=role
        )
        db.add(user)
        db.commit()
        db.refresh(user)
    elif not user.google_id:
        # Link their Google account to existing email account
        user.google_id = google_id
        db.commit()

    # Set the cookie and redirect to dashboard based on role
    redirect_url = "/dashboard"
    if user.role == "admin":
        redirect_url = "/admin"
    elif user.role == "faculty":
        has_assignments = db.query(models.FacultyAssignment).filter_by(teacher_email=user.username).first()
        if not has_assignments:
            redirect_url = "/complete-teacher-profile"
        else:
            redirect_url = "/teacher_dashboard"
    elif user.role == "student":
        redirect_url = "/dashboard"

    response = RedirectResponse(url=redirect_url, status_code=303)
    create_jwt_cookie(response, user)
    return response

@router.get("/info")
async def get_info(request: Request):
    user = getattr(request.state, "user", None)
    if user and user.is_authenticated:
        return {
            "name": user.full_name or user.username,
            "role": user.role,
            "avatar": user.avatar_url
        }
    return {"name": "Guest", "role": "visitor", "avatar": None}
