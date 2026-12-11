# Backend / API image – rögzített alap-image verzió
FROM python:3.12.7-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    APP_VERSION=1.2.0

WORKDIR /app

# Előbb csak a függőségek -> jobb build-cache
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py .

# Ne rootként fusson az alkalmazás
RUN useradd --create-home --uid 10001 appuser
USER appuser

EXPOSE 5000

# A slim image-ben nincs curl, ezért Pythonnal ellenőrizzük az egészséget
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:5000/api/health', timeout=2).status == 200 else 1)"

# Gunicorn: éles WSGI szerver, 2 worker / konténer
CMD ["gunicorn", "--bind", "0.0.0.0:5000", "--workers", "2", "--access-logfile", "-", "app:app"]
