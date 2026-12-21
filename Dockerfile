# One image runs the API and serves the web app. Plain Node + plain PostgreSQL, so it moves to any host (IRD rule: host in Nepal).
FROM node:24-slim AS build
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile=false && pnpm --filter @app/web build

FROM node:24-slim
RUN corepack enable
WORKDIR /app
COPY --from=build /app /app
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
CMD ["sh", "-c", "pnpm --filter @app/api migrate && pnpm --filter @app/api start"]
