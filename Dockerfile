FROM python:3.11-slim

# Set working directory
WORKDIR /app

# Install system dependencies 
RUN apt-get update && apt-get install -y \
    build-essential \
    libpq-dev \
    mailcap \
    ffmpeg \
    && rm -rf /var/lib/apt/lists/*

# Copy requirements
COPY requirements.txt .

# Install dependencies
RUN pip install --no-cache-dir -r requirements.txt

# Copy application code
COPY . .

# Create uploads directory for avatar and file storage
RUN mkdir -p uploads/avatars

# Copy and prepare entrypoint script
COPY entrypoint.sh .
RUN chmod +x entrypoint.sh

# Expose port
EXPOSE 5001

# Use entrypoint to run migrations/seeding ONCE, then start Gunicorn
ENTRYPOINT ["./entrypoint.sh"]
