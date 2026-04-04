FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends libatomic1 ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY supabase ./supabase
COPY scripts/apply-schema.js ./scripts/apply-schema.js

ENV NODE_ENV=production

CMD ["node", "src/index.js"]
