package com.cherryoj.server;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestPropertySource;

@TestPropertySource(
        properties = {
            "CHERRY_CUSTOM_RUN_ENABLED=false",
            "CHERRY_SUBMISSION_ACCEPTING=true",
            "CHERRY_WEB_ORIGIN=http://test.localhost:8517"
        })
class AccountHttpTests extends BrowserHttpTest {
    @Test
    void disabledExecutionPreservesHistoryAndRejectsNewWork() throws Exception {
        var admin = administrator();
        admin.expected = admin.id;
        var problem = UUID.randomUUID().toString();
        var trial = Map.of("problemId", problem, "languageId", "cpp", "source", "fixture", "inputText", "1 2");
        assertThat(admin.post("/api/custom-runs", trial, 503).get("code").asString())
                .isEqualTo("CUSTOM_RUN_DISABLED");
        var submit = Map.of("problemId", problem, "languageId", "cpp", "source", "fixture");
        assertThat(admin.request(
                                "POST",
                                "/api/submissions",
                                submit,
                                503,
                                "Idempotency-Key",
                                UUID.randomUUID().toString())
                        .get("code")
                        .asString())
                .isEqualTo("SUBMISSIONS_PAUSED");
        assertThat(admin.get("/api/submissions?scope=ALL", 200).at("/data").size())
                .isZero();
    }

    @Test
    void csrfRequiresOneHeaderEvenWithValidQueryParameter() throws Exception {
        var browser = new Browser();
        browser.csrf();
        String valid = browser.token;
        browser.token = null;
        browser.post("/api/auth/logout?_csrf=" + valid, null, 403);
        browser.token = valid;
        browser.repeatToken = true;
        browser.post("/api/auth/logout", null, 403);
        browser.repeatToken = false;
        browser.post("/api/auth/logout", null, 204);
    }

    @Test
    void onlyConfiguredOriginCanPreflightAnAdminWrite() throws Exception {
        String origin = "http://test.localhost:8517";
        var allowed = preflight(origin);
        assertThat(allowed.statusCode()).isEqualTo(200);
        assertThat(allowed.headers().firstValue("Access-Control-Allow-Origin")).hasValue(origin);
        assertThat(allowed.headers().firstValue("Access-Control-Allow-Credentials"))
                .hasValue("true");
        var denied = preflight(origin + "0");
        assertThat(denied.statusCode()).isEqualTo(403);
        assertThat(denied.headers().firstValue("Access-Control-Allow-Origin")).isEmpty();
    }

