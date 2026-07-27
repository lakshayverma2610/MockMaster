import json
import os
from database import SessionLocal, engine
import models

def seed_data():
    db = SessionLocal()
    try:
        # 1. Seed Curriculum (Domains, Fields, Subjects)
        if os.path.exists('curriculum_data.json'):
            with open('curriculum_data.json', 'r') as f:
                data = json.load(f)
                for domain_name, fields in data.items():
                    domain = db.query(models.Domain).filter_by(name=domain_name).first()
                    if not domain:
                        domain = models.Domain(name=domain_name)
                        db.add(domain)
                        db.flush()

                    for field_name, subjects in fields.items():
                        field = db.query(models.Field).filter_by(name=field_name, domain_id=domain.id).first()
                        if not field:
                            field = models.Field(name=field_name, domain_id=domain.id)
                            db.add(field)
                            db.flush()

                        for sub_name in subjects:
                            sub = db.query(models.Subject).filter_by(name=sub_name, field_id=field.id).first()
                            if not sub:
                                sub = models.Subject(name=sub_name, field_id=field.id)
                                db.add(sub)

        # 2. Seed Chapters (Topics)
        if os.path.exists('chapters_data.json'):
            with open('chapters_data.json', 'r') as f:
                data = json.load(f)
                for sub_name, chapters in data.items():
                    subject = db.query(models.Subject).filter_by(name=sub_name).first()
                    if subject:
                        for ch_name in chapters:
                            topic = db.query(models.Topic).filter_by(name=ch_name, subject_id=subject.id).first()
                            if not topic:
                                topic = models.Topic(name=ch_name, subject_id=subject.id)
                                db.add(topic)

        # 3. Seed Faculty and Faculty Assignments
        if os.path.exists('faculty_data.json'):
            with open('faculty_data.json', 'r') as f:
                data = json.load(f)
                for entry in data:
                    email = entry.get('email')
                    name = entry.get('name', 'Faculty Member')

                    # Create User record for faculty if it doesn't exist
                    faculty_user = db.query(models.User).filter_by(username=email).first()
                    if not faculty_user:
                        faculty_user = models.User(
                            username=email,
                            full_name=name,
                            role="faculty"
                        )
                        faculty_user.set_password("password123")
                        db.add(faculty_user)
                        db.flush()

                    # Seed their assignments
                    assignments = entry.get('assignments', [])
                    for assign in assignments:
                        sub_name = assign.get('subject')
                        semester = assign.get('semester')
                        sections = assign.get('sections', [])

                        subject = db.query(models.Subject).filter_by(name=sub_name).first()
                        if subject:
                            for sec in sections:
                                assignment = db.query(models.FacultyAssignment).filter_by(
                                    teacher_email=email, subject_id=subject.id, section_name=sec, semester=semester
                                ).first()
                                if not assignment:
                                    assignment = models.FacultyAssignment(
                                        teacher_email=email,
                                        subject_id=subject.id,
                                        section_name=sec,
                                        semester=semester
                                    )
                                    db.add(assignment)

        # 4. Seed Test Users (Student, Admin, Teacher)
        users_to_seed = [
            {"email": "student@iilm.edu", "name": "Test Student", "role": "student"},
            {"email": "student2@iilm.edu", "name": "Test Student 2", "role": "student"},
            {"email": "admin@iilm.edu", "name": "System Admin", "role": "admin"},
            {"email": "teacher@iilm.edu", "name": "Test Faculty", "role": "faculty"}
        ]
        for u in users_to_seed:
            test_user = db.query(models.User).filter_by(username=u["email"]).first()
            if not test_user:
                test_user = models.User(
                    username=u["email"],
                    full_name=u["name"],
                    role=u["role"]
                )
                test_user.set_password("password123")
                db.add(test_user)

        db.commit()
        print("✅ Database seeding completed successfully!")
    except Exception as e:
        db.rollback()
        print(f"❌ Error during seeding: {e}")
    finally:
        db.close()

def init_db():
    from alembic.config import Config
    from alembic import command
    from sqlalchemy import inspect
    
    alembic_cfg = Config("alembic.ini")
    inspector = inspect(engine)
    tables = inspector.get_table_names()
    
    if "alembic_version" not in tables:
        if "users" in tables:
            print("[Alembic] Existing database detected without alembic_version. Stamping 'head'...")
            command.stamp(alembic_cfg, "head")
        else:
            print("[Alembic] New database detected. Running migrations...")
            command.upgrade(alembic_cfg, "head")
    else:
        print("[Alembic] Existing database detected with alembic_version. Running migrations...")
        command.upgrade(alembic_cfg, "head")

if __name__ == "__main__":
    init_db()
    seed_data()
