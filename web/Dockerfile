# Frontend / web image – rögzített alap-image verzió
FROM nginx:1.27.2-alpine

# Alapértelmezett konfiguráció lecserélése a sajátunkra
RUN rm /etc/nginx/conf.d/default.conf
COPY nginx.conf /etc/nginx/conf.d/app.conf
COPY html/ /usr/share/nginx/html/

EXPOSE 80

# Az alpine image-ben a busybox wget elérhető
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1
