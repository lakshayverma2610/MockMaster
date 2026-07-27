from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session
from database import get_db
import models

router = APIRouter(prefix="/api/student", tags=["Student"])

@router.get("/curriculum")
def get_curriculum(request: Request, db: Session = Depends(get_db)):
    from sqlalchemy.orm import joinedload
    student = getattr(request.state, "user", None)
    student_section = getattr(student, "class_section", None) if student else None

    # Eager load subject and teacher to avoid N+1
    materials = db.query(models.StudyMaterial).options(
        joinedload(models.StudyMaterial.subject),
        joinedload(models.StudyMaterial.teacher)
    ).filter(models.StudyMaterial.status == 'ready').all()

    unlocked_data = {}
    last_professor = None

    # Pre-fetch topics to avoid N+1
    all_topics = db.query(models.Topic).all()
    topic_map = {(t.subject_id, t.name): t.id for t in all_topics}

    for m in materials:
        sub = m.subject
        if not sub:
            continue
        if sub.name not in unlocked_data:
            unlocked_data[sub.name] = {}

        topic_id = topic_map.get((sub.id, m.section_name))
        if topic_id:
            unlocked_data[sub.name][m.section_name] = topic_id

        if m.teacher and m.teacher.full_name:
            if last_professor is None or (student_section and m.class_section == student_section):
                last_professor = m.teacher.full_name

    return {
        "subjects": [{"name": k, "topics": [{"name": tn, "id": tid} for tn, tid in v.items()]} for k, v in unlocked_data.items()],
        "last_professor": last_professor or "Your Professor"
    }

@router.get("/stats")
def get_stats(request: Request, db: Session = Depends(get_db)):
    user = getattr(request.state, "user", None)
    user_id = user.id if (user and user.is_authenticated) else 1

    results_asc = (
        db.query(models.InterviewResult)
        .filter_by(user_id=user_id)
        .order_by(models.InterviewResult.date_completed.asc())
        .all()
    )

    practice_results = [r for r in results_asc if not r.is_assignment]
    assignment_results = [r for r in results_asc if r.is_assignment]

    total = len(results_asc)
    correct = sum(1 for r in results_asc if r.score >= 5)

    def process_chart(res_list):
        labels = [r.date_completed.strftime("%b %d") for r in res_list]
        data = [min(r.score * 10, 100) for r in res_list]
        return labels, data

    practice_labels, practice_data = process_chart(practice_results)
    assignment_labels, assignment_data = process_chart(assignment_results)

    recent_results = list(reversed(results_asc))[:5]
    recent = [
        {
            "topic": r.topic_name or "Unknown Topic",
            "score": r.score,
            "date": r.date_completed.strftime("%b %d"),
            "type": "Assignment" if r.is_assignment else "Practice"
        }
        for r in recent_results
    ]

    return {
        "total": total,
        "correct": correct,
        "wrong": total - correct,
        "total_score": sum(r.score for r in results_asc),
        "recent": recent,
        "chart_labels": practice_labels,       # For backward compat/Practice chart
        "chart_data": practice_data,           # For backward compat/Practice chart
        "practice_labels": practice_labels,
        "practice_data": practice_data,
        "assignment_labels": assignment_labels,
        "assignment_data": assignment_data
    }

@router.get("/mock-assignments")
def get_student_assignments(request: Request, db: Session = Depends(get_db)):
    from sqlalchemy.orm import joinedload
    _student = getattr(request.state, "user", None)
    assignments = db.query(models.MockInterviewAssignment).options(
        joinedload(models.MockInterviewAssignment.subject)
    ).filter_by(status="active").all()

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
            "marks_per_question": a.marks_per_question,
            "due_date": a.due_date.strftime("%b %d, %Y") if a.due_date else None,
            "topic": sub.name if sub else "General"
        })
    return res

@router.get("/materials")
def get_student_materials(request: Request, db: Session = Depends(get_db)):
    from sqlalchemy.orm import joinedload
    student = getattr(request.state, "user", None)
    _student_section = getattr(student, "class_section", None) if student else None

    materials = db.query(models.StudyMaterial).options(
        joinedload(models.StudyMaterial.subject)
    ).filter(models.StudyMaterial.status == 'ready').all()

    res = []
    for m in materials:
        sub = m.subject
        res.append({
            "id": m.id,
            "subject": sub.name if sub else "Unknown",
            "unit": m.section_name,
            "file_url": m.cloudinary_url,
            "teacher_id": m.teacher_id,
            "class_section": m.class_section
        })
    return res
