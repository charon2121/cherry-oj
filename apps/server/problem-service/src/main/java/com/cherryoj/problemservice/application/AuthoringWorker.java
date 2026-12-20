package com.cherryoj.problemservice.application;

import com.cherryoj.problemservice.application.AuthoringService.Outcome;
import com.cherryoj.problemservice.config.AuthoringProperties;
import com.cherryoj.problemservice.persistence.AuthoringMapper.Job;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Duration;
import java.util.Comparator;
import java.util.HashSet;
import java.util.Set;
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
    private static final Set<String> BUILD_STAGES =
            Set.of("INPUT", "GENERATOR", "VALIDATOR", "ANSWERS", "ORACLE", "LANGUAGES", "EXPORT");
    private static final int RESULT_BYTES = 64 << 10;
    private static final int REPORT_BYTES = 1 << 20;
    private static final int ARCHIVE_BYTES = 9 << 20;

    private final AuthoringService jobs;
    private final AuthoringProperties settings;
    private final OpenAiProblemProposal model;
    private final ObjectMapper json;

    AuthoringWorker(
            AuthoringService jobs, AuthoringProperties settings, OpenAiProblemProposal model, ObjectMapper json) {
        this.jobs = jobs;
        this.settings = settings;
        this.model = model;
        this.json = json;
    }

    @Scheduled(fixedDelay = 500)
    void work() {
        if (!settings.buildEnabled() && !settings.modelEnabled()) return;
        var job = jobs.claim();
        if (job == null) return;
        Outcome outcome;
        try {
            outcome = job.kind().equals("PROPOSAL")
                    ? model.generate(job.inputJson(), () -> jobs.running(job))
                    : build(job);
        } catch (InterruptedException interrupted) {
            outcome = Outcome.failure("AUTHORING_INTERRUPTED");
        } catch (IOException | RuntimeException error) {
            String code =
                    job.kind().equals("PROPOSAL") ? "AUTHORING_MODEL_UNAVAILABLE" : "AUTHORING_RUNNER_UNAVAILABLE";
            LOG.warn("authoring.worker.failed jobId={} attempt={} code={}", job.id(), job.attempt(), code);
            outcome = Outcome.failure(code);
        }
        jobs.finish(job, outcome);
    }

    private Outcome build(Job job) throws IOException, InterruptedException {
        if (!settings.buildEnabled() || !Files.isExecutable(settings.binary()) || !jobs.running(job)) {
            return Outcome.failure("AUTHORING_RUNNER_UNAVAILABLE");
        }
        var privateDirectory = PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------"));
        Files.createDirectories(settings.workRoot(), privateDirectory);
        Path workspace = Files.createTempDirectory(settings.workRoot(), "authoring-", privateDirectory);
        Process process = null;
        try {
            Path input = workspace.resolve("input.json");
            Path output = workspace.resolve("output");
            var frozen = json.readTree(job.inputJson());
            if (frozen.has("runner") && !environmentMatches(frozen)) return environmentChanged();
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
                if (!jobs.running(job)) return Outcome.failure("AUTHORING_INTERRUPTED");
                if (System.nanoTime() >= deadline) return Outcome.failure("AUTHORING_TIMEOUT");
                readProgress(output, stage -> jobs.progress(job, stage));
            }
            if (frozen.has("runner") && !environmentMatches(frozen)) return environmentChanged();
            return result(runner, output, process.exitValue());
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

    private void readProgress(Path output, Consumer<String> report) throws IOException {
        byte[] data = read(output.resolve("progress.json"), 1024);
        if (data == null) return;
        var progress = json.readTree(data);
        String stage = progress.path("stage").asString();
        if (progress.path("schemaVersion").asInt() == 1 && BUILD_STAGES.contains(stage)) report.accept(stage);
    }

    private static Outcome environmentChanged() {
        return new Outcome("FAILED", null, null, "AUTHORING_RUNNER_UNAVAILABLE", "冻结方案对应的构建器或工具链已变更，请发起新的重建。", null);
    }

    private boolean environmentMatches(JsonNode frozen) {
        return frozen.path("environmentDigest")
                .asString()
                .equals(PackageBuildEnvironment.fingerprint(settings, frozen.get("runner")));
    }

    private Outcome result(JsonNode frozen, Path output, int exit) throws IOException {
        byte[] metadata = read(output.resolve("result.json"), RESULT_BYTES);
        if (metadata == null) return Outcome.failure("AUTHORING_RUNNER_UNAVAILABLE");
        var result = json.readTree(metadata);
        var report = read(output.resolve("report.txt"), REPORT_BYTES);
        if (!frozen.path("mode").equals(result.path("mode"))
                || result.path("schemaVersion").asInt() != 1
                || !BUILD_STAGES.contains(result.path("stage").asString())
                || !result.path("languages").isArray()
                || result.path("languages").size() > 4
                || report == null) {
            return Outcome.failure("AUTHORING_RUNNER_UNAVAILABLE");
        }
        String details = new String(report, StandardCharsets.UTF_8);
        String data = json.writeValueAsString(result);
        if (exit != 0 && "FAILED".equals(result.path("status").asString())) {
            return new Outcome(
                    "FAILED", result.path("stage").asString(), data, "AUTHORING_BUILD_FAILED", details, null);
        }
        var digest = result.path("testDataDigest").asString();
        if (exit != 0
                || !"SUCCEEDED".equals(result.path("status").asString())
                || !"EXPORT".equals(result.path("stage").asString())
                || !digest.matches("[a-f0-9]{64}")
                || result.path("testcaseCount").asInt() != frozen.path("cases").size()
                || !languageResultsMatch(frozen, result.path("languages"))) {
            return Outcome.failure("AUTHORING_RUNNER_UNAVAILABLE");
        }
        byte[] archive = read(output.resolve("testdata.zip"), ARCHIVE_BYTES);
        if (archive == null || archive.length == 0) return Outcome.failure("AUTHORING_RUNNER_UNAVAILABLE");
        return new Outcome("SUCCEEDED", "COMPLETE", data, null, details, archive);
    }

    private static boolean languageResultsMatch(JsonNode frozen, JsonNode results) {
        if (frozen.has("mode")) {
            if (!AuthoringInput.ANSWERS_ONLY.equals(frozen.path("mode").stringValue(null)) || results.size() != 1)
                return false;
            var language = results.get(0);
            return frozen.path("languageId").equals(language.path("languageId"))
                    && "RAN".equals(language.path("verdict").asString())
                    && "NOT_RUN".equals(language.path("status").asString());
        }
        var expected = new HashSet<String>();
        frozen.path("languages")
                .forEach(item -> expected.add(item.path("languageId").asString()));
        for (var language : results) {
            if (!expected.remove(language.path("languageId").asString())
                    || !"AC".equals(language.path("verdict").asString())
                    || !"PASSED".equals(language.path("status").asString())) return false;
        }
        return expected.isEmpty();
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
