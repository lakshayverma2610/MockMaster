from fastapi import APIRouter, Depends, HTTPException, Request, UploadFile, File, Form
from sqlalchemy.orm import Session
from database import get_db
import models
import os
import json
import time
import re
from vector_store import delete_document_vectors

router = APIRouter(prefix="/api/teacher", tags=["Teacher"])


def get_current_teacher(request: Request):
    user = getattr(request.state, "user", None)
    if not user or not user.is_authenticated or user.role != "faculty":
        raise HTTPException(status_code=403, detail="Forbidden: Faculty access required")
    return user
def _parse_cloudinary_url():
    """Parse CLOUDINARY_URL env var and return (cloud_name, api_key, api_secret)."""
    cloudinary_url = os.getenv("CLOUDINARY_URL", "")
    if not cloudinary_url.startswith("cloudinary://"):
        return None, None, None
    rest = cloudinary_url[len("cloudinary://"):]
    try:
        at_idx = rest.rfind("@")
        cloud_name = rest[at_idx + 1:].strip()
        credentials = rest[:at_idx]
        colon_idx = credentials.index(":")
        api_key = credentials[:colon_idx].strip()
        api_secret = credentials[colon_idx + 1:].strip()
        return cloud_name, api_key, api_secret
    except Exception as e:
        print(f"[Cloudinary] Parse error: {e}")
        return None, None, None



@router.get("/assignments")
async def get_assignments(request: Request, db: Session = Depends(get_db)):
    teacher = get_current_teacher(request)
    assignments = db.query(models.FacultyAssignment).filter_by(teacher_email=teacher.username).all()

    # Fallback for testing: if no assignments, give them the test faculty's assignments
    if not assignments:
        assignments = db.query(models.FacultyAssignment).filter_by(teacher_email='teacher@iilm.edu').all()

    # Pre-fetch subjects and topics to avoid N+1 queries inside loop
    all_subjects = db.query(models.Subject).all()
    all_topics = db.query(models.Topic).all()

    subject_map = {s.id: s for s in all_subjects}
    topic_map = {}
    for t in all_topics:
        if t.subject_id not in topic_map:
            topic_map[t.subject_id] = []
        topic_map[t.subject_id].append(t.name)

    # Group by section_name → [{section, subjects:[{name, id, chapters:[]}]}]
    section_map = {}
    for a in assignments:
        sec = a.section_name or "Unknown"
        sub = subject_map.get(a.subject_id)
        if not sub:
            continue
        chapters = topic_map.get(sub.id, [])

        if sec not in section_map:
            section_map[sec] = {"section": sec, "subjects": []}

        existing_subjects = [s["name"] for s in section_map[sec]["subjects"]]
        if sub.name not in existing_subjects:
            section_map[sec]["subjects"].append({
                "name": sub.name,
                "id": sub.id,
                "chapters": chapters
            })

    return list(section_map.values())


@router.get("/subjects")
async def get_teacher_subjects(request: Request, db: Session = Depends(get_db)):
    _teacher = get_current_teacher(request)
    subjects = db.query(models.Subject).all()
    return [{"id": s.id, "name": s.name} for s in subjects]

@router.get("/library")
@router.get("/materials")
async def get_library(request: Request, db: Session = Depends(get_db)):
    from sqlalchemy.orm import joinedload
    teacher = get_current_teacher(request)

    # Eager load subjects to avoid N+1 queries
    materials = db.query(models.StudyMaterial).options(
        joinedload(models.StudyMaterial.subject)
    ).filter_by(teacher_id=teacher.id).all()

    # Return nested: { subject_name: { topic_name: [ files ] } }
    library_map = {}
    for m in materials:
        sub = m.subject
        subject_name = sub.name if sub else "Unknown"
        topic_name = m.section_name or "General"

        if subject_name not in library_map:
            library_map[subject_name] = {}
        if topic_name not in library_map[subject_name]:
            library_map[subject_name][topic_name] = []

        library_map[subject_name][topic_name].append({
            "id": m.id,
            "display_name": m.filename,
            "status": m.status or "learning",
            "section": m.class_section or "Unknown",
            "date": m.upload_date.strftime("%b %d, %Y") if m.upload_date else "Unknown",
            "cloudinary_url": m.cloudinary_url
        })

    return library_map


@router.delete("/material/{mat_id}")
async def delete_material(mat_id: int, request: Request, db: Session = Depends(get_db)):
    teacher = get_current_teacher(request)
    material = db.query(models.StudyMaterial).filter_by(id=mat_id, teacher_id=teacher.id).first()
    if not material:
        raise HTTPException(status_code=404, detail="Material not found")
    # Purge corresponding vector chunks to prevent RAG pollution from stale embeddings
    if material.public_id:
        delete_document_vectors(material.public_id)
    db.delete(material)
    db.commit()
    return {"success": True}


