FROM nginx:stable-alpine AS web
COPY web/ /usr/share/nginx/html/
COPY nginx.conf /etc/nginx/conf.d/default.conf

FROM eclipse-temurin:21.0.13_9-jdk-noble AS server
COPY server.jar /app.jar
COPY --chmod=755 problem-build /opt/problem-build
COPY manifest.json /opt/toolchains/cpp/manifest.json
COPY prepare.sh start.sh /
USER 10001:10001
WORKDIR /tmp
ENTRYPOINT ["sh", "/start.sh"]
