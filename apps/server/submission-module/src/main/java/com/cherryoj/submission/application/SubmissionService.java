package com.cherryoj.submission.application;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.JudgeVerdict;
import com.cherryoj.contract.ProblemTextLimits;
import com.cherryoj.contract.States;
import com.cherryoj.contract.judging.ExecutionProfile;
import com.cherryoj.contract.judging.JudgeInput;
import com.cherryoj.contract.judging.ProblemJudgeSnapshot;
import com.cherryoj.error.FailureKind;
import com.cherryoj.id.UuidV7;
import com.cherryoj.submission.api.SubmissionDtos.*;
import com.cherryoj.submission.api.SubmissionException;
import com.cherryoj.submission.integration.SubmissionPrerequisites;
import com.cherryoj.submission.persistence.SubmissionRecords;
import com.cherryoj.text.Utf8;
import java.time.*;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

@Service
public class SubmissionService {
    private static final Pattern TEST_DATA_DIGEST = Pattern.compile(States.TEST_DATA_DIGEST);
    private static final Pattern UUID_FORMAT = Pattern.compile("(?i)[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}");
    private final UuidV7 ids;
    private final SubmissionRecords store;
    private final SubmissionPrerequisites prerequisites;
    private final ObjectMapper json;
    private final TransactionTemplate transaction;
    private final boolean accepting, messaging;
    private final SubmissionDispatch dispatch;

    /** 仅返回分组计数，不装载提交明细、源码或账号。 */
    public java.util.Map<String, Long> recentOutcomes(Instant since, String problem) {
        return recentOutcomes(since, null, problem);
    }

    public java.util.Map<String, Long> recentOutcomes(Instant since, Instant before, String problem) {
        var counts = new java.util.LinkedHashMap<String, Long>();
        var end = before == null ? null : LocalDateTime.ofInstant(before, ZoneOffset.UTC);
        for (var row : store.outcomesSince(LocalDateTime.ofInstant(since, ZoneOffset.UTC), end, problem)) {
            var status = States.SubmissionStatus.valueOf(row.status());
            String key = status == States.SubmissionStatus.DONE
                    ? JudgeVerdict.valueOf(row.verdict()).name()
                    : status.name();
            counts.merge(key, row.total(), Long::sum);
        }
        return counts;
    }

    public SubmissionService(
            UuidV7 ids,
            SubmissionRecords store,
            SubmissionPrerequisites prerequisites,
            ObjectMapper json,
            PlatformTransactionManager manager,
            @Value("${cherry.submission.accepting:false}") boolean accepting,
            @Value("${cherry.tasks.enabled:false}") boolean messaging,
            SubmissionDispatch dispatch) {
        this.dispatch = dispatch;
        this.ids = ids;
        this.store = store;
        this.prerequisites = prerequisites;
        this.json = json;
        this.transaction = new TransactionTemplate(manager);
        this.accepting = accepting;
        this.messaging = messaging;
    }

    public Created create(String user, String key, Create request) {
        UUID.fromString(key);
        // 这里只认语言编号的格式；题目支不支持这门语言由 题目模块 在快照里回答。
        if (request.languageId() == null || !request.languageId().matches(States.LANGUAGE_ID_PATTERN))
            throw problem(FailureKind.INVALID, "UNSUPPORTED_LANGUAGE", "语言编号无效。");
        String userSource = request.source();
        if (userSource == null || userSource.isBlank())
            throw problem(FailureKind.MALFORMED, "INVALID_SOURCE", "请输入完整代码。");
        if (!Utf8.fits(userSource, ExecutionLimits.MAX_SOURCE_BYTES))
            throw problem(FailureKind.TOO_LARGE, "SOURCE_TOO_LARGE", "代码超过 256 KiB。");
        String digest = Utf8.sha256(json.writeValueAsString(request));
        var replay = replay(user, key, digest);
        if (replay != null) return replay;
        if (!accepting || !messaging) throw problem(FailureKind.UNAVAILABLE, "SUBMISSIONS_PAUSED", "正式提交暂时不可用。");
        ProblemJudgeSnapshot snapshot =
                prerequisites.resolveProblemJudgeSnapshot(request.problemId().toString(), request.languageId());
        validateProblemJudgeSnapshot(snapshot, request);
        ExecutionProfile executionProfile = prerequisites.resolveExecutionProfile(snapshot);
        validateExecutionProfile(executionProfile, snapshot);
        // 读模型与用来筛选、排序的 DATETIME(6) 保持同一精度。
        Instant now = Instant.now().truncatedTo(ChronoUnit.MICROS);
        String id = ids.next().toString(), event = ids.next().toString();
        var view = new View(
                id,
                snapshot.problemId(),
                snapshot.problemTitle(),
                request.languageId(),
                "PENDING",
                now,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null);
        // Submission 保存用户原文；JudgeInput 冻结实际送判的文件：CORE 是驱动文件 + 用户文件（前缀 + 用户代码）与前缀行数。
        JudgeSources judgeSources = JudgeSources.of(snapshot, userSource);
        String mainFileSource = judgeSources.mainFileSource();
        String solutionFileSource = judgeSources.solutionFileSource();
        var judgeInput = new JudgeInput(
                id,
                "2",
                snapshot.problemId(),
                request.languageId(),
                mainFileSource,
                Utf8.sha256(mainFileSource),
                solutionFileSource,
                solutionFileSource == null ? null : Utf8.sha256(solutionFileSource),
                judgeSources.solutionPrefixLineCount(),
                executionProfile.languageCalibrationId(),
                executionProfile.effectiveLimits(),
                executionProfile.limitSource(),
                executionProfile.limitDerivation(),
                now,
                executionProfile.testDataDigest());
        var guard = dispatch.guard(snapshot, executionProfile);
        try {
            return transaction.execute(status -> {
                guard.run();
                // 唯一键冲突会回滚整个事务；不能在这个事务里吞异常后继续提交半条事实。
                var time = LocalDateTime.ofInstant(now, ZoneOffset.UTC);
                store.put(id, user, snapshot.problemId(), json.writeValueAsString(view), userSource, time);
                store.putJudgeInput(id, json.writeValueAsString(judgeInput));
                store.putRequest(user, key, digest, id, time);
                dispatch.accept(event, judgeInput, executionProfile, traceId(), traceParent());
                return new Created(view, true);
            });
        } catch (DuplicateKeyException conflict) {
            var existing = replay(user, key, digest);
            if (existing != null) return existing;
            throw problem(FailureKind.CONFLICT, "SUBMISSION_CONFLICT", "提交请求发生冲突，请确认原请求。");
        }
    }