    private HttpResponse<Void> preflight(String origin) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/admin/users"))
                .timeout(Duration.ofSeconds(10))
                .method("OPTIONS", HttpRequest.BodyPublishers.noBody())
                .header("Origin", origin)
                .header("Access-Control-Request-Method", "POST")
                .header("Access-Control-Request-Headers", "Content-Type,X-CSRF-Token,X-Expected-User-Id")
                .build();
        return CLIENT.send(request, HttpResponse.BodyHandlers.discarding());
    }

    @Test
    void readyWithoutTaskDelivery() throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/actuator/health/readiness"))
                .timeout(Duration.ofSeconds(10))
                .GET()
                .build();
        var result = CLIENT.send(request, HttpResponse.BodyHandlers.ofString());
        assertThat(result.statusCode()).isEqualTo(200);
        assertThat(JSON.readTree(result.body()).get("status").asString()).isEqualTo("UP");
    }

    @Test
    void cookiesCsrfRequestIdsAndLogout() throws Exception {
        var browser = new Browser();
        assertThat(browser.get("/api/auth/session", 200)
                        .at("/data/authenticated")
                        .asBoolean())
                .isFalse();
        assertThat(browser.post("/api/auth/login", Map.of(), 403).get("code").asString())
                .isEqualTo("CSRF_REJECTED");
        browser.csrf();
        String before = browser.cookie;
        var authenticated = browser.login(ADMIN, PASSWORD);
        assertThat(authenticated.get("role").asString()).isEqualTo("ADMIN");
        assertThat(browser.cookie).isNotEqualTo(before);
        var anonymous = new Browser();
        anonymous.cookie = before;
        assertThat(anonymous
                        .get("/api/auth/session", 200)
                        .at("/data/authenticated")
                        .asBoolean())
                .isFalse();
        var sessionUser = browser.get("/api/auth/session", 200).at("/data/user");
        assertThat(sessionUser.get("username").asString()).isEqualTo(ADMIN);
        assertThat(sessionUser).isEqualTo(authenticated);
        String saved = browser.cookie;
        browser.post("/api/auth/logout", null, 204);
        browser.cookie = saved;
        browser.get("/api/admin/users", 401);
        assertThat(browser.get("/api/auth/session", 200)
                        .at("/data/authenticated")
                        .asBoolean())
                .isFalse();
    }

    @Test
    void adminRequiresCurrentIdentityAndRejectsStaleVersions() throws Exception {
        var admin = administrator();
        var body = Map.of("username", "learner");
        admin.post("/api/admin/users", body, 400);
        admin.expected = UUID.randomUUID().toString();
        assertThat(admin.post("/api/admin/users", body, 409).get("code").asString())
                .isEqualTo("SESSION_CHANGED");
        admin.expected = admin.id;
        var created = admin.post("/api/admin/users", body, 201).get("data");
        String path = "/api/admin/users/" + created.at("/user/id").asString();
        assertThat(created.at("/user/passwordChangeRequired").asBoolean()).isTrue();
        assertThat(admin.post("/api/admin/users", body, 409).get("code").asString())
                .isEqualTo("USERNAME_ALREADY_EXISTS");
        var page = admin.get("/api/admin/users?size=1", 200);
        assertThat(page.at("/meta/pagination/kind").asString()).isEqualTo("page");
        assertThat(page.at("/data/items").size()).isEqualTo(1);
        var invalidPage = admin.get("/api/admin/users?page=0", 422);
        assertThat(invalidPage.at("/violations/0/path").asString()).isEqualTo("page");
        assertThat(invalidPage.at("/violations/0/code").asString()).isEqualTo("MIN");
        admin.post(path + "/password-reset", Map.of(), 422);
        assertThat(admin.post(path + "/password-reset", Map.of("rowVersion", "0"), 400)
                        .get("code")
                        .asString())
                .isEqualTo("MALFORMED_REQUEST");
        String first = created.at("/temporaryPassword").asString();
        String changed = "Aa2!" + UUID.randomUUID();
        var user = new Browser();
        user.csrf();
        user.login("learner", first);
        assertThat(user.get("/api/admin/users", 403).get("code").asString()).isEqualTo("PASSWORD_CHANGE_REQUIRED");
        user.post("/api/auth/password/change", Map.of("currentPassword", first, "newPassword", changed), 204);
        assertThat(user.get("/api/auth/session", 200).at("/data/authenticated").asBoolean())
                .isFalse();
        user.csrf();
        user.login("learner", changed);
        assertThat(user.get("/api/admin/users", 403).get("code").asString()).isEqualTo("FORBIDDEN");
        var version =
                user.get("/api/auth/session", 200).at("/data/user/rowVersion").longValue();
        var stale = admin.patch(path + "/status", Map.of("status", "DISABLED", "rowVersion", 0), 409);
        assertThat(stale.get("code").asString()).isEqualTo("USER_VERSION_CONFLICT");
        var disabled = admin.patch(path + "/status", Map.of("status", "DISABLED", "rowVersion", version), 200);
        user.get("/api/auth/session", 401);
        var enabled = admin.patch(
                path + "/status",
                Map.of(
                        "status",
                        "ACTIVE",
                        "rowVersion",
                        disabled.at("/data/rowVersion").longValue()),
                200);
        var reset = admin.post(
                path + "/password-reset",
                Map.of("rowVersion", enabled.at("/data/rowVersion").longValue()),
                200);
        user.csrf();
        user.post("/api/auth/login", Map.of("username", "learner", "password", changed), 401);
        assertThat(user.login("learner", reset.at("/data/temporaryPassword").asString())
                        .get("passwordChangeRequired")
                        .asBoolean())
                .isTrue();
    }

    @Test
    void malformedInputsAndPrivatePathsStayClosed() throws Exception {
        var browser = new Browser();
        browser.csrf();
        browser.post("/api/auth/login", Map.of("username", ADMIN, "password", PASSWORD, "role", "ADMIN"), 400);
        var invalid = browser.post("/api/auth/login", Map.of("username", "!", "password", "x"), 422);
        assertThat(invalid.at("/violations/0/path").asString()).isEqualTo("username");
        assertThat(invalid.at("/violations/0/code").asString()).isEqualTo("PATTERN");
        browser.get("/api/admin/users", 401);
        browser.post("/internal/auth/authenticate", Map.of("username", ADMIN, "password", PASSWORD), 403);
        browser.get("/actuator/env", 403);
        browser.post("/internal/judge-nodes/v1/register", Map.of(), 403);
        browser.post("/internal/judge-nodes/v1/heartbeat", Map.of(), 403);
        browser.get("/internal/public/problems", 403);
        var admin = administrator();
        admin.expected = admin.id;
        admin.repeatIdentity = true;
        admin.post("/api/admin/users", Map.of("username", "duplicate"), 400);
    }

    @Test
    void rejectedCredentialsAreRateLimitedIndependentlyOfCase() throws Exception {
        var browser = new Browser();
        browser.csrf();
        for (int i = 0; i < 5; i++)
            browser.post("/api/auth/login", Map.of("username", "unknown", "password", "wrong"), 401);
        var error = browser.post("/api/auth/login", Map.of("username", "UNKNOWN", "password", "wrong"), 429);
        assertThat(error.get("code").asString()).isEqualTo("RATE_LIMITED");
    }
}