@router.post("/upload-file")
async def upload_file_to_cloudinary(
    request: Request,
    file: UploadFile = File(...),
    subject_name: str = Form(...),
    section_name: str = Form(...),
    class_sections: str = Form(...),   # comma-separated list of sections
    db: Session = Depends(get_db)
):
    """
    Accepts a PDF file + metadata, uploads to Cloudinary server-side,
    saves a DB record, and queues background AI processing.
    """
    teacher = get_current_teacher(request)

    # ── Validate subject ──────────────────────────────────────────────────────
    subject = db.query(models.Subject).filter_by(name=subject_name).first()
    if not subject:
        raise HTTPException(status_code=400, detail=f"Subject '{subject_name}' not found")

    sections = [s.strip() for s in class_sections.split(",") if s.strip()] or ["Unknown"]

    # ── Upload to Cloudinary via Python SDK ───────────────────────────────────
    import cloudinary
    import cloudinary.uploader

    cloud_name, api_key, api_secret = _parse_cloudinary_url()
    if not api_key:
        raise HTTPException(status_code=500, detail="Cloudinary not configured")

    cloudinary.config(cloud_name=cloud_name, api_key=api_key, api_secret=api_secret)

    file_bytes = await file.read()
    clean_subj = re.sub(r'[^a-zA-Z0-9_\-]', '_', subject_name)
    clean_fname = re.sub(r'[^a-zA-Z0-9_\-\.]', '_', file.filename)
    safe_pub_id = f"{clean_subj}_{int(time.time())}_{clean_fname}"
    try:
        upload_result = cloudinary.uploader.upload(
            file_bytes,
            folder="mockmaster/materials/",
            resource_type="raw",
            public_id=safe_pub_id,
            overwrite=False,
        )
    except Exception as e:
        print(f"[Cloudinary Upload Error] {e}")
        raise HTTPException(status_code=502, detail=f"Cloudinary upload failed: {str(e)}")

    cloudinary_url = upload_result.get("secure_url")
    public_id = upload_result.get("public_id")

    # ── Save DB records (one per target section) ──────────────────────────────
    import tasks

    material_ids = []
    for sec in sections:
        new_mat = models.StudyMaterial(
            filename=file.filename,
            cloudinary_url=cloudinary_url,
            public_id=public_id,
            section_name=section_name,
            class_section=sec,
            subject_id=subject.id,
            teacher_id=teacher.id,
            status="learning"
        )
        db.add(new_mat)
        db.flush()
        material_ids.append(new_mat.id)

    db.commit()

    # ── Queue background PDF → vector DB task ─────────────────────────────────
    # Huey tasks are called directly (not .delay()) — Huey enqueues automatically
    try:
        tasks.process_pdf_task(material_ids, cloudinary_url, subject.name, section_name)
    except Exception as e:
        print(f"[Huey Queue Error] {e}")
        # Non-fatal: file is saved, AI processing will be retried later

    return {
        "success": True,
        "filename": file.filename,
        "cloudinary_url": cloudinary_url,
        "sections": sections,
        "message": f"'{file.filename}' uploaded and queued for AI processing."
    }

@router.get("/mock-assignments")
async def get_mock_assignments(request: Request, db: Session = Depends(get_db)):
    from sqlalchemy.orm import joinedload
    teacher = get_current_teacher(request)
    assignments = db.query(models.MockInterviewAssignment).options(
        joinedload(models.MockInterviewAssignment.subject)
    ).filter_by(teacher_id=teacher.id).all()

    res = []
    for a in assignments:
        sub = a.subject
        res.append({
            "id": a.id,
            "title": a.title,
            "subject": sub.name if sub else "Unknown",
            "difficulty_level": a.difficulty_level,
            "num_questions": a.num_questions,
            "time_limit_minutes": a.time_limit_minutes,
            "due_date": a.due_date.strftime("%Y-%m-%d %H:%M") if a.due_date else None,
            "marks_per_question": a.marks_per_question,
            "status": a.status
        })
    return res

