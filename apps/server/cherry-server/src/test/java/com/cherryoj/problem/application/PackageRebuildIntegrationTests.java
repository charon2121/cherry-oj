package com.cherryoj.problem.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.contract.States.ComparisonStatus;
import com.cherryoj.contract.States.Difficulty;
import com.cherryoj.contract.States.JobError;
import com.cherryoj.contract.States.JobKind;
import com.cherryoj.contract.States.JobStage;
import com.cherryoj.contract.States.JobStatus;
import com.cherryoj.error.FailureKind;
import com.cherryoj.problem.api.ProblemApiException;
import com.cherryoj.problem.api.ProblemRequests.CreateProblemRequest;
import com.cherryoj.problem.api.TestDataDtos.EditTestDataRequest;
import com.cherryoj.problem.api.TestDataDtos.ManifestFile;
import com.cherryoj.problem.config.AuthoringProperties;
import com.cherryoj.problem.domain.Sha256;
import com.cherryoj.problem.storage.TestDataStore;
import com.cherryoj.problem.storage.TestDataStore.EditedCase;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

@SpringBootTest(
        classes = com.cherryoj.server.CherryServer.class,
        properties = {"cherry.tasks.enabled=true", "cherry.tasks.rabbit-uri=amqp://localhost"})
@org.springframework.test.annotation.DirtiesContext
@ActiveProfiles("dev")
@Testcontainers(disabledWithoutDocker = true)
class PackageRebuildIntegrationTests {
    private static final String ACTOR = "019c8e42-7f70-7000-8000-000000000001";
    private static final String DIGEST = "70affe3eac90c681ccc5d31a5b99b5da92666b85bf1c3224888004adb83e2c16";

    @Container
    static final MySQLContainer MYSQL = new MySQLContainer("mysql:8.4");

    @DynamicPropertySource
    static void settings(DynamicPropertyRegistry registry) throws Exception {
        Path root = Files.createTempDirectory("rebuild-test-");
        Files.createDirectories(root.resolve("cpp"));
        Files.writeString(root.resolve("cpp/manifest.json"), "{}");
        registry.add("spring.datasource.url", MYSQL::getJdbcUrl);
        registry.add("spring.datasource.username", MYSQL::getUsername);
        registry.add("spring.datasource.password", MYSQL::getPassword);
        registry.add("cherry.problem.test-data.root", () -> root.resolve("data").toString());
        var runner = root.resolve("fixture-runner");
        Files.writeString(runner, """
                #!/bin/sh
                set -eu
                [ "$1" = "-job" ] && [ "$3" = "-output" ]
                if grep -Eq '"(testData|baselineDigest|environmentDigest|runner)"' "$2"; then exit 2; fi
                mkdir "$4"
                cp "$(dirname "$0")/testdata.zip" "$4/testdata.zip"
                if grep -q ANSWERS_ONLY "$2"; then
                    grep -q '"reference"' "$2"
                    if grep -Eq '"(generatorSource|wrongSolutions|referenceSource)"' "$2"; then exit 2; fi
                    cp "$(dirname "$0")/answers.json" "$4/result.json"
                elif grep -q GENERATE_CASES "$2"; then
                    grep -q '"generatorSource"' "$2"
                    grep -q '"generatorInput"' "$2"
                    grep -q '"reference"' "$2"
                    if grep -Eq '"(input|validatorSource|oracleSource|wrongSolutions|referenceSource)"' "$2"; then exit 2; fi
                    cp "$(dirname "$0")/generated.json" "$4/result.json"
                else
                    cp "$(dirname "$0")/result.json" "$4/result.json"
                fi
                echo 'fixture completed' > "$4/report.txt"
                if grep -q '"status":"FAILED"' "$4/result.json"; then exit 1; fi
                """);
        Files.setPosixFilePermissions(runner, java.nio.file.attribute.PosixFilePermissions.fromString("rwx------"));
        writeCandidate(root, "-5\n");
        Files.writeString(root.resolve("result.json"), """
                {"schemaVersion":1,"stage":"EXPORT","status":"SUCCEEDED","testDataDigest":"%s","testcaseCount":2,
                 "languages":[{"languageId":"cpp","status":"PASSED","verdict":"AC"}]}
                """.formatted(DIGEST));
        Files.writeString(root.resolve("answers.json"), """
                {"schemaVersion":1,"mode":"ANSWERS_ONLY","stage":"EXPORT","status":"SUCCEEDED",
                "testDataDigest":"%s","testcaseCount":2,"languages":[{"languageId":"cpp","status":"NOT_RUN","verdict":"RAN"}]}
                """.formatted(DIGEST));
        Files.writeString(
                root.resolve("generated.json"),
                Files.readString(root.resolve("answers.json")).replace("ANSWERS_ONLY", "GENERATE_CASES"));
        registry.add("cherry.problem.authoring.binary", runner::toString);
        registry.add("cherry.problem.authoring.judge-url", () -> "http://127.0.0.1:15051");
        registry.add("cherry.problem.authoring.toolchain-root", root::toString);
        registry.add("cherry.problem.authoring.work-root", root::toString);
        registry.add("cherry.problem.authoring.openai-api-key", () -> "");
    }

    private static void writeCandidate(Path root, String negative) throws Exception {
        try (var zip = new ZipOutputStream(Files.newOutputStream(root.resolve("testdata.zip")))) {
            for (var item : Map.of(
                            "sample.in",
                            "2 3\n",
                            "sample.out",
                            "5\n",
                            "negative.in",
                            "-3 -2\n",
                            "negative.out",
                            negative)
                    .entrySet()) {
                zip.putNextEntry(new ZipEntry(item.getKey()));
                zip.write(item.getValue().getBytes(StandardCharsets.UTF_8));
                zip.closeEntry();
            }
        }
    }

    @MockitoBean
    com.cherryoj.messaging.TaskDelivery delivery;

