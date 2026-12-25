package com.cherryoj.server;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;

class ProblemHttpTests extends BrowserHttpTest {
    private static final String ROOT = "/api/admin/problems";
    private static final String TOKEN = UUID.randomUUID().toString();

    @DynamicPropertySource
    static void nodes(DynamicPropertyRegistry properties) {
        properties.add("cherry.judging.node.enabled", () -> true);
        properties.add("cherry.judging.node.control-token", () -> TOKEN);
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void completionLogCorrelatesTheServerRequestIdWithoutLoggingTheRawUrl(CapturedOutput output) throws Exception {
        var response = new Browser()
                .request(
                        "GET",
                        "/api/problems/private-slug?ignored=private-query",
                        null,
                        404,
                        "X-Request-Id",
                        "client-supplied");
        var id = response.at("/meta/requestId").asString();
        // 客户端可能先收到响应，Servlet 过滤器随后才写完成事件。
        await().atMost(Duration.ofSeconds(5)).untilAsserted(() -> {
            var events = output.getOut()
                    .lines()
                    .filter(line -> line.contains("http.server.completed") && line.contains(id))
                    .toList();
            assertThat(events).hasSize(1);
            var line = events.getFirst();
            assertThat(line).doesNotContain("private-slug", "private-query", "client-supplied");
            var event = JSON.readTree(line);
            assertThat(event.required("request_id").asString()).isEqualTo(id);
            assertThat(event.required("http_method").asString()).isEqualTo("GET");
            assertThat(event.required("http_route").asString()).isEqualTo("/api/problems/{slug}");
            assertThat(event.required("http_status").asInt()).isEqualTo(404);
            assertThat(event.required("duration_ms").longValue()).isNotNegative();
            assertThat(event.required("trace_id").asString()).matches("[a-f0-9]{32}");
            assertThat(event.required("span_id").asString()).matches("[a-f0-9]{16}");
        });
    }

    private Browser editor() throws Exception {
        var admin = administrator();
        admin.expected = admin.id;
        return admin;
    }

    private String create(Browser admin, String slug) throws Exception {
        var question =
                Map.of("slug", slug, "title", "A + B", "languageId", "cpp", "codeMode", "ACM", "difficulty", "EASY");
        var draft = admin.post(ROOT, question, 201).get("data");
        assertThat(draft.get("visibility").asString()).isEqualTo("PRIVATE");
        assertThat(draft.get("rowVersion").longValue()).isZero();
        return ROOT + "/" + draft.get("id").asString();
    }

    static JsonNode content(String slug) {
        return JSON.readTree("""
            {"slug":"%s","title":"A + B","difficulty":"EASY","rowVersion":0,
             "statementMarkdown":"求两个整数之和。","inputDescriptionMarkdown":"两个整数 A 和 B。",
             "outputDescriptionMarkdown":"输出 A + B。","constraintsMarkdown":"0 ≤ A, B ≤ 100","hintMarkdown":null,
             "tags":["加法","计算,基础"],"starterCode":"// C++",
             "samples":[{"ordinal":1,"input":"1 2\\n","output":"3\\n","explanationMarkdown":null}]}
            """.formatted(slug));
    }

    @Test
    void languageSettingsAreVersionedAndPrivateCoreCodeStaysOutOfPreview() throws Exception {
        var admin = editor();
        var languages = admin.get("/api/admin/languages", 200).at("/data/items");
        var current = languages
                .valueStream()
                .filter(l -> l.get("id").asString().equals("cpp"))
                .findFirst()
                .orElseThrow();
        var version = current.get("updatedAt").asString();
        var url = "/api/admin/languages/cpp";
        String prefix = "// only for the driver\n";
        admin.request("PUT", url, Map.of("solutionPrefix", prefix, "expectedUpdatedAt", version), 200);
        admin.request("PUT", url, Map.of("solutionPrefix", "// stale\n", "expectedUpdatedAt", version), 409);
        var draft = admin.post(
                        ROOT,
                        Map.of(
                                "slug",
                                "core-sum",
                                "title",
                                "求和",
                                "languageId",
                                "cpp",
                                "codeMode",
                                "CORE",
                                "difficulty",
                                "EASY"),
                        201)
                .get("data");
        var path = ROOT + "/" + draft.get("id").asString();
        var body = content("core-sum").deepCopy();
        ((tools.jackson.databind.node.ObjectNode) body).put("judgeTemplate", "// private driver\n");
        var updated = admin.patch(path, body, 200).get("data");
        assertThat(updated.at("/allowedLanguages/0/solutionPrefix").asString()).isEqualTo(prefix);
        assertThat(updated.at("/allowedLanguages/0/judgeTemplate").asString()).contains("private driver");
        assertThat(admin.get(path + "/preview", 200).toString())
                .doesNotContain("private driver", "only for the driver", "solutionPrefix", "judgeTemplate");
        admin.get("/api/problems/core-sum", 404);
        admin.get("/internal/admin/problems", 403);
    }

    @Test
    void draftThroughPublicationWithManualLimitsAndOneReadyLanguage() throws Exception {
        var admin = editor();
        var publicBrowser = new Browser();
        var path = create(admin, "a-plus-b");
        var id = path.substring(ROOT.length() + 1);
        publicBrowser.get("/api/problems/a-plus-b", 404);
        publicBrowser.get(path, 401);
        assertThat(publicBrowser.get("/api/languages", 200).at("/data/items").size())
                .isGreaterThan(1);
        assertThat(publicBrowser
                        .get("/api/problems?problemId=" + id, 200)
                        .at("/data/items")
                        .size())
                .isZero();
        assertThat(publicBrowser.cookie).isNull();
        assertThat(admin.get(ROOT + "?visibility=PRIVATE&q=A", 200)
                        .at("/meta/pagination/kind")
                        .asString())
                .isEqualTo("page");
        var body = content("a-plus-b");
        admin.expected = UUID.randomUUID().toString();
        admin.patch(path, body, 409);
        admin.expected = admin.id;
        admin.patch(path, body, 200);
        assertThat(admin.patch(path, body, 409).get("code").asString()).isEqualTo("ROW_VERSION_CONFLICT");
        assertThat(admin.get(path + "/preview", 200)
                        .at("/data/samples/0/output")
                        .asString())
                .isEqualTo("3\n");
        var languages = JSON.readTree("""
            {"rowVersion":1,"allowedLanguages":[{"id":"cpp","starterCode":"// cpp","judgeTemplate":null},
              {"id":"c","starterCode":"// c","judgeTemplate":null}]}
            """);
        admin.request("PUT", path + "/languages", languages, 200);
        assertThat(admin.patch(path + "/test-data", List.of(), 400).path("code").asString())
                .isEqualTo("VALIDATION_FAILED");
        var tests = JSON.readTree("""
            {"baseDigest":null,"testcases":[{"name":"01","input":"2 3\\n","output":"5\\n"}]}
            """);
        var digest =
                admin.patch(path + "/test-data", tests, 200).at("/data/digest").asString();
        admin.patch(path + "/test-data", tests, 409);
        var calibration = JSON.readTree("""
            {"languageId":"cpp","cpuNs":1000000000,"memoryBytes":268435456,"clockNs":null,
             "referenceSource":"int main() {}"}
            """);
        assertThat(admin.post(path + "/calibration", calibration, 503)
                        .get("code")
                        .asString())
                .isEqualTo("NO_ONLINE_JUDGE_NODE");
        var limits = JSON.readTree("""
            {"languageId":"cpp","kind":"BASE","cpuNs":1000000000,"memoryBytes":268435456,"clockNs":null,
            "testDataDigest":"%s","expectedCalibrationId":null}
            """.formatted(digest));
        admin.request("PUT", path + "/limits", limits, 204);
        assertThat(admin.request("PUT", path + "/limits", limits, 409)
                        .get("code")
                        .asString())
                .isEqualTo("JUDGING_STATE_CONFLICT");
        var applied = admin.get(path + "/limits", 200).at("/data/languages");
        assertThat(applied.size()).isEqualTo(2);
        assertThat(applied.get(0).get("method").asString()).isEqualTo("MANUAL");
        assertThat(applied.get(1).get("cpuNs").longValue()).isPositive();
        overrideAndRestore(admin, path, digest, applied.get(1));
        var version = admin.get(path, 200).at("/data/rowVersion").longValue();
        var publish = Map.of("rowVersion", version);
        assertThat(admin.get(path + "/publish-check", 200).at("/data/ready").asBoolean())
                .isFalse();
        admin.post(path + "/publish", publish, 409);
        registerNode();
        var check = admin.get(path + "/publish-check", 200).get("data");
        assertThat(check.get("ready").asBoolean()).as("%s", check).isTrue();
        assertThat(check.at("/languages/1/ready").asBoolean()).isFalse();
        admin.post(path + "/publish", publish, 200);
        var page = publicBrowser.get("/api/problems?tag=计算%2C基础&problemId=" + id, 200);
        assertThat(page.at("/meta/pagination/kind").asString()).isEqualTo("cursor");
        assertThat(page.at("/data/items/0/slug").asString()).isEqualTo("a-plus-b");
        var detail = publicBrowser.get("/api/problems/a-plus-b", 200);
        assertThat(detail.toString()).doesNotContain("judgeTemplate", "solutionPrefix", "testData", "digest", "2 3");
        var available =
                publicBrowser.get("/api/problems/a-plus-b/languages", 200).at("/data/items");
        assertThat(available.size()).isOne();
        assertThat(available.at("/0/id").asString()).isEqualTo("cpp");
        assertThat(publicBrowser.cookie).isNull();
        var changed = JSON.readTree("""
            {"baseDigest":"%s","testcases":[{"name":"02","input":"3 4","output":"7"}]}
            """.formatted(digest));
        admin.patch(path + "/test-data", changed, 409);
        var updated = admin.request(
                "PATCH",
                path + "/test-data",
                changed,
                200,
                "X-Test-Data-Base",
                digest,
                "X-Reuse-Limits",
                applied.get(0).get("calibrationId").asString());
        assertThat(updated.at("/data/digest").asString()).isNotEqualTo(digest);
        assertThat(admin.get(path + "/publish-check", 200).at("/data/ready").asBoolean())
                .isTrue();
        var latest = admin.get(path, 200).at("/data/rowVersion").longValue();
        var privateAgain = admin.post(path + "/unpublish", Map.of("rowVersion", latest), 200)
                .get("data");
        publicBrowser.get("/api/problems/a-plus-b", 404);
        admin.post(
                path + "/archive",
                Map.of("rowVersion", privateAgain.get("rowVersion").longValue()),
                200);
    }

    private void overrideAndRestore(Browser admin, String path, String digest, JsonNode derived) throws Exception {
        assertThat(derived.get("limitSource").asString()).isEqualTo("DERIVED");
        var original = derived.get("calibrationId").asString();
        var override = JSON.readTree("""
            {"languageId":"c","kind":"OVERRIDE","cpuNs":500000000,"memoryBytes":134217728,"clockNs":null,
             "testDataDigest":"%s","expectedCalibrationId":"%s"}
            """.formatted(digest, original));
        admin.request("PUT", path + "/limits", override, 204);
        var changed = admin.get(path + "/limits", 200).at("/data/languages/1");
        assertThat(changed.get("limitSource").asString()).isEqualTo("OVERRIDE");
        assertThat(changed.get("cpuNs").longValue()).isEqualTo(500_000_000L);
        var revoke = path + "/calibration/overrides/c?testDataDigest=" + digest + "&calibrationId=";
        admin.request("DELETE", revoke + original, null, 409);
        admin.request("DELETE", revoke + changed.get("calibrationId").asString(), null, 204);
        assertThat(admin.get(path + "/limits", 200).at("/data/languages/1")).isEqualTo(derived);
    }

    @Test
    void nodeErrorsStayIndependentOfBrowserSessionsAndProblemDetails() throws Exception {
        var admin = editor();
        var heartbeat = request("/internal/judge-nodes/v1/heartbeat")
                .header("Cookie", admin.cookie)
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString("{}"));
        assertNodeError(heartbeat.build(), 401, "NODE_UNAUTHORIZED");
        heartbeat.header("Authorization", "Bearer " + TOKEN);
        assertNodeError(heartbeat.build(), 400, "NODE_INVALID_REQUEST");
        heartbeat.POST(HttpRequest.BodyPublishers.ofByteArray(JSON.writeValueAsBytes(Map.of(
                "nodeId", "unregistered-node", "sessionId", UUID.randomUUID().toString()))));
        assertNodeError(heartbeat.build(), 404, "NODE_NOT_REGISTERED");
    }