@router.post("/mock-assignments")
async def create_mock_assignment(
    request: Request,
    file: UploadFile = File(...),
    subject_name: str = Form(...),
    section_name: str = Form(...),
    target_sections: str = Form(...),
    difficulty_level: str = Form(...),
    num_questions: int = Form(5),
    time_limit_minutes: int = Form(15),
    marks_per_question: int = Form(10),
    due_date: str = Form(None),
    due_time: str = Form(None),
    db: Session = Depends(get_db)
):
    teacher = get_current_teacher(request)

    sub = db.query(models.Subject).filter(models.Subject.name.ilike(subject_name)).first()
    if not sub:
        raise HTTPException(status_code=400, detail="Subject not found")

    try:
        sections = json.loads(target_sections)
    except json.JSONDecodeError:
        sections = [target_sections]

    # Upload to Cloudinary
    import cloudinary
    import cloudinary.uploader
    import time

    cloud_name, api_key, api_secret = _parse_cloudinary_url()
    if not api_key:
        raise HTTPException(status_code=500, detail="Cloudinary not configured in environment")

    cloudinary.config(cloud_name=cloud_name, api_key=api_key, api_secret=api_secret)

    try:
        file_bytes = await file.read()
        clean_subj = re.sub(r'[^a-zA-Z0-9_\-]', '_', subject_name)
        clean_fname = re.sub(r'[^a-zA-Z0-9_\-\.]', '_', file.filename)
        safe_pub_id = f"{clean_subj}_assign_{int(time.time())}_{clean_fname}"
        upload_result = cloudinary.uploader.upload(
            file_bytes,
            folder="mockmaster/materials/",
            resource_type="raw",
            public_id=safe_pub_id,
            overwrite=False,
        )
    except Exception as e:
        print(f"[Cloudinary Upload Error] {e}")
        raise HTTPException(status_code=502, detail=f"Cloudinary upload failed: {str(e)}")

    cloudinary_url = upload_result.get("secure_url")
    public_id = upload_result.get("public_id")

    # Save to StudyMaterials
    import tasks
    material_ids = []
    for sec in sections:
        new_mat = models.StudyMaterial(
            filename=file.filename,
            cloudinary_url=cloudinary_url,
            public_id=public_id,
            section_name=section_name,
            class_section=sec,
            subject_id=sub.id,
            teacher_id=teacher.id,
            status="learning"
        )
        db.add(new_mat)
        db.flush()
        material_ids.append(new_mat.id)

    db.commit()

    # Queue AI processing
    try:
        tasks.process_pdf_task(material_ids, cloudinary_url, sub.name, section_name)
    except Exception as e:
        print(f"[Huey Queue Error] {e}")

    # Combine Due Date & Time
    from datetime import datetime
    combined_due = None
    if due_date and due_date.strip():
        try:
            d_str = due_date.strip()
            t_str = due_time.strip() if due_time and due_time.strip() else "23:59"

            # fix date: if DD/MM/YYYY, convert to YYYY-MM-DD
            if '/' in d_str:
                parts = d_str.split('/')
                if len(parts) == 3 and len(parts[2]) == 4: # DD/MM/YYYY
                    d_str = f'{parts[2]}-{parts[1]}-{parts[0]}'

            # fix time: remove seconds, remove AM/PM
            t_str = t_str.upper()
            is_pm = 'PM' in t_str
            is_am = 'AM' in t_str

            t_str = t_str.replace(' AM', '').replace(' PM', '').replace('AM', '').replace('PM', '')

            match = re.search(r'(\d+):(\d+)', t_str)
            if match:
                hh = int(match.group(1))
                mm = int(match.group(2))
                if is_pm and hh < 12:
                    hh += 12
                if is_am and hh == 12:
                    hh = 0
                t_str = f'{hh:02d}:{mm:02d}'
            else:
                t_str = "23:59" # fallback if time parse fails

            combined_due = datetime.strptime(f"{d_str}T{t_str}", "%Y-%m-%dT%H:%M")
        except Exception as e:
            print(f"[Date Parsing Error] {e}")
            pass

    # Create Assignment Record
    a = models.MockInterviewAssignment(
        teacher_id=teacher.id,
        subject_id=sub.id,
        title=f"Assignment: {section_name}",
        difficulty_level=difficulty_level,
        num_questions=num_questions,
        time_limit_minutes=time_limit_minutes,
        due_date=combined_due,
        marks_per_question=marks_per_question,
        status="active"
    )
    db.add(a)
    db.commit()
    db.refresh(a)
    return {"success": True, "id": a.id, "message": "Assignment created and PDF queued for AI"}

@router.put("/mock-assignments/{assignment_id}/due-date")
async def update_mock_assignment_due_date(assignment_id: int, request: Request, data: dict, db: Session = Depends(get_db)):
    teacher = get_current_teacher(request)
    a = db.query(models.MockInterviewAssignment).filter_by(id=assignment_id, teacher_id=teacher.id).first()
    if not a:
        raise HTTPException(status_code=404, detail="Assignment not found")

    from datetime import datetime
    due_date = data.get("due_date")
    due_time = data.get("due_time")

    if due_date and due_time:
        try:
            a.due_date = datetime.strptime(f"{due_date}T{due_time}", "%Y-%m-%dT%H:%M")
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid date format")
    else:
        a.due_date = None

    db.commit()
    return {"success": True, "message": "Due date updated"}

@router.delete("/mock-assignments/{id}")
async def delete_mock_assignment(id: int, request: Request, db: Session = Depends(get_db)):
    teacher = get_current_teacher(request)
    a = db.query(models.MockInterviewAssignment).filter_by(id=id, teacher_id=teacher.id).first()
    if a:
        db.delete(a)
        db.commit()
        return {"success": True}
    return {"error": "Not found"}

