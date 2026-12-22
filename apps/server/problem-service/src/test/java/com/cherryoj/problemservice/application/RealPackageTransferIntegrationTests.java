package com.cherryoj.problemservice.application;

import static com.cherryoj.identity.token.ServiceNames.GATEWAY;
import static com.cherryoj.identity.token.ServiceNames.PROBLEM;
import static com.cherryoj.identity.token.testing.TestCallTokens.ADMIN;
import static com.cherryoj.identity.token.testing.TestCallTokens.authorization;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.contract.States.ComparisonStatus;
import com.cherryoj.contract.States.Difficulty;
import com.cherryoj.contract.States.JobStatus;
import com.cherryoj.contract.States.Visibility;
import com.cherryoj.http.TestDataHeaders;
import com.cherryoj.problemservice.ProblemServiceApplication;
import com.cherryoj.problemservice.api.ProblemRequests.CreateProblemRequest;
import com.cherryoj.problemservice.api.ProblemRequests.SampleInput;
import com.cherryoj.problemservice.api.ProblemRequests.UpdateProblemRequest;
import com.cherryoj.problemservice.application.AuthoringService.Candidate;
import com.cherryoj.problemservice.application.AuthoringService.JobDetail;
import com.cherryoj.problemservice.application.PackageComparison.Change;
import java.io.IOException;
import java.net.http.HttpClient;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.SpringApplication;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.io.FileSystemResource;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestClient;
import org.testcontainers.mysql.MySQLContainer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** Benchmark 先由命令行构建原始 ZIP，目标实例只接收源实例导出的题包。 */
@EnabledIfEnvironmentVariable(named = "CHERRY_REAL_PACKAGE_OUTPUT", matches = ".+")
class RealPackageTransferIntegrationTests {
    private static final Path FIXTURE = Path.of("../../judge-engine/cmd/problem-build/testdata/range-sum");
    private static final List<String> NAMES =
            List.of("endpoints", "maximum", "overflow", "random-small", "sample", "single-negative");

    @Test
    void importsIntoAnEmptyInstanceAndIndependentlyRebuildsAllFiles(@TempDir Path root) throws Exception {
        Path original = Path.of(System.getenv("CHERRY_REAL_PACKAGE_OUTPUT"));
        String digest = Files.readAllLines(original.resolve("report.txt")).stream()
                .filter(line -> line.startsWith("数据指纹="))
                .map(line -> line.substring("数据指纹=".length()))
                .findFirst()
                .orElseThrow();

        String sourceId;
        byte[] download;
        Path source = root.resolve("source");
        try (var database = new MySQLContainer("mysql:8.4");
                var app = start(database, source);
                var http = client()) {
            var api = adminApi(app, http);
            sourceId = prepare(api, app, original, digest);
            download = api.get().uri("/{id}/package", sourceId).retrieve().body(byte[].class);
        }

        // 关闭源库，并让旧地址失效。目标端必须在空库中重新生成 ID 和自己的文件路径。
        Files.move(source, root.resolve("offline"));
        try (var database = new MySQLContainer("mysql:8.4");
                var app = start(database, root.resolve("target"));
                var http = client()) {
            var api = adminApi(app, http);
            var preview = api.post()
                    .uri("/import/preview")
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(download)
                    .retrieve()
                    .body(JsonNode.class);
            assertThat(preview.required("testcaseCount").intValue()).isEqualTo(NAMES.size());
            assertThat(preview.required("warnings").isEmpty()).isTrue();
            var imported = api.post()
                    .uri("/import?slug=range-sum")
                    .header("Idempotency-Key", UUID.randomUUID().toString())
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(download)
                    .retrieve()
                    .toEntity(ProblemPackageService.Imported.class);
            assertThat(imported.getStatusCode().value()).isEqualTo(201);
            String id = imported.getBody().id();
            assertThat(id).isNotEqualTo(sourceId);
            var problem = app.getBean(AdminProblemService.class).getProblem(id);
            assertThat(problem.visibility()).isEqualTo(Visibility.PRIVATE);
            assertThat(problem.testData().digest()).isEqualTo(digest);
            assertThat(app.getBean(AuthoringService.class).list(id).items()).isEmpty();

            var envelope = app.getBean(ObjectMapper.class).readTree(download);
            var roundTrip = api.get().uri("/{id}/package", id).retrieve().body(JsonNode.class);
            assertThat(envelope.equals(roundTrip)).as("题面、私有材料、测试数据完整往返").isTrue();
            var job = rebuild(api, id, problem.rowVersion(), digest);
            assertThat(api.get().uri(job + "/comparison").retrieve().body(PackageComparison.class))
                    .isEqualTo(new PackageComparison(ComparisonStatus.MATCH, digest, digest, List.of()));
            verifyCandidates(api, job, envelope.required("testData"), digest);
            verifyIndependentRebuild(api, id, problem.rowVersion(), digest, job);
        }
    }

