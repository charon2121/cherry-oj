# 构建上下文由 dev_build.py 从源码白名单生成，不挂载宿主机的仓库或凭据。
FROM eclipse-temurin:21.0.13_9-jdk-noble AS server
WORKDIR /src/apps/server
COPY contracts /src/contracts
COPY apps/server/ ./
RUN --mount=type=cache,target=/root/.m2,sharing=locked \
    sh ./mvnw -B -ntp package -Dmaven.test.skip=true

FROM node:24-bookworm-slim AS web
WORKDIR /src/apps/web
COPY apps/web/package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY ports.env /src/
COPY contracts/languages.json /src/contracts/
COPY apps/web/ ./
RUN npm run build

FROM golang:1.26.3-bookworm AS engine
WORKDIR /src
COPY apps/judge-engine/ ./
ARG JUDGE_ARCH
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOARCH=$JUDGE_ARCH go build -trimpath -o /out/ ./cmd/judge ./cmd/problem-build

FROM scratch
COPY --from=server /src/apps/server/cherry-server/target/cherry-server-*.jar /server.jar
COPY --from=web /src/apps/web/dist/ /web/
COPY --from=engine /out/ /
COPY scripts/dev-nginx.conf /nginx.conf
