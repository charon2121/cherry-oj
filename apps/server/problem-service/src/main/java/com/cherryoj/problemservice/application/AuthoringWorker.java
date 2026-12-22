package com.cherryoj.problemservice.application;

import static com.cherryoj.contract.AuthoringLimits.*;

import com.cherryoj.contract.States.BuildStage;
import com.cherryoj.contract.States.BuildStatus;
import com.cherryoj.contract.States.JobError;
import com.cherryoj.contract.States.JobKind;
import com.cherryoj.contract.States.JobStage;
import com.cherryoj.contract.States.JobStatus;
import com.cherryoj.problemservice.application.AuthoringQueue.Outcome;
import com.cherryoj.problemservice.config.AuthoringProperties;
import com.cherryoj.problemservice.persistence.AuthoringMapper.Job;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Duration;
import java.util.Comparator;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Component
final class AuthoringWorker {
    private static final Logger LOG = LoggerFactory.getLogger(AuthoringWorker.class);

    private final AuthoringQueue queue;
    private final TestDataService testData;
    private final AuthoringProperties settings;
    private final OpenAiProblemProposal model;
    private final ObjectMapper json;

    AuthoringWorker(
            AuthoringQueue queue,
            TestDataService testData,
            AuthoringProperties settings,
            OpenAiProblemProposal model,
            ObjectMapper json) {
        this.queue = queue;
        this.testData = testData;
        this.settings = settings;
        this.model = model;
        this.json = json;
    }

    @Scheduled(fixedDelay = 500)
    void work() {
        if (!settings.buildEnabled() && !settings.modelEnabled()) return;
        var job = queue.claim();
        if (job == null) return;
        Outcome outcome;
        try {
            outcome = switch (job.kind()) {
                case PROPOSAL -> model.generate(job.inputJson(), () -> queue.running(job));
                case BUILD -> build(job);
            };
        } catch (InterruptedException interrupted) {
            outcome = Outcome.failure(JobError.AUTHORING_INTERRUPTED);
        } catch (IOException | RuntimeException error) {
            JobError code = job.kind() == JobKind.PROPOSAL
                    ? JobError.AUTHORING_MODEL_UNAVAILABLE
                    : JobError.AUTHORING_RUNNER_UNAVAILABLE;
            LOG.warn("authoring.worker.failed jobId={} attempt={} code={}", job.id(), job.attempt(), code);
            outcome = Outcome.failure(code);
        }
        queue.finish(job, outcome);
    }

    private Outcome build(Job job) throws IOException, InterruptedException {
        if (!settings.buildEnabled() || !Files.isExecutable(settings.binary()) || !queue.running(job)) {
            return Outcome.failure(JobError.AUTHORING_RUNNER_UNAVAILABLE);
        }
        var privateDirectory = PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------"));
        Files.createDirectories(settings.workRoot(), privateDirectory);
        Path workspace = Files.createTempDirectory(settings.workRoot(), "authoring-", privateDirectory);
        Process process = null;
        try {
            Path input = workspace.resolve("input.json");
            Path output = workspace.resolve("output");
            var frozen = json.readTree(job.inputJson());
            if (!PackageBuildEnvironment.matches(settings, frozen)) return environmentChanged();
            var runner = frozen.has("runner") ? frozen.get("runner") : frozen;
            // 私有快照里的原数据指纹和环境信息不进入执行器。
            Files.write(input, json.writeValueAsBytes(runner));
            var command = new ProcessBuilder(
                            settings.binary().toString(),
                            "-job",
                            input.toString(),
                            "-output",
                            output.toString(),
                            "-judge-url",
                            settings.judgeUrl().toString(),
                            "-toolchain-root",
                            settings.toolchainRoot().toString())
                    .directory(workspace.toFile())
                    .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                    .redirectError(ProcessBuilder.Redirect.DISCARD);
            command.environment().clear();
            process = command.start();
            long deadline =
                    System.nanoTime() + Duration.ofMinutes(10).plusSeconds(5).toNanos();
            while (!process.waitFor(500, TimeUnit.MILLISECONDS)) {
                if (!queue.running(job)) return Outcome.failure(JobError.AUTHORING_INTERRUPTED);
                if (System.nanoTime() >= deadline) return Outcome.failure(JobError.AUTHORING_TIMEOUT);
                readProgress(output, stage -> queue.progress(job, stage));
            }
            if (!PackageBuildEnvironment.matches(settings, frozen)) return environmentChanged();
            return result(job.problemId(), runner, output, process.exitValue());
        } finally {
            try {
                if (process != null && process.isAlive()) {
                    process.destroy();
                    if (!process.waitFor(2, TimeUnit.SECONDS))
                        process.destroyForcibly().waitFor();
                }
            } finally {
                cleanup(workspace);
            }
        }
    }

