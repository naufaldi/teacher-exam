FROM node:22-alpine AS build
RUN corepack enable && corepack prepare pnpm@10.34.10 --activate
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json .pnpmfile.cjs ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/ui/package.json packages/ui/
RUN pnpm install --frozen-lockfile --ignore-scripts

COPY . .

ARG VITE_API_URL
ARG VITE_APP_ORIGIN
ARG VITE_APP_VERSION=prod
ARG VITE_BUILD_ID=prod
ARG VITE_SENTRY_DSN=
ARG VITE_DELIVERY_ENABLED=
ENV VITE_API_URL=$VITE_API_URL
ENV VITE_APP_ORIGIN=$VITE_APP_ORIGIN
ENV VITE_APP_VERSION=$VITE_APP_VERSION
ENV VITE_BUILD_ID=$VITE_BUILD_ID
ENV VITE_SENTRY_DSN=$VITE_SENTRY_DSN
ENV VITE_DELIVERY_ENABLED=$VITE_DELIVERY_ENABLED

RUN pnpm --filter @teacher-exam/web build

FROM caddy:alpine AS runtime
RUN apk add --no-cache nodejs
COPY apps/web/Caddyfile /etc/caddy/Caddyfile
COPY apps/web/docker-entrypoint.sh /docker-entrypoint.sh
COPY apps/web/server/preview-server.mjs /opt/preview/preview-server.mjs
COPY apps/web/src/lib/share-preview.ts /opt/preview/share-preview.ts
COPY apps/web/src/lib/preview-origin.ts /opt/preview/preview-origin.ts
COPY --from=build /app/apps/web/dist /srv
RUN chmod +x /docker-entrypoint.sh
EXPOSE 80
ENTRYPOINT ["/docker-entrypoint.sh"]
