FROM ghcr.io/typst/typst:0.15.1 AS typst
FROM docker:27-cli AS docker

FROM oven/bun:1.4.5-debian
RUN apt-get update && apt-get install -y --no-install-recommends git unzip fonts-liberation ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=typst /bin/typst /usr/local/bin/typst
COPY --from=docker /usr/local/bin/docker /usr/local/bin/docker
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY src src
COPY runners runners
ENV HOST=127.0.0.1 PORT=7878
CMD ["bun", "src/serve.ts"]
