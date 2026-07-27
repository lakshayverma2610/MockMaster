#!/bin/bash
set -e

echo "🔧 Preparing database & seeding..."
python seeder.py

if [ $# -eq 0 ]; then
    echo "✅ Backend ready! Starting FastAPI with Uvicorn..."
    exec uvicorn main:app_asgi --host 0.0.0.0 --port 5001 --workers 1
else
    echo "⚡ Starting specialized process..."
    exec "$@"
fi
