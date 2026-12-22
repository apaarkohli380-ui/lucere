# Lucere - container for going online (Render, or any Docker host)
FROM python:3.12-slim

# Fonts so PDFs can show symbols like π and →
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .

# Online settings: public mode on, debug off
ENV PUBLIC_MODE=1 LUCERE_DEBUG=0 PORT=10000
EXPOSE 10000

# One worker keeps the free-trial counts in one place; threads handle many people at once
CMD gunicorn app:app --bind 0.0.0.0:$PORT --workers 1 --threads 8 --timeout 180
