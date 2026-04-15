FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    bash \
    ca-certificates \
    chromium \
    curl \
  && rm -rf /var/lib/apt/lists/*

ENV PATH="/root/.local/bin:${PATH}"
ENV PLAYWRIGHT_CHROMIUM_PATH="/usr/bin/chromium"
ENV ONCHAINOS_CLI_PATH="/root/.local/bin/onchainos"
ENV NODE_ENV="production"

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

RUN curl -fsSL https://raw.githubusercontent.com/okx/onchainos-skills/main/install.sh | sh \
  && onchainos --version

COPY src ./src

CMD ["node", "src/index.js"]