    private void assertNodeError(HttpRequest request, int status, String code) throws Exception {
        var response = CLIENT.send(request, HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).isEqualTo(status);
        var error = JSON.readTree(response.body());
        assertThat(error.propertyNames()).containsExactlyInAnyOrder("code", "detail");
        assertThat(error.required("code").asString()).isEqualTo(code);
        assertThat(error.required("detail").asString()).isNotBlank().doesNotContain(TOKEN);
    }

    private void registerNode() throws Exception {
        var session = UUID.randomUUID().toString();
        var body = Map.of(
                "nodeId",
                "test-node",
                "sessionId",
                session,
                "endpoint",
                "http://127.0.0.1:1",
                "languages",
                List.of("cpp"),
                "clockRatio",
                10,
                "parallelism",
                1,
                "queueSize",
                1);
        var register = request("/internal/judge-nodes/v1/register")
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(JSON.writeValueAsBytes(body)));
        assertThat(CLIENT.send(register.build(), HttpResponse.BodyHandlers.discarding())
                        .statusCode())
                .isEqualTo(401);
        var allowed = register.header("Authorization", "Bearer " + TOKEN).build();
        assertThat(CLIENT.send(allowed, HttpResponse.BodyHandlers.discarding()).statusCode())
                .isEqualTo(200);
        var heartbeat = request("/internal/judge-nodes/v1/heartbeat")
                .header("Content-Type", "application/json")
                .header("Authorization", "Bearer " + TOKEN)
                .POST(HttpRequest.BodyPublishers.ofByteArray(
                        JSON.writeValueAsBytes(Map.of("nodeId", "test-node", "sessionId", session))));
        assertThat(CLIENT.send(heartbeat.build(), HttpResponse.BodyHandlers.discarding())
                        .statusCode())
                .isEqualTo(200);
    }

    @Test
    void zipConflictsPackageRoundTripAndDisabledJobAdmission() throws Exception {
        var admin = editor();
        var path = create(admin, "sum-package");
        admin.patch(path, content("sum-package"), 200);
        upload(admin, path, null, 400);
        String digest = upload(admin, path, "NONE", 200).at("/data/digest").asString();
        upload(admin, path, "NONE", 409);
        var file = download(admin, path + "/test-data/files/01.in?digest=" + digest);
        assertThat(file).isEqualTo("2 3\n");
        var material = admin.get(path + "/package/materials", 200).get("data");
        admin.request("PUT", path + "/package/materials", material, 200);
        var tasks = path + "/authoring/jobs";
        assertThat(admin.post(tasks, List.of(), 400).path("code").asString()).isEqualTo("VALIDATION_FAILED");
        var capabilities = admin.get(tasks, 200).at("/data/capabilities");
        assertThat(capabilities.get("build").asBoolean()).isFalse();
        assertThat(capabilities.get("ai").asBoolean()).isFalse();
        var version = admin.get(path, 200).at("/data/rowVersion").longValue();
        var proposal = Map.of(
                "kind",
                "PROPOSAL",
                "rowVersion",
                version,
                "knowledgePoint",
                "整数",
                "difficulty",
                "EASY",
                "goal",
                "写一道求和题");
        assertThat(admin.post(tasks, proposal, 503).get("code").asString()).isEqualTo("AUTHORING_UNAVAILABLE");
        assertThat(admin.get(tasks, 200).at("/data/items").size()).isZero();
        var pkg = JSON.readTree(download(admin, path + "/package"));
        admin.post(ROOT + "/import/preview", pkg, 200);
        var key = UUID.randomUUID().toString();
        var target = ROOT + "/import?slug=imported-sum";
        var imported =
                admin.request("POST", target, pkg, 201, "Idempotency-Key", key).get("data");
        assertThat(admin.request("POST", target, pkg, 201, "Idempotency-Key", key)
                        .get("data"))
                .isEqualTo(imported);
        var copy = ROOT + "/" + imported.get("id").asString();
        assertThat(admin.get(copy, 200).at("/data/visibility").asString()).isEqualTo("PRIVATE");
        assertThat(admin.get(copy + "/test-data", 200).at("/data/digest").asString())
                .isEqualTo(digest);
        admin.request(
                "DELETE",
                copy + "?rowVersion="
                        + admin.get(copy, 200).at("/data/rowVersion").longValue(),
                null,
                204);
        admin.get(copy, 404);
    }

    private HttpRequest.Builder request(String path) {
        return HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .timeout(Duration.ofSeconds(12));
    }

    private String download(Browser admin, String path) throws Exception {
        var result = CLIENT.send(
                request(path).header("Cookie", admin.cookie).GET().build(), HttpResponse.BodyHandlers.ofString());
        assertThat(result.statusCode()).isEqualTo(200);
        assertThat(result.headers().firstValue("Content-Disposition").orElseThrow())
                .startsWith("attachment");
        assertThat(result.headers().firstValue("Cache-Control")).hasValue("no-store");
        return result.body();
    }

    private JsonNode upload(Browser admin, String path, String base, int expected) throws Exception {
        var bytes = new ByteArrayOutputStream();
        String boundary = "----cherry-" + UUID.randomUUID();
        bytes.write(("--" + boundary
                        + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"sum.zip\"\r\nContent-Type: application/zip\r\n\r\n")
                .getBytes(StandardCharsets.UTF_8));
        try (var zip = new ZipOutputStream(bytes)) {
            for (var name : List.of("01.in", "01.out")) {
                zip.putNextEntry(new ZipEntry(name));
                zip.write((name.endsWith(".in") ? "2 3\n" : "5\n").getBytes(StandardCharsets.UTF_8));
                zip.closeEntry();
            }
        }
        bytes.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
        var upload = request(path + "/test-data")
                .header("Cookie", admin.cookie)
                .header("X-CSRF-Token", admin.token)
                .header("X-Expected-User-Id", admin.id)
                .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                .PUT(HttpRequest.BodyPublishers.ofByteArray(bytes.toByteArray()));
        if (base != null) upload.header("X-Test-Data-Base", base);
        var response = CLIENT.send(upload.build(), HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).as("ZIP baseline %s", base).isEqualTo(expected);
        return JSON.readTree(response.body());
    }
}
