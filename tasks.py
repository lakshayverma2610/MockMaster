import os
from huey import RedisHuey
from database import SessionLocal
import models
from vector_store import build_vector_db
from dotenv import load_dotenv

load_dotenv()

# Initialize Huey with Redis
huey = RedisHuey('mockmaster-tasks', url=os.getenv('CACHE_REDIS_URL', 'redis://localhost:6379/0'))

@huey.task()
def process_pdf_task(material_ids, c_url, sub_name, top_name):
    # This runs in a separate process!
    # We use SessionLocal directly under FastAPI.
    db = SessionLocal()
    try:
        print(f"🚀 AI starting to learn: {sub_name} - {top_name}")

        # 1. Process into AI Memory
        build_vector_db(c_url, {"subject": sub_name, "topic": top_name})

        # 2. Update Database status to 'ready'
        materials = db.query(models.StudyMaterial).filter(models.StudyMaterial.id.in_(material_ids)).all()
        for m in materials:
            m.status = 'ready'

        db.commit()
        print(f"✅ AI finished learning: {sub_name} - {top_name}")

    except Exception as e:
        print(f"❌ AI Error learning {top_name}: {str(e)}")
        db.rollback()
        try:
            materials = db.query(models.StudyMaterial).filter(models.StudyMaterial.id.in_(material_ids)).all()
            for m in materials:
                m.status = 'error'
            db.commit()
        except Exception as inner_e:
            print(f"❌ Inner DB error while setting error status: {inner_e}")
    finally:
        db.close()

@huey.task()
def evaluate_breakout_task(room_id):
    # Enqueue evaluation in Huey worker with a dedicated database session context
    from breakout_logic import evaluate_breakout_session
    db = SessionLocal()
    try:
        print(f"🚀 AI starting breakout session evaluation for: {room_id}")
        evaluate_breakout_session(room_id, db)
        print(f"✅ AI finished breakout session evaluation: {room_id}")
    except Exception as e:
        print(f"❌ AI Error evaluating breakout session {room_id}: {str(e)}")
    finally:
        db.close()

