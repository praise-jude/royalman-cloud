# Royalman Cloud dashboard API. Talks to Docker only via docker-socket-proxy (DOCKER_HOST=tcp://docker-proxy:2375).
FROM node:22-alpine
RUN apk add --no-cache git tini
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data
RUN mkdir -p /data /work /srv/env && chown node:node /data /work /srv/env
USER node
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --retries=3 CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["sh", "-c", "node src/migrate.js && node src/index.js"]
