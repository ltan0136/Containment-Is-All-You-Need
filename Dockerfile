FROM node:24.24.0-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY src/ src/
COPY policy/ policy/
COPY public/ public/
COPY tools/ tools/
USER node
