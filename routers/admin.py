from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session
from database import get_db
import models
from vector_store import delete_document_vectors
from routers.auth import create_jwt_cookie

router = APIRouter(prefix="/api/admin", tags=["Admin"])

# Helper function to check if current user is admin
def check_admin(request: Request):
    user = getattr(request.state, "user", None)
    if not user or not user.is_authenticated or user.role != "admin":
        raise HTTPException(status_code=403, detail="Forbidden: Admin access required")
    return user

@router.get("/overview")
def get_overview(request: Request, db: Session = Depends(get_db)):
    check_admin(request)
    students = db.query(models.User).filter_by(role="student").count()
    teachers = db.query(models.User).filter_by(role="faculty").count()
    subjects = db.query(models.Subject).count()
    interviews = db.query(models.InterviewResult).count()
    # Assuming each question creates an InterviewResult for now (or adjust later)
    questions = interviews * 5  # Placeholder
    materials = db.query(models.StudyMaterial).count()
    assignments = db.query(models.FacultyAssignment).count()

    return {
        "students": students,
        "teachers": teachers,
        "subjects": subjects,
        "interviews": interviews,
        "questions": questions,
        "materials": materials,
        "assignments": assignments
    }

@router.get("/teachers")
def get_teachers(request: Request, db: Session = Depends(get_db)):
    check_admin(request)
    teachers = db.query(models.User).filter_by(role="faculty").all()
    all_subjects = {s.id: s.name for s in db.query(models.Subject).all()}
    all_assignments = db.query(models.FacultyAssignment).all()

    # Group assignments by teacher email
    assignments_by_email = {}
    for a in all_assignments:
        if a.teacher_email not in assignments_by_email:
            assignments_by_email[a.teacher_email] = []
        assignments_by_email[a.teacher_email].append(a)

    result = []
    for t in teachers:
        assignments = assignments_by_email.get(t.username, [])
        result.append({
            "id": t.id,
            "name": t.full_name,
            "email": t.username,
            "assignments": [{"semester": a.semester, "section": a.section_name, "subject": all_subjects.get(a.subject_id, "Unknown")} for a in assignments]
        })
    return result

@router.post("/teachers")
def add_teacher(data: dict, request: Request, db: Session = Depends(get_db)):
    check_admin(request)
    if db.query(models.User).filter_by(username=data["email"]).first():
        return {"error": "Email already exists"}
    user = models.User(username=data["email"], full_name=data["name"], role="faculty")
    user.set_password(data.get("password", "IILM@2026"))
    db.add(user)
    db.commit()
    db.refresh(user)
    return {"success": True, "id": user.id, "name": user.full_name, "email": user.username, "assignments": []}

@router.delete("/teachers/{id}")
def delete_teacher(id: int, request: Request, db: Session = Depends(get_db)):
    check_admin(request)
    user = db.query(models.User).filter_by(id=id).first()
    if user:
        # Purge vector store chunks for every material this teacher owns
        materials = db.query(models.StudyMaterial).filter_by(teacher_id=id).all()
        for m in materials:
            if m.public_id:
                delete_document_vectors(m.public_id)
        # Clear child/dependent records to avoid foreign key violations
        db.query(models.FacultyAssignment).filter_by(teacher_email=user.username).delete()
        db.query(models.StudyMaterial).filter_by(teacher_id=id).delete()
        db.query(models.BreakoutRoom).filter_by(created_by=id).delete()
        db.delete(user)
        db.commit()
        return {"success": True}
    return {"error": "Not found"}

@router.post("/teachers/{id}/reset-password")
def reset_password(id: int, data: dict, request: Request, db: Session = Depends(get_db)):
    check_admin(request)
    user = db.query(models.User).filter_by(id=id).first()
    if user:
        user.set_password(data["password"])
        db.commit()
        return {"success": True}
    return {"error": "Not found"}

@router.get("/teachers/{id}/assignments")
def get_teacher_assignments(id: int, request: Request, db: Session = Depends(get_db)):
    check_admin(request)
    user = db.query(models.User).filter_by(id=id).first()
    if not user:
        return {"assignments": []}

    # Use joinedload if relationship existed, or just preload subjects
    assignments = db.query(models.FacultyAssignment).filter_by(teacher_email=user.username).all()
    subject_map = {s.id: s.name for s in db.query(models.Subject).all()}

    res = []
    for a in assignments:
        res.append({
            "id": a.id,
            "subject": subject_map.get(a.subject_id, "Unknown"),
            "semester": a.semester,
            "section": a.section_name
        })
    return {"assignments": res}

@router.get("/subjects")
def get_subjects(request: Request, db: Session = Depends(get_db)):
    check_admin(request)
    from sqlalchemy.orm import joinedload
    subjects = db.query(models.Subject).options(joinedload(models.Subject.topics)).all()
    res = []
    for s in subjects:
        topics = s.topics
        res.append({
            "id": s.id,
            "name": s.name,
            "topic_count": len(topics),
            "topics": [{"id": t.id, "name": t.name} for t in topics]
        })
    return res

@router.post("/subjects")
def add_subject(data: dict, request: Request, db: Session = Depends(get_db)):
    check_admin(request)
    subject = models.Subject(name=data["name"])
    db.add(subject)
    db.commit()
    db.refresh(subject)
    return {"success": True, "id": subject.id, "name": subject.name, "topic_count": 0, "topics": []}

@router.patch("/subjects/{id}")
def rename_subject(id: int, data: dict, request: Request, db: Session = Depends(get_db)):
    check_admin(request)
    subject = db.query(models.Subject).filter_by(id=id).first()
    if subject:
        subject.name = data["name"]
        db.commit()
        return {"success": True, "name": subject.name}
    return {"error": "Not found"}

