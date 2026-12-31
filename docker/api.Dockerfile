# API do BOCAdeLobo.
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable

# openssl e exigido pelo Prisma; postgresql-client fornece o pg_dump usado
# pelo backup; tar empacota o backup completo.
#
# O pg_dump precisa ser da mesma versao maior do servidor: o do bookworm e o 15
# e ele recusa dumpar o postgres:16 do compose. Por isso vem do repositorio
# oficial do PostgreSQL, e nao do Debian.
RUN apt-get update && apt-get install -y --no-install-recommends \
      openssl tar ca-certificates curl gnupg \
    && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc \
         | gpg --dearmor -o /usr/share/keyrings/pgdg.gpg \
    && echo 'deb [signed-by=/usr/share/keyrings/pgdg.gpg] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main' \
         > /etc/apt/sources.list.d/pgdg.list \
    && apt-get update && apt-get install -y --no-install-recommends postgresql-client-16 \
    && apt-get purge -y curl gnupg && apt-get autoremove -y \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

FROM base AS build
# Sem TTY, o pnpm aborta ao limpar o node_modules do build; CI=true confirma.
ENV CI=true
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile

COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @bocadelobo/shared build \
    && pnpm --filter @bocadelobo/api exec prisma generate \
    && pnpm --filter @bocadelobo/api exec tsc -p tsconfig.json

# Remove as dependencias de desenvolvimento da imagem final.
RUN pnpm install --frozen-lockfile --prod

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/packages/shared/package.json ./packages/shared/
# O shared depende do zod: sem o node_modules dele o import falha em runtime.
COPY --from=build /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=build /app/apps/api/package.json ./apps/api/
COPY --from=build /app/apps/api/prisma ./apps/api/prisma
# O seed roda em TypeScript (tsx) e importa de src/: sem isso `db seed` falha.
COPY --from=build /app/apps/api/src ./apps/api/src

WORKDIR /app/apps/api
EXPOSE 4000

# Aplica as migracoes antes de subir: a API nunca sobe contra um banco com
# schema antigo, que seria uma forma silenciosa de perder dados na prova.
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && node dist/server.js"]
