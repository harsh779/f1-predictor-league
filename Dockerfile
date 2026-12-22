FROM node:22-alpine

ENV NODE_ENV=production
# The embedded data service needs a folder that the unprivileged user may write to.
ENV DATA_DIR=/tmp/f1-live-api
WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY server.js ./
COPY src ./src
COPY scripts ./scripts
COPY public ./public

USER node
EXPOSE 3000
HEALTHCHECK CMD wget -qO- "http://127.0.0.1:${PORT:-3000}/healthz" || exit 1
CMD ["node", "server.js"]
