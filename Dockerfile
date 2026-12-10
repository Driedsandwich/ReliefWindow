FROM node:22-bookworm-slim AS ui-build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY ui/ ./ui/
RUN npm run ui:build

FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src/ ./src/
COPY data/tokyo/ ./data/tokyo/
COPY rules.json ./
COPY --from=ui-build /app/ui/dist ./ui/dist
ENV RELIEF_DATA_DIR=/data
CMD ["node", "src/cli.ts", "demo"]
