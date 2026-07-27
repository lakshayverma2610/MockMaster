from sqlalchemy import Column, Integer, String, Text, DateTime, ForeignKey, Boolean, JSON
from sqlalchemy.orm import relationship
from datetime import datetime
from database import Base

import bcrypt
if not hasattr(bcrypt, "__about__"):
    class About:
        __version__ = getattr(bcrypt, "__version__", "4.0.0")
    bcrypt.__about__ = About

class Domain(Base):
    __tablename__ = 'domains'
    id = Column(Integer, primary_key=True)
    name = Column(String(100), unique=True, nullable=False)
    fields = relationship('Field', back_populates='domain', lazy=True)

class Field(Base):
    __tablename__ = 'fields'
    id = Column(Integer, primary_key=True)
    name = Column(String(100), nullable=False)
    domain_id = Column(Integer, ForeignKey('domains.id'), nullable=False)
    domain = relationship('Domain', back_populates='fields')
    subjects = relationship('Subject', back_populates='field', lazy=True)

class Subject(Base):
    __tablename__ = 'subjects'
    id = Column(Integer, primary_key=True)
    name = Column(String(100), nullable=False)
    field_id = Column(Integer, ForeignKey('fields.id'), nullable=False)
    field = relationship('Field', back_populates='subjects')
    topics = relationship('Topic', back_populates='subject', lazy=True)
    materials = relationship('StudyMaterial', back_populates='subject', lazy=True)
    interviews = relationship('InterviewResult', back_populates='subject', lazy=True)

class Topic(Base):
    __tablename__ = 'topics'
    id = Column(Integer, primary_key=True)
    name = Column(String(150), nullable=False)
    subject_id = Column(Integer, ForeignKey('subjects.id'), nullable=False)
    subject = relationship('Subject', back_populates='topics')

class User(Base):
    __tablename__ = 'users'
    id = Column(Integer, primary_key=True)
    username = Column(String(150), unique=True, nullable=False)
    full_name = Column(String(150))
    password = Column(String(150), nullable=True)
    google_id = Column(String(100), unique=True, nullable=True)
    role = Column(String(50), default='student')
    department = Column(String(100))
    field = Column(String(100))
    urn = Column(String(50), unique=True, nullable=True)
    semester = Column(String(50))
    class_section = Column(String(50))
    batch_year = Column(String(50))
    avatar_url = Column(String(255), nullable=True)
    token_version = Column(Integer, default=1)
    is_active = Column(Boolean, default=True)

    results = relationship('InterviewResult', back_populates='student', lazy=True)
    uploaded_materials = relationship('StudyMaterial', back_populates='teacher', lazy=True)

    def set_password(self, password: str):
        salt = bcrypt.gensalt()
        self.password = bcrypt.hashpw(password.encode('utf-8')[:72], salt).decode('utf-8')
        if self.token_version is not None:
            self.token_version += 1
        else:
            self.token_version = 2

    def check_password(self, password: str):
        if not self.password or not password:
            return False
        try:
            return bcrypt.checkpw(password.encode('utf-8')[:72], self.password.encode('utf-8'))
        except Exception:
            return False

class StudyMaterial(Base):
    __tablename__ = 'study_materials'
    id = Column(Integer, primary_key=True)
    filename = Column(String(255), nullable=False)
    cloudinary_url = Column(Text, nullable=True)
    public_id = Column(String(255), nullable=True)
    status = Column(String(50), default='learning')
    section_name = Column(String(100))
    semester = Column(String(50))
    class_section = Column(String(50))
    batch_year = Column(String(50))
    upload_date = Column(DateTime, default=datetime.utcnow)
    teacher_id = Column(Integer, ForeignKey('users.id'), nullable=False, index=True)
    subject_id = Column(Integer, ForeignKey('subjects.id'), nullable=False, index=True)

    teacher = relationship('User', back_populates='uploaded_materials')
    subject = relationship('Subject', back_populates='materials')