    private void readProgress(Path output, Consumer<JobStage> report) throws IOException {
        byte[] data = read(output.resolve("progress.json"), 1024);
        if (data == null) return;
        var progress = json.readTree(data);
        JobStage stage = buildStage(progress);
        if (AuthoringArtifact.integerEquals(progress.path("schemaVersion"), 1) && stage != null) report.accept(stage);
    }

    private static JobStage buildStage(JsonNode message) {
        String stage = message.path("stage").stringValue(null);
        return BuildStage.accepts(stage) ? JobStage.valueOf(stage) : null;
    }

    private static Outcome environmentChanged() {
        return new Outcome(
                JobStatus.FAILED,
                null,
                null,
                JobError.AUTHORING_RUNNER_UNAVAILABLE,
                "冻结方案对应的构建器或工具链已变更，请发起新的重建。",
                null);
    }

    private Outcome result(String problemId, JsonNode frozen, Path output, int exit) throws IOException {
        byte[] metadata = read(output.resolve("result.json"), MAX_RESULT_BYTES);
        if (metadata == null) return Outcome.failure(JobError.AUTHORING_RUNNER_UNAVAILABLE);
        var result = json.readTree(metadata);
        var report = read(output.resolve("report.txt"), MAX_REPORT_BYTES);
        JobStage stage = buildStage(result);
        if (!frozen.path("mode").equals(result.path("mode"))
                || !AuthoringArtifact.integerEquals(result.path("schemaVersion"), 1)
                || stage == null
                || !result.path("languages").isArray()
                || result.path("languages").size() > MAX_BUILD_LANGUAGES
                || report == null) {
            return Outcome.failure(JobError.AUTHORING_RUNNER_UNAVAILABLE);
        }
        String details = new String(report, StandardCharsets.UTF_8);
        String data = json.writeValueAsString(result);
        if (exit != 0 && BuildStatus.FAILED.name().equals(result.path("status").stringValue(null))) {
            return new Outcome(JobStatus.FAILED, stage, data, JobError.AUTHORING_BUILD_FAILED, details, null);
        }
        if (exit != 0) return Outcome.failure(JobError.AUTHORING_RUNNER_UNAVAILABLE);
        var artifact = AuthoringArtifact.from(frozen, result);
        byte[] archive = read(output.resolve("testdata.zip"), MAX_ARCHIVE_BYTES);
        if (archive == null || archive.length == 0) return Outcome.failure(JobError.AUTHORING_RUNNER_UNAVAILABLE);
        testData.inspectArtifact(
                problemId, new ByteArrayInputStream(archive), artifact, 0, (prepared, preview) -> null);
        return Outcome.success(data, details, archive);
    }

    private static byte[] read(Path path, int limit) throws IOException {
        if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) return null;
        try (var input = Files.newInputStream(path)) {
            byte[] data = input.readNBytes(limit + 1);
            if (data.length > limit) throw new IOException("Authoring artifact exceeds its limit");
            return data;
        }
    }

    private static void cleanup(Path directory) {
        try (var paths = Files.walk(directory)) {
            for (var path : paths.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(path);
        } catch (IOException failure) {
            LOG.warn("authoring.worker.cleanup_failed");
        }
    }
}
