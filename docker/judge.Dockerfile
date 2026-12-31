# Autojudge do BOCAdeLobo.
#
# Este container NAO executa codigo de time: ele orquestra. Cada submissao roda
# num container separado, criado a partir da imagem de sandbox. Por isso aqui
# so precisa do cliente do Docker.
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl gnupg \
    && install -m 0755 -d /etc/apt/keyrings \
    && curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc \
    && chmod a+r /etc/apt/keyrings/docker.asc \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian bookworm stable" \
       > /etc/apt/sources.list.d/docker.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends docker-ce-cli \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

FROM base AS build
# Sem TTY, o pnpm aborta ao limpar o node_modules do build; CI=true confirma.
ENV CI=true
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/judge/package.json apps/judge/
RUN pnpm install --frozen-lockfile

COPY packages/shared packages/shared
COPY apps/judge apps/judge
RUN pnpm --filter @bocadelobo/shared build \
    && pnpm --filter @bocadelobo/judge exec tsc -p tsconfig.json

RUN pnpm install --frozen-lockfile --prod

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/packages/shared/package.json ./packages/shared/
# O shared depende do zod: sem o node_modules dele o import falha em runtime.
COPY --from=build /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=build /app/apps/judge/dist ./apps/judge/dist
COPY --from=build /app/apps/judge/node_modules ./apps/judge/node_modules
COPY --from=build /app/apps/judge/package.json ./apps/judge/

WORKDIR /app/apps/judge
CMD ["node", "dist/main.js"]