    private static ConfigurableApplicationContext start(MySQLContainer db, Path root) {
        db.start();
        return SpringApplication.run(
                ProblemServiceApplication.class,
                "--spring.profiles.active=test",
                "--server.port=0",
                "--server.address=127.0.0.1",
                "--spring.datasource.url=" + db.getJdbcUrl(),
                "--spring.datasource.username=" + db.getUsername(),
                "--spring.datasource.password=" + db.getPassword(),
                "--cherry.problem.test-data.root=" + root.resolve("data"),
                "--cherry.problem.authoring.work-root=" + root.resolve("work"),
                "--cherry.problem.authoring.openai-api-key=",
                "--cherry.problem.test-data.recovery-enabled=false");
    }

    private static HttpClient client() {
        return HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    }

    private static RestClient adminApi(ConfigurableApplicationContext app, HttpClient client) {
        String port = app.getEnvironment().getRequiredProperty("local.server.port");
        var factory = new JdkClientHttpRequestFactory(client);
        factory.setReadTimeout(Duration.ofSeconds(30));
        return RestClient.builder()
                .baseUrl("http://127.0.0.1:" + port + "/internal/admin/problems")
                .requestFactory(factory)
                .defaultRequest(req -> req.header("Authorization", authorization(GATEWAY, PROBLEM, ADMIN)))
                .build();
    }

    private static String prepare(RestClient api, ConfigurableApplicationContext app, Path original, String digest)
            throws IOException {
        var problems = app.getBean(AdminProblemService.class);
        var draft = problems.create(
                new CreateProblemRequest("range-sum", "区间求和", Difficulty.EASY, CodeMode.ACM, "cpp"), ADMIN.id());
        var sample = new SampleInput(1, read("sample.in"), read("sample.out"), null);
        var updated = problems.update(
                draft.id(),
                new UpdateProblemRequest(
                        draft.slug(),
                        draft.title(),
                        read("statement.md"),
                        "整数数组和查询区间。",
                        "每行一个区间和。",
                        null,
                        null,
                        draft.difficulty(),
                        List.of("前缀和"),
                        List.of(sample),
                        "",
                        null,
                        draft.rowVersion()),
                ADMIN.id());
        var materials = app.getBean(ProblemPackageService.class).materials(draft.id(), ADMIN, null);
        ((ObjectNode) materials.at("/references/0")).put("referenceSource", read("reference.cpp"));
        plan(materials.putObject("authoring"));
        api.put()
                .uri("/{id}/package/materials", updated.id())
                .body(materials)
                .retrieve()
                .toBodilessEntity();

        var form = new LinkedMultiValueMap<String, Object>();
        form.add("file", new FileSystemResource(original.resolve("testdata.zip")));
        var uploaded = api.put()
                .uri("/{id}/test-data", updated.id())
                .header(TestDataHeaders.BASE, "NONE")
                .contentType(MediaType.MULTIPART_FORM_DATA)
                .body(form)
                .retrieve()
                .body(JsonNode.class);
        assertThat(uploaded.required("digest").stringValue()).isEqualTo(digest);
        return updated.id();
    }

    private static void plan(ObjectNode plan) throws IOException {
        plan.put("generatorSource", read("generator.cpp"))
                .put("validatorSource", read("validator.cpp"))
                .put("oracleSource", read("oracle.cpp"))
                .put("answerLanguageId", "cpp");
        var cases = plan.putArray("cases");
        for (String name : NAMES) {
            var item = cases.addObject()
                    .put("name", name)
                    .put("generatorInput", read(name + ".recipe"))
                    .put("oracle", !name.equals("maximum"));
            if (name.equals("sample")) item.put("sampleOrdinal", 1);
            if (name.equals("maximum")) item.put("expectedOutput", read("maximum.out"));
        }
        var cpp =
                plan.putArray("languages").addObject().put("languageId", "cpp").putNull("solutionPrefix");
        cpp.putObject("limits")
                .put("cpuNs", 1_000_000_000L)
                .put("clockNs", 3_000_000_000L)
                .put("memoryBytes", 256 << 20);
        var wrong = cpp.putArray("wrongSolutions");
        wrong.addObject().put("source", read("wrong-endpoint.cpp")).put("witnessCaseName", "endpoints");
        wrong.addObject().put("source", read("wrong-overflow.cpp")).put("witnessCaseName", "overflow");
    }

