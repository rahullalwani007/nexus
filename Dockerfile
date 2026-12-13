# NEXUS has no npm dependencies. Node 22.13 or newer is required (built-in SQLite).
FROM node:22-bookworm-slim
# Optional: read scanned PDFs and photos of documents. Remove this line for a smaller image.
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils tesseract-ocr && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY . .
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/data
RUN mkdir -p /data && chown node:node /data
VOLUME /data
EXPOSE 3000
USER node
CMD ["node", "server/index.js"]
