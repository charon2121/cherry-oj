package com.cherryoj.server;

import static org.assertj.core.api.Assertions.assertThat;

import com.cherryoj.account.application.UserAdministrationService;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Testcontainers
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
            "cherry.browser.login-rate-limit-per-minute=5",
            "cherry.browser.origin=http://cherry.localhost:5173",
            "server.servlet.session.cookie.secure=false"
        })
abstract class BrowserHttpTest {
    @TempDir
    static Path storage;

    @Container
    static final MySQLContainer MYSQL = new MySQLContainer("mysql:8.4").withDatabaseName("cherry_test");

    @Container
    static final GenericContainer<?> REDIS = new GenericContainer<>("redis:7.4-alpine").withExposedPorts(6379);

    static final String ADMIN = "owner";
    static final String PASSWORD = "Aa9!" + UUID.randomUUID();
    static final JsonMapper JSON = JsonMapper.shared();
    static final HttpClient CLIENT =
            HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

    @LocalServerPort
    int port;

    @DynamicPropertySource
    static void isolatedDependencies(DynamicPropertyRegistry registry) {
        registry.add(
                "cherry.problem.test-data.root",
                () -> storage.resolve("testdata").toString());
        registry.add("spring.datasource.url", MYSQL::getJdbcUrl);
        registry.add("spring.datasource.username", MYSQL::getUsername);
        registry.add("spring.datasource.password", MYSQL::getPassword);
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
        registry.add("spring.data.redis.password", () -> "");
        registry.add(
                "cherry.agent.key-file", () -> storage.resolve("keys/agent.key").toString());
        registry.add("cherry.files.root", () -> storage.resolve("files").toString());
    }

    @BeforeAll
    static void administrator(@Autowired UserAdministrationService users) {
        users.bootstrapAdmin(ADMIN, PASSWORD);
    }

    Browser administrator() throws Exception {
        var browser = new Browser();
        browser.csrf();
        browser.login(ADMIN, PASSWORD);
        return browser;
    }

    final class Browser {
        String cookie;
        String token;
        String expected;
        String id;
        boolean repeatIdentity;
        boolean repeatToken;

        void csrf() throws Exception {
            var response = get("/api/auth/csrf", 200);
            assertThat(response.at("/data/headerName").asString()).isEqualTo("X-CSRF-Token");
            token = response.at("/data/token").asString();
            assertThat(cookie).startsWith("CHERRY_SESSION=");
        }

        JsonNode login(String username, String password) throws Exception {
            var user = post("/api/auth/login", Map.of("username", username, "password", password), 200)
                    .at("/data/user");
            id = user.get("id").asString();
            return user;
        }

        JsonNode get(String path, int status) throws Exception {
            return request("GET", path, null, status);
        }

        JsonNode post(String path, Object body, int status) throws Exception {
            return request("POST", path, body, status);
        }

        JsonNode patch(String path, Object body, int status) throws Exception {
            return request("PATCH", path, body, status);
        }

        JsonNode request(String method, String path, Object body, int status, String... headers)
                throws IOException, InterruptedException {
            var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                    .timeout(Duration.ofSeconds(10))
                    .header("Content-Type", "application/json")
                    .method(
                            method,
                            body == null
                                    ? HttpRequest.BodyPublishers.noBody()
                                    : HttpRequest.BodyPublishers.ofByteArray(JSON.writeValueAsBytes(body)));
            if (headers.length > 0) request.headers(headers);
            if (cookie != null) request.header("Cookie", cookie);
            if (!method.equals("GET")) request.header("X-Request-Id", "client-supplied");
            if (token != null) request.header("X-CSRF-Token", token);
            if (repeatToken) request.header("X-CSRF-Token", token);
            if (expected != null) request.header("X-Expected-User-Id", expected);
            if (repeatIdentity) request.header("X-Expected-User-Id", expected);
            var result = CLIENT.send(request.build(), HttpResponse.BodyHandlers.ofString());
            if (result.statusCode() != status) {
                var error = result.statusCode() >= 400
                                && result.headers()
                                        .firstValue("Content-Type")
                                        .orElse("")
                                        .contains("json")
                        ? JSON.readTree(result.body()).path("code").asString("")
                        : "";
                throw new AssertionError(method + " " + path.split("[?]", 2)[0] + " expected " + status + " got "
                        + result.statusCode() + " " + error);
            }
            String requestId = result.headers().firstValue("X-Request-Id").orElseThrow();
            assertThat(requestId).matches("req_[a-f0-9]{32}");
            assertThat(result.headers().firstValue("Cache-Control")).hasValue("no-store");
            result.headers().firstValue("Set-Cookie").ifPresent(header -> {
                assertThat(header).contains("Path=/api", "HttpOnly", "SameSite=Lax");
                cookie = header.split(";", 2)[0];
            });
            if (status == 204) {
                assertThat(result.body()).isEmpty();
                return null;
            }
            if (status == 429)
                assertThat(result.headers().firstValue("Retry-After")).isPresent();
            if (status >= 400) {
                assertThat(result.headers().firstValue("Content-Type").orElseThrow())
                        .startsWith("application/problem+json");
                assertThat(result.body()).doesNotContain(PASSWORD, "private source");
            }
            var value = JSON.readTree(result.body());
            assertThat(value.at("/meta/requestId").asString()).isEqualTo(requestId);
            assertThat(value.findValue("sessionId")).isNull();
            assertThat(value.findValue("passwordHash")).isNull();
            return value;
        }
    }
}
