# 根 Compose 用 Dockerfile 专属白名单，开发脚本用 dev_build.py 准备同一组源码。
FROM eclipse-temurin:21.0.13_9-jdk-noble AS server
WORKDIR /src/apps/server
COPY contracts /src/contracts
COPY apps/server/ ./
RUN --mount=type=cache,target=/root/.m2,sharing=locked \
    sh ./mvnw -B -ntp package -Dmaven.test.skip=true

FROM node:26-bookworm-slim AS web
WORKDIR /src/apps/web
COPY apps/web/package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY contracts/languages.json contracts/runtime-config.schema.json /src/contracts/
COPY apps/web/ ./
RUN npm run build

FROM golang:1.26.3-bookworm AS engine
WORKDIR /src
COPY apps/judge-engine/ ./
ARG TARGETARCH
ARG JUDGE_ARCH=$TARGETARCH
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOARCH=$JUDGE_ARCH go build -trimpath -o /out/ ./cmd/judge ./cmd/problem-build

FROM nginx:stable-alpine AS local-web
COPY --from=web /src/apps/web/dist/ /usr/share/nginx/html/
COPY scripts/dev-nginx.conf /etc/nginx/conf.d/default.conf

# 以本次判题镜像内的程序与工具链生成指纹，无需向容器暴露宿主机 Docker 套接字。
FROM judge-runtime AS toolchain
ARG TARGETARCH
RUN set -eu; \
    sha256sum /usr/local/bin/judge /var/lib/dpkg/status /usr/bin/g++ > /tmp/parts; \
    fingerprint=$(sha256sum /tmp/parts); \
    printf '{"id":"sha256:%s","arch":"%s","os":"linux"}\n' "${fingerprint%% *}" "$TARGETARCH" > /tmp/manifest.json

FROM eclipse-temurin:21.0.13_9-jdk-noble AS local-server
COPY --from=server /src/apps/server/cherry-server/target/cherry-server-*.jar /app.jar
COPY --from=engine /out/problem-build /opt/problem-build
COPY --from=toolchain /tmp/manifest.json /opt/toolchains/cpp/manifest.json
COPY deploy/docker/prepare.sh deploy/docker/start.sh /
USER 10001:10001
WORKDIR /tmp
ENTRYPOINT ["sh", "/start.sh"]

FROM scratch AS snapshot
COPY --from=server /src/apps/server/cherry-server/target/cherry-server-*.jar /server.jar
COPY --from=web /src/apps/web/dist/ /web/
COPY --from=engine /out/ /
COPY scripts/dev-nginx.conf /nginx.conf
