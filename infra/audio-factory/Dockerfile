FROM python:3.12-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg ca-certificates postgresql-client \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir boto3

WORKDIR /app
COPY scripts/audio/ /app/scripts/audio/
COPY content/ /app/content/

ENTRYPOINT ["python3", "/app/scripts/audio/factory.py"]