@router.delete("/subjects/{id}")
def delete_subject(id: int, request: Request, db: Session = Depends(get_db)):
    check_admin(request)
    subject = db.query(models.Subject).filter_by(id=id).first()
    if subject:
        # Purge vector chunks for all materials linked to this subject
        materials = db.query(models.StudyMaterial).filter_by(subject_id=id).all()
        for m in materials:
            if m.public_id:
                delete_document_vectors(m.public_id)
        db.query(models.StudyMaterial).filter_by(subject_id=id).delete()
        db.query(models.Topic).filter_by(subject_id=id).delete()
        db.delete(subject)
        db.commit()
        return {"success": True}
    return {"error": "Not found"}

@router.post("/topics")
def add_topic(data: dict, request: Request, db: Session = Depends(get_db)):
    check_admin(request)
    topic = models.Topic(name=data["name"], subject_id=data["subject_id"])
    db.add(topic)
    db.commit()
    db.refresh(topic)
    return {"success": True, "id": topic.id, "name": topic.name}

@router.patch("/topics/{id}")
def rename_topic(id: int, data: dict, request: Request, db: Session = Depends(get_db)):
    check_admin(request)
    topic = db.query(models.Topic).filter_by(id=id).first()
    if topic:
        topic.name = data["name"]
        db.commit()
        return {"success": True, "name": topic.name}
    return {"error": "Not found"}

@router.delete("/topics/{id}")
def delete_topic(id: int, request: Request, db: Session = Depends(get_db)):
    check_admin(request)
    topic = db.query(models.Topic).filter_by(id=id).first()
    if topic:
        db.delete(topic)
        db.commit()
        return {"success": True}
    return {"error": "Not found"}

@router.get("/assignments")
def get_assignments(request: Request, db: Session = Depends(get_db)):
    check_admin(request)
    assignments = db.query(models.FacultyAssignment).all()
    subject_map = {s.id: s.name for s in db.query(models.Subject).all()}
    user_map = {u.username: u.full_name for u in db.query(models.User).all()}

    res = []
    for a in assignments:
        res.append({
            "id": a.id,
            "teacher_name": user_map.get(a.teacher_email, "Unknown"),
            "teacher_email": a.teacher_email,
            "subject": subject_map.get(a.subject_id, "Unknown"),
            "semester": a.semester,
            "section": a.section_name
        })
    return res

@router.post("/assignments")
def add_assignment(data: dict, request: Request, db: Session = Depends(get_db)):
    check_admin(request)
    a = models.FacultyAssignment(
        teacher_email=data["teacher_email"],
        subject_id=data["subject_id"],
        semester=data["semester"],
        section_name=data["section"]
    )
    db.add(a)
    db.commit()
    db.refresh(a)
    sub = db.query(models.Subject).filter_by(id=a.subject_id).first()
    user = db.query(models.User).filter_by(username=a.teacher_email).first()
    return {
        "success": True,
        "id": a.id,
        "teacher_name": user.full_name if user else "Unknown",
        "teacher_email": a.teacher_email,
        "subject": sub.name if sub else "Unknown",
        "semester": a.semester,
        "section": a.section_name
    }

@router.delete("/assignments/{id}")
def delete_assignment(id: int, request: Request, db: Session = Depends(get_db)):
    check_admin(request)
    a = db.query(models.FacultyAssignment).filter_by(id=id).first()
    if a:
        db.delete(a)
        db.commit()
        return {"success": True}
    return {"error": "Not found"}

@router.get("/students")
def get_students(request: Request, db: Session = Depends(get_db)):
    check_admin(request)
    students = db.query(models.User).filter_by(role="student").all()
    return [{
        "id": s.id,
        "name": s.full_name,
        "email": s.username,
        "urn": s.urn or "",
        "semester": s.semester or "",
        "section": s.class_section or "",
        "batch_year": s.batch_year or ""
    } for s in students]

@router.post("/users/{id}/toggle-role")
def toggle_role(id: int, request: Request, db: Session = Depends(get_db)):
    check_admin(request)
    user = db.query(models.User).filter_by(id=id).first()
    if user:
        if user.role == "faculty":
            return {"error": "Demoting teachers is not allowed"}
        user.role = "faculty"
        db.commit()
        return {"success": True, "new_role": user.role}
    return {"error": "Not found"}

@router.delete("/students/{id}")
def delete_student(id: int, request: Request, db: Session = Depends(get_db)):
    check_admin(request)
    user = db.query(models.User).filter_by(id=id).first()
    if user and user.role == "student":
        # Clear child/dependent records to avoid foreign key violations
        db.query(models.InterviewResult).filter_by(user_id=id).delete()
        db.query(models.BreakoutParticipant).filter_by(user_id=id).delete()
        db.query(models.BreakoutMessage).filter_by(user_id=id).update({models.BreakoutMessage.user_id: None})
        db.query(models.BreakoutRoom).filter_by(created_by=id).delete()
        db.delete(user)
        db.commit()
        return {"success": True}
    return {"error": "Not found"}

@router.get("/impersonate/{id}")
def impersonate_user(id: int, request: Request, response: Response, db: Session = Depends(get_db)):
    check_admin(request)
    user = db.query(models.User).filter_by(id=id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    # Redirect Response instead
    target_url = "/teacher_dashboard" if user.role == "faculty" else "/dashboard"
    resp = RedirectResponse(url=target_url)
    create_jwt_cookie(resp, user)
    return resp