    private Created replay(String user, String key, String digest) {
        var request = store.request(user, key);
        if (request == null) return null;
        if (!request.requestDigest().equals(digest))
            throw problem(FailureKind.CONFLICT, "IDEMPOTENCY_CONFLICT", "该请求编号已用于不同的提交内容。");
        return new Created(get(user, request.submissionId()), false);
    }

    public View get(String user, String id) {
        var row = store.get(id);
        if (row == null || !row.userId().equals(user)) throw missing();
        return json.readValue(row.readModel(), View.class);
    }

    public View request(String user, String key) {
        var request = store.request(user, key);
        if (request == null) throw missing();
        return get(user, request.submissionId());
    }

    @org.springframework.transaction.annotation.Transactional(
            readOnly = true,
            isolation = org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public HistoryPage history(String user, HistoryQuery query) {
        String problemId = query.problemId();
        if (problemId == null
                ? !"ALL".equals(query.scope())
                : (query.scope() != null || !UUID_FORMAT.matcher(problemId).matches())) {
            throw invalidHistoryQuery();
        }
        int page = query.page();
        int size = query.size();
        String verdict = query.verdict();
        String q = query.q();
        if (page < 1
                || size < 1
                || size > ExecutionLimits.MAX_HISTORY_PAGE_SIZE
                || (q != null
                        && (q.isEmpty() || q.codePointCount(0, q.length()) > ProblemTextLimits.MAX_KEYWORD_CODE_POINTS))
                || (query.languageId() != null && !query.languageId().matches(States.LANGUAGE_ID_PATTERN))
                || (verdict != null && !JudgeVerdict.isFormal(verdict))) {
            throw invalidHistoryQuery();
        }
        var from = historyTime(query.createdFrom());
        var before = historyTime(query.createdBefore());
        if (from != null && before != null && !from.isBefore(before)) throw invalidHistoryQuery();
        var filter = new SubmissionRecords.HistoryFilter(
                problemId == null ? null : problemId.toLowerCase(Locale.ROOT),
                q,
                query.languageId(),
                microsecondCeiling(from),
                microsecondCeiling(before),
                verdict);
        long total = store.historyCount(user, filter);
        var items = store.history(user, filter, size, ((long) page - 1) * size).stream()
                .map(model -> json.readValue(model, View.class))
                .toList();
        return new HistoryPage(items, page, size, total, (int) Math.min(Integer.MAX_VALUE, (total + size - 1) / size));
    }

    private static LocalDateTime historyTime(String value) {
        if (value == null) return null;
        if (!value.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt][0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.][0-9]{1,9})?Z")) {
            throw invalidHistoryQuery();
        }
        try {
            return OffsetDateTime.parse(value).toLocalDateTime();
        } catch (DateTimeParseException e) {
            throw invalidHistoryQuery();
        }
    }

    private static LocalDateTime microsecondCeiling(LocalDateTime time) {
        if (time == null) return null;
        // 左闭右开区间的两个边界都向上取到下一微秒，避免 JDBC 四舍五入改变临界记录的归属。
        int remainder = time.getNano() % 1000;
        return remainder == 0 ? time : time.plusNanos(1000 - remainder);
    }

    private static SubmissionException invalidHistoryQuery() {
        return problem(FailureKind.MALFORMED, "INVALID_HISTORY_QUERY", "提交记录查询条件不合法。");
    }

    public Progress progress(String user, List<String> ids) {
        if (ids == null || ids.isEmpty() || ids.size() > 100) throw invalidProgressQuery();
        var problems = new LinkedHashSet<String>();
        for (String value : ids) {
            if (value == null
                    || !UUID_FORMAT.matcher(value).matches()
                    || !problems.add(value.toLowerCase(Locale.ROOT))) {
                throw invalidProgressQuery();
            }
        }
        var statuses = new HashMap<String, String>();
        for (var row : store.progress(user, problems)) {
            statuses.put(row.problemId(), row.solved() ? "SOLVED" : "ATTEMPTED");
        }
        return new Progress(problems.stream()
                .map(id -> new ProblemProgress(UUID.fromString(id), statuses.getOrDefault(id, "UNATTEMPTED")))
                .toList());
    }

    private static SubmissionException invalidProgressQuery() {
        return problem(FailureKind.MALFORMED, "INVALID_PROGRESS_QUERY", "请提供 1 到 100 个不同的题目 ID。");
    }

    public SubmissionSource source(String user, String id) {
        var row = store.source(user, id);
        if (row == null) throw missing();
        var view = json.readValue(row.readModel(), View.class);
        return new SubmissionSource(row.id(), row.problemId(), view.languageId(), row.source());
    }

    public boolean testDataInUse(String problemId, String digest) {
        if (problemId == null || !UUID_FORMAT.matcher(problemId).matches() || !validDigest(digest)) {
            throw problem(FailureKind.MALFORMED, "INVALID_SUBMISSION_REQUEST", "题目编号或测试数据指纹不合法。");
        }
        return store.hasUnfinishedInput(UUID.fromString(problemId).toString(), digest);
    }

    public JudgeInput getJudgeInput(String submissionId) {
        String judgeInputJson = store.getJudgeInputJson(submissionId);
        if (judgeInputJson == null) throw missing();
        var input = json.readValue(judgeInputJson, JudgeInput.class);
        if (input == null || !validDigest(input.testDataDigest())) {
            throw new IllegalStateException("冻结的测试数据指纹无效。");
        }
        return input;
    }

    private static boolean validDigest(String digest) {
        return digest != null && TEST_DATA_DIGEST.matcher(digest).matches();
    }

    private static void validateProblemJudgeSnapshot(ProblemJudgeSnapshot snapshot, Create request) {
        if (snapshot == null
                || !request.problemId().toString().equals(snapshot.problemId())
                || !request.languageId().equals(snapshot.languageId())
                || !JudgeSources.consistent(snapshot)
                || snapshot.problemTitle() == null) throw invalidJudgePrerequisite();
    }

    private static void validateExecutionProfile(ExecutionProfile executionProfile, ProblemJudgeSnapshot snapshot) {
        if (executionProfile == null
                || !snapshot.problemId().equals(executionProfile.problemId())
                || !snapshot.languageId().equals(executionProfile.languageId())
                || executionProfile.languageCalibrationId() == null
                || !validDigest(executionProfile.testDataDigest())
                || executionProfile.effectiveLimits() == null
                || !executionProfile.validLimitSource(UUID_FORMAT)) throw invalidJudgePrerequisite();
        var limits = executionProfile.effectiveLimits();
        if (executionProfile.executionBudgetNs() <= 0
                || executionProfile.executionBudgetNs() > ExecutionProfile.MAX_EXECUTION_BUDGET_NS
                || !limits.positive()) throw invalidJudgePrerequisite();
        try {
            UUID.fromString(executionProfile.languageCalibrationId());
        } catch (IllegalArgumentException error) {
            throw invalidJudgePrerequisite();
        }
    }

    private static SubmissionException invalidJudgePrerequisite() {
        return problem(FailureKind.UNAVAILABLE, "INVALID_JUDGE_SNAPSHOT", "当前题目暂时无法判题。");
    }

    private static SubmissionException missing() {
        return problem(FailureKind.NOT_FOUND, "SUBMISSION_NOT_FOUND", "记录不存在或无权查看。");
    }

    public static SubmissionException problem(FailureKind kind, String code, String message) {
        return new SubmissionException(kind, code, message);
    }

    private static String traceParent() {
        String trace = org.slf4j.MDC.get("traceId"), span = org.slf4j.MDC.get("spanId");
        return trace != null
                        && trace.matches("[a-f0-9]{32}")
                        && !trace.equals("0".repeat(32))
                        && span != null
                        && span.matches("[a-f0-9]{16}")
                        && !span.equals("0".repeat(16))
                ? "00-" + trace + "-" + span + "-01"
                : null;
    }

    private static String traceId() {
        String trace = org.slf4j.MDC.get("traceId");
        return trace != null && trace.matches("[a-f0-9]{32}")
                ? trace
                : UUID.randomUUID().toString().replace("-", "");
    }
}
