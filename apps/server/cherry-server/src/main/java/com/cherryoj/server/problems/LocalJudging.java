package com.cherryoj.server.problems;

import com.cherryoj.judgingservice.api.JudgingApiException;
import com.cherryoj.judgingservice.api.JudgingDtos;
import com.cherryoj.judgingservice.application.CalibrationService;
import com.cherryoj.judgingservice.application.JudgingReadinessService;
import com.cherryoj.problemservice.integration.judging.JudgingClient;
import com.cherryoj.problemservice.integration.judging.JudgingDtos.*;
import com.cherryoj.problemservice.integration.judging.JudgingFailures;
import com.cherryoj.submissionservice.application.SubmissionService;
import java.util.List;
import org.springframework.beans.factory.ObjectProvider;
import tools.jackson.databind.ObjectMapper;

/** 题目模块和限制模块都只持有自己的模型，转换留在应用装配层。 */
final class LocalJudging implements JudgingClient {
    private final JudgingReadinessService readiness;
    private final CalibrationService calibrations;
    private final ObjectMapper json;
    private final ObjectProvider<SubmissionService> submissions;

    LocalJudging(
            JudgingReadinessService readiness,
            CalibrationService calibrations,
            ObjectMapper json,
            ObjectProvider<SubmissionService> submissions) {
        this.submissions = submissions;
        this.readiness = readiness;
        this.calibrations = calibrations;
        this.json = json;
    }

    @Override
    public void prepareLimits(PrepareLimitsRequest r, String admin, String trace) {
        var request = new JudgingDtos.PrepareLimitsRequest(
                r.problemId(),
                r.limitSetId(),
                r.previousLimitSetId(),
                r.baseDigest(),
                r.testDataDigest(),
                r.testcaseCount(),
                r.maxTestcaseIoBytes(),
                r.languageIds(),
                r.calibrationIds());
        write(() -> calibrations.prepareLimits(request, admin, trace));
    }

    @Override
    public void setLimits(SetProblemLimitsRequest r, String set, String admin, String trace) {
        var request = new JudgingDtos.SetProblemLimitsRequest(
                r.problemId(),
                r.testcaseCount(),
                r.maxTestcaseIoBytes(),
                r.languageId(),
                r.kind(),
                r.cpuNs(),
                r.memoryBytes(),
                r.clockNs(),
                r.testDataDigest(),
                r.expectedCalibrationId());
        write(() -> calibrations.setLimits(request, admin, trace, set));
    }

    @Override
    public void revokeOverride(OverrideRemoval r, String set, String admin, String trace) {
        var request =
                new JudgingDtos.OverrideRemoval(r.problemId(), r.languageId(), r.calibrationId(), r.testDataDigest());
        write(() -> calibrations.revokeOverride(request, admin, trace, set));
    }

    private static void write(Runnable action) {
        try {
            action.run();
        } catch (JudgingApiException error) {
            throw JudgingFailures.from(error.status().value(), error.code());
        }
    }

    @Override
    public Calibration calibrate(CalibrationRequest r, String set, String admin, String trace) {
        var request = new JudgingDtos.CalibrationRequest(
                r.problemId(),
                r.languageId(),
                r.kind(),
                r.testDataLocation(),
                r.testDataDigest(),
                r.testcaseCount(),
                r.cpuNs(),
                r.memoryBytes(),
                r.clockNs(),
                r.referenceSource(),
                r.referenceSolutionSource(),
                r.solutionPrefixLineCount());
        try {
            var result = calibrations.calibrate(request, admin, trace, set);
            var b = result.benchmarkSummary();
            var summary = b == null
                    ? null
                    : new BenchmarkSummary(
                            b.sourceSha256(), b.verdict(), b.maxCpuNs(), b.maxMemoryBytes(), b.maxClockNs());
            return new Calibration(
                    result.id(),
                    result.problemId(),
                    result.languageId(),
                    result.kind(),
                    result.status(),
                    result.cpuNs(),
                    result.memoryBytes(),
                    result.clockNs(),
                    result.testDataDigest(),
                    summary,
                    result.errorMessage(),
                    result.createdAt(),
                    result.updatedAt(),
                    result.rowVersion());
        } catch (JudgingApiException error) {
            throw JudgingFailures.from(error.status().value(), error.code());
        }
    }

    @Override
    public LanguageLimitsList limits(
            String id, List<String> languages, String digest, long io, String set, String admin, String trace) {
        var result = readiness.limits(id, languages, digest, io, set);
        return new LanguageLimitsList(result.languages().stream()
                .map(r -> {
                    var p = r.previous();
                    var previous = p == null
                            ? null
                            : new PreviousLanguageLimits(p.kind(), p.method(), p.cpuNs(), p.memoryBytes(), p.clockNs());
                    return new LanguageLimits(
                            r.languageId(),
                            r.limitSource(),
                            r.cpuNs(),
                            r.memoryBytes(),
                            r.clockNs(),
                            r.calibrationId(),
                            r.cpuCapped(),
                            r.memoryCapped(),
                            r.unavailableReason(),
                            r.method(),
                            previous);
                })
                .toList());
    }

    @Override
    public Readiness readiness(
            String id, String language, String digest, long io, int count, String set, String admin, String trace) {
        return view(readiness.readiness(id, language, digest, count, io, set));
    }

    private JudgingDtos.AdminReadinessBatch batch(ProblemReadinessRequest r, String set) {
        return readiness.readinessBatch(
                new JudgingDtos.ProblemReadinessRequest(
                        r.problemId(), r.testDataDigest(), r.testcaseCount(), r.maxTestcaseIoBytes(), r.languageIds()),
                set);
    }

    @Override
    public AdminReadinessBatch adminReadinessBatch(ProblemReadinessRequest r, String set, String admin, String trace) {
        return new AdminReadinessBatch(batch(r, set).languages().stream()
                .map(l -> new AdminLanguageReadiness(l.languageId(), view(l.readiness())))
                .toList());
    }

    @Override
    public ProblemReadiness problemReadiness(ProblemReadinessRequest r, String set, String trace) {
        return new ProblemReadiness(batch(r, set).languages().stream()
                .map(l -> new ProblemLanguageReadiness(
                        l.languageId(), l.readiness().ready(), checks(l.readiness())))
                .toList());
    }

    private Readiness view(JudgingDtos.Readiness r) {
        var p = r.executionProfile();
        var profile = p == null
                ? null
                : new ResolvedLanguageLimits(
                        p.calibrationId(),
                        p.cpuNs(),
                        p.memoryBytes(),
                        p.clockNs(),
                        p.limitSource(),
                        p.limitDerivation() == null ? null : json.valueToTree(p.limitDerivation()),
                        p.calibratedAt());
        return new Readiness(r.ready(), checks(r), profile);
    }

    private List<ReadinessCheck> checks(JudgingDtos.Readiness r) {
        return r.checks().stream()
                .map(c -> new ReadinessCheck(c.code(), c.passed(), c.message()))
                .toList();
    }

    @Override
    public boolean testDataInUse(String id, String digest) {
        return submissions
                .getObject()
                .testDataUsage(List.of(id), List.of(digest))
                .inUse();
    }
}