    private static String read(String file) throws IOException {
        return Files.readString(FIXTURE.resolve(file));
    }

    private static String rebuild(RestClient api, String id, long version, String digest) {
        var accepted = api.post()
                .uri("/{id}/package/rebuild", id)
                .header("Idempotency-Key", UUID.randomUUID().toString())
                .body(Map.of("rowVersion", version))
                .retrieve()
                .toEntity(JobDetail.class);
        assertThat(accepted.getStatusCode().value()).isEqualTo(202);
        String job = "/" + id + "/authoring/jobs/" + accepted.getBody().job().id();
        var finished = await().atMost(Duration.ofMinutes(11))
                .pollInterval(Duration.ofMillis(500))
                .until(
                        () -> api.get().uri(job).retrieve().body(JobDetail.class),
                        result -> result.job().status() != JobStatus.RUNNING
                                && result.job().status() != JobStatus.QUEUED);
        assertThat(finished.job().status())
                .as("重建阶段 %s，错误 %s", finished.job().stage(), finished.errorCode())
                .isEqualTo(JobStatus.SUCCEEDED);
        assertThat(finished.buildResult().required("testDataDigest").stringValue())
                .isEqualTo(digest);
        assertThat(finished.appliedTestDataDigest()).isNull();
        return job;
    }

    private static void verifyCandidates(RestClient api, String job, JsonNode data, String digest) {
        assertThat(data.required("digest").stringValue()).isEqualTo(digest);
        var cases = data.required("testcases");
        assertThat(cases.size()).isEqualTo(NAMES.size());
        for (int i = 0; i < NAMES.size(); i++) {
            var candidate = api.get()
                    .uri(job + "/candidate?testDataDigest={digest}&ordinal={ordinal}", digest, i + 1)
                    .retrieve()
                    .body(Candidate.class);
            assertThat(candidate.names()).isEqualTo(NAMES);
            assertThat(candidate.ordinal()).isEqualTo(i + 1);
            var expected = cases.get(i);
            assertThat(expected.required("name").stringValue()).isEqualTo(NAMES.get(i));
            assertThat(candidate.input().equals(expected.required("input").stringValue()))
                    .as("%s.in", NAMES.get(i))
                    .isTrue();
            assertThat(candidate.output().equals(expected.required("output").stringValue()))
                    .as("%s.out", NAMES.get(i))
                    .isTrue();
        }
    }

    /** 改动目标站首个答案。如果构建器抄用了包中成品，就不会报告这处差异。 */
    private static void verifyIndependentRebuild(
            RestClient api, String id, long version, String digest, String previous) {
        var cases = NAMES.stream()
                .map(name -> name.equals("endpoints")
                        ? Map.of("name", name, "sourceName", name, "output", "0\n")
                        : Map.of("name", name, "sourceName", name))
                .toList();
        var edited = api.patch()
                .uri("/{id}/test-data", id)
                .body(Map.of("baseDigest", digest, "testcases", cases))
                .retrieve()
                .body(JsonNode.class);
        String changed = edited.required("digest").stringValue();
        assertThat(changed).isNotEqualTo(digest);
        assertThat(api.get()
                        .uri(previous + "/comparison")
                        .retrieve()
                        .body(PackageComparison.class)
                        .status())
                .isEqualTo(ComparisonStatus.STALE);

        String next = rebuild(api, id, version, digest);
        assertThat(next).isNotEqualTo(previous);
        assertThat(api.get().uri(next + "/comparison").retrieve().body(PackageComparison.class))
                .isEqualTo(new PackageComparison(
                        ComparisonStatus.DIFFERENT,
                        changed,
                        digest,
                        List.of(new Change("endpoints", 1, 1, false, true))));
        // 再次导出会逐文件校验原文，不能只看数据库记录或清单里的指纹。
        var current = api.get()
                .uri("/{id}/package", id)
                .retrieve()
                .body(JsonNode.class)
                .required("testData");
        assertThat(current.required("digest").stringValue()).isEqualTo(changed);
        assertThat(current.at("/testcases/0/name").stringValue()).isEqualTo("endpoints");
        assertThat(current.at("/testcases/0/output").stringValue()).isEqualTo("0\n");
    }
}