    @Autowired
    ProblemPackageService packages;

    @Autowired
    AuthoringService jobs;

    @Autowired
    AuthoringAttempts attempts;

    @Autowired
    com.cherryoj.problem.persistence.AuthoringMapper mapper;

    @Autowired
    AuthoringProperties runnerSettings;

    @Autowired
    TestDataService data;

    @Autowired
    AdminProblemService admin;

    @Autowired
    ObjectMapper json;

    @Autowired
    JdbcTemplate jdbc;

    private ObjectNode answerPlan(long version) {
        var body = (ObjectNode) json.readTree("""
                {"kind":"BUILD","input":{"mode":"ANSWERS_ONLY","languageId":"cpp","referenceSource":"reference",
                "limits":{"cpuNs":1000,"clockNs":1000,"memoryBytes":1000},
                "cases":[{"name":"sample","input":"2 3\\n"},{"name":"negative","input":"-3 -2\\n"}]}}
                """);
        return body.put("rowVersion", version);
    }

    private ObjectNode generatePlan(long version) {
        var body = (ObjectNode) json.readTree("""
                {"kind":"BUILD","input":{"mode":"GENERATE_CASES","languageId":"cpp",
                "generatorSource":"generator","referenceSource":"reference",
                "limits":{"cpuNs":1000,"clockNs":1000,"memoryBytes":1000},
                "cases":[{"name":"sample","generatorInput":"seed 5"},{"name":"negative","generatorInput":"seed 1"}]}}
                """);
        return body.put("rowVersion", version);
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void generatedCasesStaySeparateUntilAnExplicitAppendOrReplace(boolean append) throws Exception {
        writeCandidate(runnerSettings.workRoot(), "-5\n");
        var problem = admin.create(
                new CreateProblemRequest(
                        append ? "generate-append" : "generate-replace",
                        "Generator",
                        Difficulty.EASY,
                        CodeMode.ACM,
                        "cpp"),
                ACTOR);
        String id = problem.id();
        var before = data.edit(
                id,
                new EditTestDataRequest(
                        null,
                        append
                                ? List.of(new EditedCase("manual", null, "1 2\n", "3\n"))
                                : List.of(
                                        new EditedCase("sample", null, "2 3\n", "old"),
                                        new EditedCase("negative", null, "-3 -2\n", "old"))),
                ACTOR);
        var body = generatePlan(problem.rowVersion());
        String reviewed = jobs.reviewBuild(id, body);
        var changed = body.deepCopy();
        ((ObjectNode) changed.at("/input/cases/0")).put("generatorInput", "seed 6");
        assertThatThrownBy(() -> jobs.create(id, changed, ACTOR, reviewed))
                .isInstanceOfSatisfying(
                        ProblemApiException.class, e -> assertThat(e.code()).isEqualTo("AUTHORING_INPUT_CHANGED"));
        var task = jobs.create(id, body, ACTOR, reviewed);
        assertThat(task.job().mode()).isEqualTo("GENERATE_CASES");
        assertThat(jobs.create(id, body, ACTOR)).isEqualTo(task);
        assertThat(jobs.list(id).items()).containsExactly(task.job());
        String job = task.job().id();
        complete(id, job);
        var result = jobs.get(id, job).buildResult();
        assertThat(result.path("mode").asString()).isEqualTo("GENERATE_CASES");
        assertThat(result.at("/languages/0/status").asString()).isEqualTo("NOT_RUN");
        assertThat(jobs.candidate(id, job, DIGEST, 2))
                .isEqualTo(new AuthoringService.Candidate(DIGEST, List.of("sample", "negative"), 2, "-3 -2\n", "-5\n"));
        var apply =
                json.createObjectNode().put("rowVersion", problem.rowVersion()).put("testDataDigest", DIGEST);
        assertThatThrownBy(() -> jobs.apply(id, job, apply.put("mode", "UPDATE_OUTPUTS"), ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class, e -> assertThat(e.code()).isEqualTo("VALIDATION_FAILED"));
        assertThat(data.get(id)).isEqualTo(before);

        var receipt = jobs.apply(id, job, apply.put("mode", append ? "APPEND" : "REPLACE"), ACTOR);
        assertThat(jobs.apply(id, job, apply, ACTOR)).isEqualTo(receipt);
        assertThat(receipt.manifest().files())
                .extracting(ManifestFile::name)
                .containsExactlyElementsOf(
                        append
                                ? List.of(
                                        "manual.in",
                                        "manual.out",
                                        "sample.in",
                                        "sample.out",
                                        "negative.in",
                                        "negative.out")
                                : List.of("sample.in", "sample.out", "negative.in", "negative.out"));
        assertThat(data.get(id)).isEqualTo(receipt);
        assertThat(jobs.get(id, job).appliedTestDataDigest()).isEqualTo(receipt.digest());
    }

    @Test
    void failedGeneratorOrReferenceCannotExposeAnArchiveLeftByTheRunner() throws Exception {
        var problem = admin.create(
                new CreateProblemRequest("generate-failed", "Generator", Difficulty.EASY, CodeMode.ACM, "cpp"), ACTOR);
        String id = problem.id();
        var result = runnerSettings.workRoot().resolve("generated.json");
        String valid = Files.readString(result);
        try {
            for (var stage : List.of(JobStage.GENERATOR, JobStage.ANSWERS)) {
                Files.writeString(result, """
                        {"schemaVersion":1,"mode":"GENERATE_CASES","stage":"%s","status":"FAILED","languages":[]}
                        """.formatted(stage));
                var body = generatePlan(problem.rowVersion());
                ((ObjectNode) body.at("/input/cases/0")).put("generatorInput", stage.name());
                var job = jobs.create(id, body, ACTOR).job().id();
                attempts.execute(job, 1, () -> {});
                var failed = jobs.get(id, job);
                assertThat(failed.job().status()).isEqualTo(JobStatus.FAILED);
                assertThat(failed.job().stage()).isEqualTo(stage);
                assertThat(failed.errorCode()).isEqualTo(JobError.AUTHORING_BUILD_FAILED);
                assertThatThrownBy(() -> jobs.candidate(id, job, DIGEST, 1)).isInstanceOf(ProblemApiException.class);
            }
            assertThat(admin.getProblem(id).testData()).isNull();
        } finally {
            Files.writeString(result, valid);
        }
    }

    @Test
    void generatedFilesStillRequireCompleteBoundedUtf8OnBothSides(@Autowired TestDataStore store) throws Exception {
        var problem = admin.create(
                new CreateProblemRequest("generate-limits", "Generator", Difficulty.EASY, CodeMode.ACM, "cpp"), ACTOR);
        String id = problem.id();
        var job =
                jobs.create(id, generatePlan(problem.rowVersion()), ACTOR).job().id();
        var frozen = json.readTree(mapper.get(id, job).inputJson());
        var result = (ObjectNode)
                json.readTree(Files.readString(runnerSettings.workRoot().resolve("generated.json")));
        String oversized = "🍒".repeat(16384) + "x";
        for (var last : List.of(
                new EditedCase("negative", null, oversized, ""), new EditedCase("negative", null, "", oversized))) {
            try (var candidate =
                    store.prepareEdits(id, null, null, List.of(new EditedCase("sample", null, "2 3\n", "5\n"), last))) {
                result.put("testDataDigest", candidate.info().digest());
                var artifact = AuthoringArtifact.from(frozen, result);
                assertThatThrownBy(() -> artifact.verify(store, candidate, 1))
                        .isInstanceOfSatisfying(
                                TestDataStore.AssetException.class,
                                e -> assertThat(e.reason()).isEqualTo(TestDataStore.Reason.ENTRY_TOO_LARGE));
            }
        }
        jobs.cancel(id, job, ACTOR);
    }

    @Test
    void cancelAndRetryKeepTheWireStatesAndFenceLateResults() {
        var problem = admin.create(
                new CreateProblemRequest("retry-attempts", "Attempts", Difficulty.EASY, CodeMode.ACM, "cpp"), ACTOR);
        String id = problem.id();
        var body = answerPlan(problem.rowVersion());
        assertThatThrownBy(() -> jobs.create(id, body.deepCopy().put("kind", "build"), ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        failure -> assertThat(failure.code()).isEqualTo("VALIDATION_FAILED"));
        var created = jobs.create(id, body, ACTOR);
        String jobId = created.job().id();
        var wire = json.valueToTree(created).path("job");
        assertThat(wire.path("kind").asString()).isEqualTo("BUILD");
        assertThat(wire.path("status").asString()).isEqualTo("QUEUED");
        assertThat(wire.path("stage").asString()).isEqualTo("QUEUED");
        assertThat(jobs.retry(id, jobId, ACTOR)).isEqualTo(created);

        attempts.execute(jobId, 1, () -> {
            var running = jobs.retry(id, jobId, ACTOR).job();
            assertThat(running.kind()).isEqualTo(JobKind.BUILD);
            assertThat(running.status()).isEqualTo(JobStatus.RUNNING);
            assertThat(running.stage()).isEqualTo(JobStage.INPUT);
            mapper.progress(jobId, 1, JobStage.ANSWERS, java.time.LocalDateTime.now(java.time.ZoneOffset.UTC));
            assertThat(jobs.get(id, jobId).job().stage()).isEqualTo(JobStage.ANSWERS);
            var cancelled = jobs.cancel(id, jobId, ACTOR);
            assertThat(cancelled.job().status()).isEqualTo(JobStatus.CANCELLED);
            assertThat(jobs.cancel(id, jobId, ACTOR)).isEqualTo(cancelled);
            assertThat(jobs.retry(id, jobId, ACTOR).job().attempt()).isEqualTo(2);
        });
        // 旧尝试的迟到回写和重复通知都不能终结第二次尝试。
        attempts.execute(jobId, 1, () -> org.junit.jupiter.api.Assertions.fail("过期投递被认领"));
        for (int attempt = 2; attempt <= 5; attempt++) {
            var current = jobs.get(id, jobId).job();
            assertThat(current.attempt()).isEqualTo(attempt);
            assertThat(current.status()).isEqualTo(JobStatus.QUEUED);
            assertThat(current.stage()).isEqualTo(JobStage.QUEUED);
            var cancelled = jobs.cancel(id, jobId, ACTOR);
            assertThat(cancelled.job().status()).isEqualTo(JobStatus.CANCELLED);
            if (attempt < 5) jobs.retry(id, jobId, ACTOR);
        }
        assertThatThrownBy(() -> jobs.retry(id, jobId, ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        failure -> assertThat(failure.code()).isEqualTo("RESOURCE_STATE_CONFLICT"));
    }

    @Test
    void failedRunnerStagesMustBelongToTheBuildProtocol() throws Exception {
        var problem = admin.create(
                new CreateProblemRequest("failed-stage", "Stages", Difficulty.EASY, CodeMode.ACM, "cpp"), ACTOR);
        String id = problem.id();
        var jobId =
                jobs.create(id, answerPlan(problem.rowVersion()), ACTOR).job().id();
        var result = runnerSettings.workRoot().resolve("answers.json");
        String original = Files.readString(result);
        String failure = """
                {"schemaVersion":1,"mode":"ANSWERS_ONLY","status":"FAILED","stage":"ANSWERS","languages":[]}
                """;
        try {
            Files.writeString(result, failure);
            attempts.execute(jobId, 1, () -> {});
            var failed = jobs.get(id, jobId);
            assertThat(failed.job().status()).isEqualTo(JobStatus.FAILED);
            assertThat(failed.job().stage()).isEqualTo(JobStage.ANSWERS);
            assertThat(failed.errorCode()).isEqualTo(JobError.AUTHORING_BUILD_FAILED);
            assertThat(json.valueToTree(failed).path("errorCode").asString()).isEqualTo("AUTHORING_BUILD_FAILED");
            assertThat(failed.reportAvailable()).isTrue();

            jobs.retry(id, jobId, ACTOR);
            Files.writeString(result, failure.replace("\"ANSWERS\"", "\"MODEL\""));
            attempts.execute(jobId, 2, () -> {});
            var invalid = jobs.get(id, jobId);
            assertThat(invalid.job().status()).isEqualTo(JobStatus.FAILED);
            assertThat(invalid.job().stage()).isEqualTo(JobStage.INPUT);
            assertThat(invalid.errorCode()).isEqualTo(JobError.AUTHORING_RUNNER_UNAVAILABLE);
            assertThat(invalid.reportAvailable()).isFalse();
            assertThat(invalid.buildResult()).isNull();
        } finally {
            Files.writeString(result, original);
        }
    }

    @Test
    void malformedOrSubstitutedOutputsNeverBecomeSuccessfulCandidates() throws Exception {
        var root = runnerSettings.workRoot();
        var result = root.resolve("answers.json");
        String valid = Files.readString(result);
        writeCandidate(root, "-5\n");
        try {
            int index = 0;
            for (var defect : List.of(
                    "unknownStatus",
                    "invalidLanguageStatus",
                    "version",
                    "countType",
                    "count",
                    "digest",
                    "name",
                    "order",
                    "input")) {
                var problem = admin.create(
                        new CreateProblemRequest(
                                "bad-runner-" + index++, "Answers", Difficulty.EASY, CodeMode.ACM, "cpp"),
                        ACTOR);
                var body = answerPlan(problem.rowVersion());
                var first = (ObjectNode) body.at("/input/cases/0");
                var second = (ObjectNode) body.at("/input/cases/1");
                String invalid = switch (defect) {
                    case "unknownStatus" -> valid.replace("SUCCEEDED", "UNKNOWN");
                    case "invalidLanguageStatus" -> valid.replace("NOT_RUN", "PASSED");
                    case "version" -> valid.replace("\"schemaVersion\":1", "\"schemaVersion\":1.5");
                    case "countType" -> valid.replace("\"testcaseCount\":2", "\"testcaseCount\":\"2\"");
                    case "count" -> valid.replace("\"testcaseCount\":2", "\"testcaseCount\":1");
                    case "digest" -> valid.replace(DIGEST, "1".repeat(64));
                    case "name" -> {
                        second.put("name", "other");
                        yield valid;
                    }
                    case "order" -> {
                        first.put("name", "negative").put("input", "-3 -2\n");
                        second.put("name", "sample").put("input", "2 3\n");
                        yield valid;
                    }
                    default -> {
                        second.put("input", "-3 -4\n");
                        yield valid;
                    }
                };
                Files.writeString(result, invalid);
                String id = problem.id();
                var job = jobs.create(id, body, ACTOR).job().id();
                attempts.execute(job, 1, () -> {});
                assertThat(jobs.get(id, job).job().status()).as(defect).isEqualTo(JobStatus.FAILED);
                assertThatThrownBy(() -> jobs.candidate(id, job, DIGEST, 1)).isInstanceOf(ProblemApiException.class);
            }
        } finally {
            Files.writeString(result, valid);
        }
    }

    @Test
    void persistedInputMismatchRejectsTheEntireCandidateEvenWhenPreviewingAnotherCase() throws Exception {
        writeCandidate(runnerSettings.workRoot(), "-5\n");
        var problem = admin.create(
                new CreateProblemRequest("swapped-candidate", "Answers", Difficulty.EASY, CodeMode.ACM, "cpp"), ACTOR);
        String id = problem.id();
        var job = jobs.create(id, answerPlan(problem.rowVersion()), ACTOR).job().id();
        complete(id, job);
        jdbc.update(
                "UPDATE problem_authoring_job SET input_json=JSON_SET(input_json, '$.cases[1].input', ?) WHERE id=UUID_TO_BIN(?)",
                "-3 -4\n",
                job);
        var apply =
                json.createObjectNode().put("rowVersion", problem.rowVersion()).put("testDataDigest", DIGEST);
        assertThatThrownBy(() -> jobs.candidate(id, job, DIGEST, 1))
                .isInstanceOfSatisfying(
                        ProblemApiException.class, e -> assertThat(e.code()).isEqualTo("AUTHORING_ARTIFACT_CHANGED"));
        assertThatThrownBy(() -> jobs.apply(id, job, apply, ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class, e -> assertThat(e.code()).isEqualTo("AUTHORING_ARTIFACT_CHANGED"));
    }

    @Test
    void generatesOrderedAnswersWithoutVerificationAndWaitsForExplicitApply() throws Exception {
        writeCandidate(runnerSettings.workRoot(), "-5\n");
        var problem = admin.create(
                new CreateProblemRequest("answer-source", "Answers", Difficulty.EASY, CodeMode.ACM, "cpp"), ACTOR);
        String id = problem.id();
        assertThat(jobs.list(id).capabilities()).isEqualTo(new AuthoringService.Capabilities(true, false));
        var body = answerPlan(problem.rowVersion());
        var plan = (ObjectNode) body.get("input");
        var point = (ObjectNode) plan.at("/cases/1");
        for (var name : List.of("sample", "../a", "")) {
            point.put("name", name);
            assertThatThrownBy(() -> jobs.create(id, body, ACTOR)).isInstanceOf(ProblemApiException.class);
        }
        point.put("name", "negative").put("input", "中".repeat(22000));
        assertThatThrownBy(() -> jobs.create(id, body, ACTOR)).isInstanceOf(ProblemApiException.class);
        point.put("input", String.valueOf(Character.MIN_HIGH_SURROGATE));
        assertThatThrownBy(() -> jobs.create(id, body, ACTOR)).isInstanceOf(ProblemApiException.class);
        point.put("input", "-3 -2\n");
        plan.put("referenceSource", "中".repeat(22000));
        assertThatThrownBy(() -> jobs.create(id, body, ACTOR)).isInstanceOf(ProblemApiException.class);
        plan.put("referenceSource", "reference");
        plan.put("mode", "UNKNOWN");
        assertThatThrownBy(() -> jobs.create(id, body, ACTOR)).isInstanceOf(ProblemApiException.class);
        plan.put("mode", "ANSWERS_ONLY");
        plan.put("generatorSource", "mixed");
        assertThatThrownBy(() -> jobs.create(id, body, ACTOR)).isInstanceOf(ProblemApiException.class);
        plan.remove("generatorSource");
        var task = jobs.create(id, body, ACTOR);
        assertThat(task.job().mode()).isEqualTo("ANSWERS_ONLY");
        assertThat(jobs.create(id, body, ACTOR)).isEqualTo(task);
        assertThat(jobs.list(id).items()).containsExactly(task.job());
        complete(id, task.job().id());
        var detail = jobs.get(id, task.job().id());
        assertThat(json.valueToTree(detail).has("appliedTestDataDigest")).isFalse();
        assertThat(detail.buildResult().path("mode").asString()).isEqualTo("ANSWERS_ONLY");
        assertThat(admin.getProblem(id).testData()).isNull();
        assertThat(jobs.comparison(id, task.job().id()).status()).isEqualTo(ComparisonStatus.NO_BASELINE);
        assertThat(jobs.candidate(id, task.job().id(), DIGEST, 2))
                .isEqualTo(new AuthoringService.Candidate(DIGEST, List.of("sample", "negative"), 2, "-3 -2\n", "-5\n"));
        assertThatThrownBy(() -> jobs.candidate(id, task.job().id(), DIGEST, 3))
                .isInstanceOfSatisfying(
                        ProblemApiException.class, e -> assertThat(e.kind()).isEqualTo(FailureKind.MALFORMED));
        assertThatThrownBy(() -> jobs.candidate(id, task.job().id(), "a".repeat(64), 1))
                .isInstanceOfSatisfying(
                        ProblemApiException.class, e -> assertThat(e.code()).isEqualTo("AUTHORING_ARTIFACT_CHANGED"));
        assertThat(admin.getProblem(id).testData()).isNull();
        var apply =
                json.createObjectNode().put("rowVersion", problem.rowVersion()).put("testDataDigest", DIGEST);
        assertThatThrownBy(
                        () -> jobs.apply(id, task.job().id(), apply.deepCopy().put("mode", "UPDATE_OUTPUTS"), ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.kind()).isEqualTo(FailureKind.INVALID));
        assertThat(admin.getProblem(id).testData()).isNull();
        var dataSet = jobs.apply(id, task.job().id(), apply, ACTOR);
        assertThat(jobs.get(id, task.job().id()).appliedTestDataDigest()).isEqualTo(DIGEST);
        assertThat(dataSet.manifest().files())
                .extracting(ManifestFile::name)
                .containsExactly("sample.in", "sample.out", "negative.in", "negative.out");
    }

    @Test
    void appendKeepsOriginalAndCandidateOrderAndReplaysTheFirstMergedReceipt() throws Exception {
        writeCandidate(runnerSettings.workRoot(), "-5\n");
        var problem = admin.create(
                new CreateProblemRequest("append-answers", "Append", Difficulty.EASY, CodeMode.ACM, "cpp"), ACTOR);
        String id = problem.id();
        var original = data.edit(
                id,
                new EditTestDataRequest(
                        null,
                        List.of(
                                new EditedCase("manual", null, "1 2\r\n", "3\r\n"),
                                new EditedCase("01", null, "", "0"))),
                ACTOR);
        var oldLocation = Path.of(data.forJudging(id).location());
        var job = jobs.create(id, answerPlan(problem.rowVersion()), ACTOR).job().id();
        complete(id, job);
        assertThat(jobs.comparison(id, job).expectedDigest()).isEqualTo(original.digest());
        var append = json.createObjectNode()
                .put("rowVersion", problem.rowVersion())
                .put("testDataDigest", DIGEST)
                .put("mode", "APPEND");
        for (var invalid : List.of(
                append.deepCopy().put("mode", "append"), append.deepCopy().putNull("mode"))) {
            assertThatThrownBy(() -> jobs.apply(id, job, invalid, ACTOR))
                    .isInstanceOfSatisfying(
                            ProblemApiException.class, e -> assertThat(e.code()).isEqualTo("VALIDATION_FAILED"));
        }
        assertThatThrownBy(() -> jobs.apply(id, job, append.deepCopy().put("testDataDigest", original.digest()), ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class, e -> assertThat(e.code()).isEqualTo("AUTHORING_ARTIFACT_CHANGED"));
        assertThat(data.get(id)).isEqualTo(original);

        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = executor.submit(() -> jobs.apply(id, job, append, ACTOR));
            var second = executor.submit(() -> jobs.apply(id, job, append, ACTOR));
            var receipt = first.get(30, TimeUnit.SECONDS);
            assertThat(second.get(30, TimeUnit.SECONDS)).isEqualTo(receipt);
            assertThat(data.get(id)).isEqualTo(receipt);
            var files = receipt.manifest().files();
            assertThat(files)
                    .extracting(ManifestFile::name)
                    .containsExactly(
                            "manual.in",
                            "manual.out",
                            "01.in",
                            "01.out",
                            "sample.in",
                            "sample.out",
                            "negative.in",
                            "negative.out");
            assertThat(files.subList(0, 4)).isEqualTo(original.manifest().files());
            assertThat(receipt.digest())
                    .isEqualTo(Sha256.hex(files.stream()
                            .map(file -> file.sha256() + "  " + file.name() + "\n")
                            .collect(java.util.stream.Collectors.joining())));
            assertThat(receipt.digest()).isNotEqualTo(DIGEST);
            assertThat(jobs.get(id, job).appliedTestDataDigest()).isEqualTo(receipt.digest());
            var location = Path.of(data.forJudging(id).location());
            assertThat(location).isNotEqualTo(oldLocation);
            assertThat(Files.readString(location.resolve("manual.in"))).isEqualTo("1 2\r\n");
            assertThat(Files.readString(location.resolve("negative.out"))).isEqualTo("-5\n");
            assertThat(oldLocation.resolve("sample.in")).doesNotExist();
            assertThat(jobs.apply(id, job, append.deepCopy().put("mode", "REPLACE"), ACTOR))
                    .isEqualTo(receipt);
            assertThat(data.forJudging(id).location()).isEqualTo(location.toString());
        }
    }

    @Test
    void answerUpdatePreservesEveryInputAndUnselectedFileAndReplaysTheActualReceipt() throws Exception {
        writeCandidate(runnerSettings.workRoot(), "-5\n");
        var problem = admin.create(
                new CreateProblemRequest("refresh-answers", "Refresh", Difficulty.EASY, CodeMode.ACM, "cpp"), ACTOR);
        String id = problem.id();
        var original = data.edit(
                id,
                new EditTestDataRequest(
                        null,
                        List.of(
                                new EditedCase("negative", null, "-3 -2\n", ""),
                                new EditedCase("manual", null, "1 2\r\n", " 3\r\n"),
                                new EditedCase("sample", null, "2 3\n", "4\n"))),
                ACTOR);
        var old = Path.of(data.forJudging(id).location());
        var job = jobs.create(id, answerPlan(problem.rowVersion()), ACTOR).job().id();
        complete(id, job);
        var update = json.createObjectNode()
                .put("rowVersion", problem.rowVersion())
                .put("testDataDigest", DIGEST)
                .put("mode", "UPDATE_OUTPUTS");
        var receipt = jobs.apply(id, job, update, ACTOR);
        var location = Path.of(data.forJudging(id).location());
        assertThat(receipt.digest()).isNotIn(DIGEST, original.digest());
        assertThat(receipt).isEqualTo(data.get(id));
        assertThat(receipt.manifest().files())
                .extracting(ManifestFile::name)
                .containsExactly("negative.in", "negative.out", "manual.in", "manual.out", "sample.in", "sample.out");
        for (var name : List.of("negative.in", "manual.in", "manual.out", "sample.in")) {
            assertThat(Files.mismatch(old.resolve(name), location.resolve(name)))
                    .isEqualTo(-1);
        }
        assertThat(Files.readString(location.resolve("negative.out"))).isEqualTo("-5\n");
        assertThat(Files.readString(location.resolve("sample.out"))).isEqualTo("5\n");
        assertThat(Files.readString(old.resolve("sample.out"))).isEqualTo("4\n");
        assertThat(jobs.apply(id, job, update.deepCopy().put("mode", "REPLACE"), ACTOR))
                .isEqualTo(receipt);
        assertThat(data.forJudging(id).location()).isEqualTo(location.toString());
        var audit = jdbc.queryForObject("""
                SELECT CAST(detail_json AS CHAR) FROM problem_audit_event WHERE problem_id = UUID_TO_BIN(?)
                AND action = 'AUTHORING_ARTIFACT_APPLIED'
                """, String.class, id);
        assertThat(json.readTree(audit))
                .isEqualTo(json.createObjectNode()
                        .put("jobId", job)
                        .put("mode", "UPDATE_OUTPUTS")
                        .put("digest", DIGEST)
                        .put("appliedDigest", receipt.digest()));
        data.edit(id, new EditTestDataRequest(receipt.digest(), List.of(new EditedCase("later", null, "", ""))), ACTOR);
        assertThat(jobs.get(id, job).appliedTestDataDigest()).isEqualTo(receipt.digest());
        assertThat(jobs.apply(id, job, update, ACTOR)).isEqualTo(receipt);
        assertThat(data.get(id).digest()).isNotEqualTo(receipt.digest());
    }

    @Test
    void answerUpdateRejectsOneMismatchedInputOrStaleBaselineWithoutPublishingAnyOutput() throws Exception {
        writeCandidate(runnerSettings.workRoot(), "-5\n");
        var problem = admin.create(
                new CreateProblemRequest("changed-answer", "Changed", Difficulty.EASY, CodeMode.ACM, "cpp"), ACTOR);
        String id = problem.id();
        var original = data.edit(
                id,
                new EditTestDataRequest(
                        null,
                        List.of(
                                new EditedCase("sample", null, "2 3\n", "old"),
                                new EditedCase("negative", null, "-3 -2 ", "old"))),
                ACTOR);
        var job = jobs.create(id, answerPlan(problem.rowVersion()), ACTOR).job().id();
        complete(id, job);
        var update = json.createObjectNode()
                .put("rowVersion", problem.rowVersion())
                .put("testDataDigest", DIGEST)
                .put("mode", "UPDATE_OUTPUTS");
        assertThatThrownBy(() -> jobs.apply(id, job, update, ACTOR))
                .isInstanceOfSatisfying(ProblemApiException.class, error -> {
                    assertThat(error.kind()).isEqualTo(FailureKind.INVALID);
                    assertThat(error.code()).isEqualTo("VALIDATION_FAILED");
                    assertThat(error.getMessage()).contains("negative").doesNotContain("-3 -2");
                });
        assertThat(data.get(id)).isEqualTo(original);
        var changed = data.edit(
                id,
                new EditTestDataRequest(
                        original.digest(),
                        List.of(
                                new EditedCase("sample", "sample", null, null),
                                new EditedCase("negative", "negative", "-3 -2\n", null))),
                ACTOR);
        assertThatThrownBy(() -> jobs.apply(id, job, update, ACTOR))
                .isInstanceOfSatisfying(ProblemApiException.class, error -> {
                    assertThat(error.kind()).isEqualTo(FailureKind.CONFLICT);
                    assertThat(error.code()).isEqualTo("AUTHORING_INPUT_CHANGED");
                });
        assertThat(data.get(id)).isEqualTo(changed);
        assertThat(jobs.get(id, job).appliedTestDataDigest()).isNull();
        assertThat(jobs.get(id, job).job().appliedAt()).isNull();
    }

    @Test
    void duplicateAppendCannotPartiallyPublishAndExplicitReplaceRemainsAvailable() throws Exception {
        writeCandidate(runnerSettings.workRoot(), "-5\n");
        var problem = admin.create(
                new CreateProblemRequest("append-duplicate", "Duplicate", Difficulty.EASY, CodeMode.ACM, "cpp"), ACTOR);
        String id = problem.id();
        var original = data.edit(
                id, new EditTestDataRequest(null, List.of(new EditedCase("negative", null, "7 8", "15"))), ACTOR);
        var job = jobs.create(id, answerPlan(problem.rowVersion()), ACTOR).job().id();
        complete(id, job);
        var apply = json.createObjectNode()
                .put("rowVersion", problem.rowVersion())
                .put("testDataDigest", DIGEST)
                .put("mode", "APPEND");
        assertThatThrownBy(() -> jobs.apply(id, job, apply, ACTOR))
                .isInstanceOfSatisfying(ProblemApiException.class, e -> {
                    assertThat(e.code()).isEqualTo("VALIDATION_FAILED");
                    assertThat(e.getMessage()).contains("negative");
                });
        assertThat(jobs.get(id, job).job().appliedAt()).isNull();
        assertThat(data.get(id)).isEqualTo(original);
        var replaced = jobs.apply(id, job, apply.put("mode", "REPLACE"), ACTOR);
        assertThat(replaced.digest()).isEqualTo(DIGEST);
        assertThat(data.get(id)).isEqualTo(replaced);
    }

    @Test
    void privateSamplesRoundTripEmptySidesWhitespaceAndExplanations() throws Exception {
        var original = admin.create(
                new CreateProblemRequest("sample-source", "Samples", Difficulty.EASY, CodeMode.ACM, "cpp"), ACTOR);
        var envelope = packages.buildMaterials(original.id());
        var samples = json.readTree("""
                [
                  {"ordinal":1,"input":"","output":"","explanationMarkdown":"保留解释"},
                  {"ordinal":2,"input":"","output":" 42\\r\\n","explanationMarkdown":null},
                  {"ordinal":3,"input":" \\t\\n","output":"","explanationMarkdown":""}
                ]
                """);
        ((ObjectNode) envelope.get("problem")).set("samples", samples);
        String id = packages.importPackage(
                        new ByteArrayInputStream(json.writeValueAsBytes(envelope)), "sample-copy", key(), ACTOR)
                .id();
        try (var exported = packages.exportPackage(id, null)) {
            assertThat(json.readTree(exported.path()).at("/problem/samples")).isEqualTo(samples);
        }
    }

    @Test
    void comparesACompletedBuildAppliesItsExactOrderAndRejectsConcurrentEdits() throws Exception {
        var original = admin.create(
                new CreateProblemRequest("fixture-source", "Fixture", Difficulty.EASY, CodeMode.ACM, "cpp"), ACTOR);
        var envelope = packages.buildMaterials(original.id());
        ((ObjectNode) envelope.at("/problem/languages/0")).put("referenceSource", "reference");
        ((ObjectNode) envelope.get("problem"))
                .putArray("samples")
                .addObject()
                .put("ordinal", 1)
                .put("input", "2 3\n")
                .put("output", "5\n")
                .putNull("explanationMarkdown");
        envelope.set("authoring", json.readTree("""
                {"generatorSource":"generator","validatorSource":"validator","oracleSource":"oracle","answerLanguageId":"cpp",
                 "cases":[{"name":"sample","generatorInput":"2","oracle":true,"sampleOrdinal":1},{"name":"negative","generatorInput":"-3","oracle":true}],
                 "languages":[{"languageId":"cpp","solutionPrefix":null,"limits":{"cpuNs":1000,"clockNs":1000,"memoryBytes":1000},
                   "wrongSolutions":[{"source":"wrong","witnessCaseName":"negative"}]}]}
                """));
        String id = packages.importPackage(
                        new ByteArrayInputStream(json.writeValueAsBytes(envelope)), "fixture-copy", key(), ACTOR)
                .id();
        long version = admin.getProblem(id).rowVersion();
        String key = key();
        var first = jobs.rebuild(id, version, key, ACTOR);
        assertThat(jobs.rebuild(id, version, key, ACTOR)).isEqualTo(first);
        assertThatThrownBy(() -> jobs.rebuild(id, version + 1, key, ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class, e -> assertThat(e.code()).isEqualTo("IDEMPOTENCY_CONFLICT"));
        complete(id, first.job().id());
        assertThat(jobs.comparison(id, first.job().id()).status()).isEqualTo(ComparisonStatus.NO_BASELINE);
        var apply = json.createObjectNode().put("rowVersion", version).put("testDataDigest", DIGEST);
        var receipt = jobs.apply(id, first.job().id(), apply, ACTOR);
        assertThat(receipt.manifest().files())
                .extracting(ManifestFile::name)
                .containsExactly("sample.in", "sample.out", "negative.in", "negative.out");
        assertThat(jobs.apply(id, first.job().id(), apply, ACTOR)).isEqualTo(receipt);

        var second = jobs.rebuild(id, version, key(), ACTOR);
        assertThat(second.job().id()).isNotEqualTo(first.job().id());
        complete(id, second.job().id());
        assertThat(jobs.comparison(id, second.job().id()).status()).isEqualTo(ComparisonStatus.MATCH);
        assertThat(jobs.candidate(id, second.job().id(), DIGEST, 1).input()).isEqualTo("2 3\n");
        assertThatThrownBy(
                        () -> jobs.apply(id, second.job().id(), apply.deepCopy().put("mode", "UPDATE_OUTPUTS"), ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.kind()).isEqualTo(FailureKind.INVALID));
        assertCorruptedBaselineIsRejected(id, version, second.job().id(), envelope, apply);

        data.edit(
                id,
                new EditTestDataRequest(
                        DIGEST,
                        List.of(
                                new EditedCase("sample", "sample", null, null),
                                new EditedCase("negative", "negative", null, "-6\n"))),
                ACTOR);
        assertThat(jobs.comparison(id, second.job().id()).status()).isEqualTo(ComparisonStatus.STALE);
        assertThatThrownBy(() -> jobs.candidate(id, second.job().id(), DIGEST, 1))
                .isInstanceOfSatisfying(
                        ProblemApiException.class, e -> assertThat(e.kind()).isEqualTo(FailureKind.CONFLICT));
        assertThatThrownBy(
                        () -> jobs.apply(id, second.job().id(), apply.deepCopy().put("mode", "APPEND"), ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class, e -> assertThat(e.code()).isEqualTo("AUTHORING_INPUT_CHANGED"));
        assertThatThrownBy(() -> jobs.apply(id, second.job().id(), apply, ACTOR))
                .isInstanceOf(ProblemApiException.class);

        var third = jobs.rebuild(id, version, key(), ACTOR);
        complete(id, third.job().id());
        var comparison = jobs.comparison(id, third.job().id());
        assertThat(comparison.status()).isEqualTo(ComparisonStatus.DIFFERENT);
        assertThat(comparison.changes()).containsExactly(new PackageComparison.Change("negative", 2, 2, false, true));

        var damaged = jobs.rebuild(id, version, key(), ACTOR);
        writeCandidate(runnerSettings.workRoot(), "-7\n");
        attempts.execute(damaged.job().id(), 1, () -> {});
        assertThat(jobs.get(id, damaged.job().id()).job().status()).isEqualTo(JobStatus.FAILED);
        assertThatThrownBy(() -> jobs.comparison(id, damaged.job().id()))
                .isInstanceOfSatisfying(
                        ProblemApiException.class, e -> assertThat(e.code()).isEqualTo("RESOURCE_STATE_CONFLICT"));
        assertThatThrownBy(() -> jobs.apply(id, damaged.job().id(), apply, ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class, e -> assertThat(e.code()).isEqualTo("RESOURCE_STATE_CONFLICT"));
    }

    private void assertCorruptedBaselineIsRejected(
            String id, long version, String packageJob, ObjectNode envelope, ObjectNode packageApply) throws Exception {
        // 普通 BUILD 仍以默认顺序冻结与发布，构造同一批文件的正常旧式任务。
        var plan = ((ObjectNode) envelope.get("authoring")).deepCopy();
        var language = (ObjectNode) plan.path("languages").get(0);
        language.remove("solutionPrefix");
        language.put("referenceSource", "reference");
        var request = json.createObjectNode().put("kind", "BUILD").put("rowVersion", version);
        request.set("input", plan);
        var oldJob = jobs.create(id, request, ACTOR).job().id();
        var sortedLines = data.get(id).manifest().files().stream()
                .sorted(java.util.Comparator.comparing(ManifestFile::name))
                .map(file -> file.sha256() + "  " + file.name() + "\n")
                .collect(java.util.stream.Collectors.joining());
        String sortedDigest = Sha256.hex(sortedLines);
        Path result = runnerSettings.workRoot().resolve("result.json");
        String original = Files.readString(result);
        Files.writeString(result, original.replace(DIGEST, sortedDigest));
        attempts.execute(oldJob, 1, () -> {});
        Files.writeString(result, original);
        assertThat(jobs.comparison(id, oldJob).status()).isEqualTo(ComparisonStatus.DIFFERENT);

        // 行版本、数据地址、清单指纹与文件长度都不变，模拟审核后的存储损坏。
        Path answer = Path.of(data.forJudging(id).location()).resolve("negative.out");
        Files.writeString(answer, "-6\n");
        var oldApply = packageApply.deepCopy().put("testDataDigest", sortedDigest);
        for (String job : List.of(packageJob, oldJob)) {
            assertThatThrownBy(() -> jobs.comparison(id, job))
                    .isInstanceOfSatisfying(
                            ProblemApiException.class, e -> assertThat(e.code()).isEqualTo("TEST_DATA_CHANGED"));
            assertThatThrownBy(() -> jobs.apply(id, job, job.equals(packageJob) ? packageApply : oldApply, ACTOR))
                    .isInstanceOfSatisfying(
                            ProblemApiException.class, e -> assertThat(e.code()).isEqualTo("TEST_DATA_CHANGED"));
        }
        Files.writeString(answer, "-5\n");
        assertThat(jobs.comparison(id, packageJob).status()).isEqualTo(ComparisonStatus.MATCH);
    }

    /** 替身进程只提供确定的执行回执。认领、私有工作目录、验收和持久化均走单体任务处理器。 */
    private void complete(String problemId, String jobId) {
        attempts.execute(jobId, 1, () -> {});
        var result = jobs.get(problemId, jobId);
        assertThat(result.job().status()).isEqualTo(JobStatus.SUCCEEDED);
        assertThat(result.job().stage()).isEqualTo(JobStage.COMPLETE);
        assertThat(result.buildResult().path("testDataDigest").asString()).isEqualTo(DIGEST);
    }

    private static String key() {
        return UUID.randomUUID().toString();
    }
}
