FROM python:3.11-slim

WORKDIR /app

COPY eval/hand/requirements.txt /app/eval/hand/requirements.txt
RUN pip install --no-cache-dir -r /app/eval/hand/requirements.txt

COPY eval/hand /app/eval/hand

ENTRYPOINT ["python", "/app/eval/hand/score.py"]