class MockInterviewAssignment(Base):
    __tablename__ = 'mock_interview_assignments'
    id = Column(Integer, primary_key=True)
    teacher_id = Column(Integer, ForeignKey('users.id'), nullable=False)
    subject_id = Column(Integer, ForeignKey('subjects.id'), nullable=False)
    title = Column(String(200), nullable=False)
    difficulty_level = Column(String(50), nullable=False)
    num_questions = Column(Integer, nullable=False, default=5)
    time_limit_minutes = Column(Integer, nullable=False, default=15)
    due_date = Column(DateTime, nullable=True)
    marks_per_question = Column(Integer, default=10)
    status = Column(String(50), default='active')  # scheduled, active, closed
    created_at = Column(DateTime, default=datetime.utcnow)

    teacher = relationship('User', backref='assignments_created')
    subject = relationship('Subject', backref='mock_assignments')

class InterviewResult(Base):
    __tablename__ = 'interview_results'
    id = Column(Integer, primary_key=True)
    difficulty = Column(String(50))
    score = Column(Integer)
    feedback = Column(Text)
    topic_name = Column(Text)
    question_text = Column(Text, nullable=True)
    user_answer = Column(Text, nullable=True)
    correct_answer = Column(Text, nullable=True)
    session_id = Column(String(50), nullable=True)
    date_completed = Column(DateTime, default=datetime.utcnow)
    user_id = Column(Integer, ForeignKey('users.id'), nullable=False, index=True)
    subject_id = Column(Integer, ForeignKey('subjects.id'), nullable=True, index=True)
    assignment_id = Column(Integer, ForeignKey('mock_interview_assignments.id'), nullable=True)
    is_assignment = Column(Boolean, default=False)

    student = relationship('User', back_populates='results')
    subject = relationship('Subject', back_populates='interviews')
    assignment = relationship('MockInterviewAssignment', backref='results')

class FacultyAssignment(Base):
    __tablename__ = 'faculty_assignments'
    id = Column(Integer, primary_key=True)
    teacher_email = Column(String(150), nullable=False)
    subject_id = Column(Integer, ForeignKey('subjects.id'), nullable=False, index=True)
    section_name = Column(String(50))
    semester = Column(String(50))

class BreakoutRoom(Base):
    __tablename__ = 'breakout_rooms'
    id = Column(Integer, primary_key=True)
    room_id = Column(String(50), unique=True, nullable=False)
    topic_id = Column(Integer, ForeignKey('topics.id'), nullable=False, index=True)
    created_by = Column(Integer, ForeignKey('users.id'), nullable=False, index=True)
    status = Column(String(20), default='active')
    created_at = Column(DateTime, default=datetime.utcnow)

    participants = relationship('BreakoutParticipant', back_populates='room', lazy=True)
    messages = relationship('BreakoutMessage', back_populates='room', lazy=True)
    evaluation = relationship('BreakoutEvaluation', back_populates='room', uselist=False)

class BreakoutParticipant(Base):
    __tablename__ = 'breakout_participants'
    id = Column(Integer, primary_key=True)
    room_id = Column(Integer, ForeignKey('breakout_rooms.id'), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey('users.id'), nullable=False, index=True)
    status = Column(String(20), default='admitted')
    joined_at = Column(DateTime, default=datetime.utcnow)
    room = relationship('BreakoutRoom', back_populates='participants')

class BreakoutMessage(Base):
    __tablename__ = 'breakout_messages'
    id = Column(Integer, primary_key=True)
    room_id = Column(Integer, ForeignKey('breakout_rooms.id'), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey('users.id'), nullable=True, index=True)
    content = Column(Text, nullable=False)
    timestamp = Column(DateTime, default=datetime.utcnow)
    is_ai = Column(Boolean, default=False)
    recipient_type = Column(String(50), default='everyone') # 'everyone', 'direct', 'selected'
    recipient_id = Column(Integer, nullable=True) # Used if direct

    room = relationship('BreakoutRoom', back_populates='messages')

class BreakoutEvaluation(Base):
    __tablename__ = 'breakout_evaluations'
    id = Column(Integer, primary_key=True)
    room_id = Column(Integer, ForeignKey('breakout_rooms.id'), nullable=False, index=True)
    overall_score = Column(Integer)
    bloom_analysis = Column(JSON)
    instructor_summary = Column(Text)
    key_themes = Column(JSON)
    student_participation = Column(JSON)
    completed_at = Column(DateTime, default=datetime.utcnow)
    room = relationship('BreakoutRoom', back_populates='evaluation')