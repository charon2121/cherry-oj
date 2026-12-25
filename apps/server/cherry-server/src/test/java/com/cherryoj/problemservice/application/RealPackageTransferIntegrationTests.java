package com.cherryoj.problemservice.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.contract.States.ComparisonStatus;
import com.cherryoj.contract.States.Difficulty;
import com.cherryoj.contract.States.JobStatus;
import com.cherryoj.contract.States.Visibility;
import com.cherryoj.messaging.RabbitBroker;
import com.cherryoj.problemservice.api.ProblemRequests.CreateProblemRequest;
import com.cherryoj.problemservice.api.ProblemRequests.SampleInput;
import com.cherryoj.problemservice.api.ProblemRequests.UpdateProblemRequest;
import com.cherryoj.problemservice.api.TestDataDtos.EditTestDataRequest;
import com.cherryoj.problemservice.application.PackageComparison.Change;
import com.cherryoj.problemservice.storage.TestDataStore.EditedCase;
import com.cherryoj.server.CherryServer;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.SpringApplication;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.mock.web.MockMultipartFile;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** Benchmark 先由命令行构建原始 ZIP，目标实例只接收源实例导出的题包。 */
@Testcontainers
@EnabledIfEnvironmentVariable(named = "CHERRY_REAL_PACKAGE_OUTPUT", matches = ".+")
class RealPackageTransferIntegrationTests {
    @Container
    static final RabbitBroker broker = new RabbitBroker();

    private static final String ADMIN = UUID.randomUUID().toString();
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
                var app = start(database, source)) {
            sourceId = prepare(app, original, digest);
            download = export(app.getBean(ProblemPackageService.class), sourceId);
        }

        Files.move(source, root.resolve("offline"));
        try (var database = new MySQLContainer("mysql:8.4");
                var app = start(database, root.resolve("target"))) {
            var packages = app.getBean(ProblemPackageService.class);
            var jobs = app.getBean(AuthoringService.class);
            var preview = packages.preview(new ByteArrayInputStream(download), null);
            assertThat(preview.required("testcaseCount").intValue()).isEqualTo(NAMES.size());
            assertThat(preview.required("warnings").isEmpty()).isTrue();
            var imported = packages.importPackage(
                    new ByteArrayInputStream(download),
                    "range-sum",
                    UUID.randomUUID().toString(),
                    ADMIN);
            String id = imported.id();
            assertThat(id).isNotEqualTo(sourceId);
            var problem = app.getBean(AdminProblemService.class).getProblem(id);
            assertThat(problem.visibility()).isEqualTo(Visibility.PRIVATE);
            assertThat(problem.testData().digest()).isEqualTo(digest);
            assertThat(app.getBean(AuthoringService.class).list(id).items()).isEmpty();

            var envelope = app.getBean(ObjectMapper.class).readTree(download);
            var roundTrip = app.getBean(ObjectMapper.class).readTree(export(packages, id));
            assertThat(envelope.equals(roundTrip)).as("题面、私有材料、测试数据完整往返").isTrue();
            var job = rebuild(jobs, id, problem.rowVersion(), digest);
            assertThat(jobs.comparison(id, job))
                    .isEqualTo(new PackageComparison(ComparisonStatus.MATCH, digest, digest, List.of()));
            verifyCandidates(jobs, id, job, envelope.required("testData"), digest);
            verifyIndependentRebuild(app, jobs, id, problem.rowVersion(), digest, job);
        }
    }

    private static ConfigurableApplicationContext start(MySQLContainer db, Path root) {
        db.start();
        return SpringApplication.run(
                CherryServer.class,
                "--cherry.tasks.enabled=true",
                "--cherry.tasks.mysql-host=" + db.getHost(),
                "--cherry.tasks.mysql-port=" + db.getMappedPort(3306),
                "--cherry.tasks.replication-user=root",
                "--cherry.tasks.replication-password=" + db.getPassword(),
                "--cherry.tasks.server-id=13579",
                "--cherry.tasks.rabbit-uri=" + broker.uri(),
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

    private static byte[] export(ProblemPackageService packages, String id) throws IOException {
        try (var file = packages.exportPackage(id, ADMIN, null)) {
            return Files.readAllBytes(file.path());
        }
    }

    private static String prepare(ConfigurableApplicationContext app, Path original, String digest) throws IOException {
        var problems = app.getBean(AdminProblemService.class);
        var draft = problems.create(
                new CreateProblemRequest("range-sum", "区间求和", Difficulty.EASY, CodeMode.ACM, "cpp"), ADMIN);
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
                ADMIN);
        var materials = app.getBean(ProblemPackageService.class).materials(draft.id(), ADMIN, null);
        ((ObjectNode) materials.at("/references/0")).put("referenceSource", read("reference.cpp"));
        plan(materials.putObject("authoring"));
        app.getBean(ProblemPackageService.class).saveMaterials(updated.id(), materials, ADMIN);
        var zip = new MockMultipartFile(
                "file", "testdata.zip", "application/zip", Files.readAllBytes(original.resolve("testdata.zip")));
        var uploaded = app.getBean(TestDataService.class)
                .upload(updated.id(), zip, ADMIN, new TestDataService.PrivateBaseline(null));
        assertThat(uploaded.digest()).isEqualTo(digest);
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

    private static String rebuild(AuthoringService jobs, String id, long version, String digest) {
        var job = jobs.rebuild(id, version, UUID.randomUUID().toString(), ADMIN)
                .job()
                .id();
        var finished = await().atMost(Duration.ofMinutes(11))
                .pollInterval(Duration.ofMillis(500))
                .until(
                        () -> jobs.get(id, job),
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

    private static void verifyCandidates(AuthoringService jobs, String id, String job, JsonNode data, String digest) {
        assertThat(data.required("digest").stringValue()).isEqualTo(digest);
        var cases = data.required("testcases");
        assertThat(cases.size()).isEqualTo(NAMES.size());
        for (int i = 0; i < NAMES.size(); i++) {
            var candidate = jobs.candidate(id, job, digest, i + 1);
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
            ConfigurableApplicationContext app,
            AuthoringService jobs,
            String id,
            long version,
            String digest,
            String previous)
            throws IOException {
        var cases = NAMES.stream()
                .map(name -> new EditedCase(name, name, null, name.equals("endpoints") ? "0\n" : null))
                .toList();
        var changed = app.getBean(TestDataService.class)
                .edit(id, new EditTestDataRequest(digest, cases), ADMIN)
                .digest();
        assertThat(changed).isNotEqualTo(digest);
        assertThat(jobs.comparison(id, previous).status()).isEqualTo(ComparisonStatus.STALE);
        String next = rebuild(jobs, id, version, digest);
        assertThat(next).isNotEqualTo(previous);
        assertThat(jobs.comparison(id, next))
                .isEqualTo(new PackageComparison(
                        ComparisonStatus.DIFFERENT,
                        changed,
                        digest,
                        List.of(new Change("endpoints", 1, 1, false, true))));
        // 再次导出会逐文件校验原文，不能只看数据库记录或清单里的指纹。
        var current = app.getBean(ObjectMapper.class)
                .readTree(export(app.getBean(ProblemPackageService.class), id))
                .required("testData");
        assertThat(current.required("digest").stringValue()).isEqualTo(changed);
        assertThat(current.at("/testcases/0/name").stringValue()).isEqualTo("endpoints");
        assertThat(current.at("/testcases/0/output").stringValue()).isEqualTo("0\n");
    }
}
