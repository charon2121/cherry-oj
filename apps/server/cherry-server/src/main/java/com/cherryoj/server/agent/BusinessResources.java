package com.cherryoj.server.agent;

import static com.cherryoj.agent.AgentException.*;

import com.cherryoj.agent.EnvironmentResources;
import com.cherryoj.agent.Tools;
import com.cherryoj.agent.Tools.Scope;
import com.cherryoj.contract.States;
import com.cherryoj.contract.States.*;
import com.cherryoj.judging.api.JudgeNodeDtos.NodeStatus;
import com.cherryoj.judging.application.JudgeNodeRouter;
import com.cherryoj.judging.application.JudgeNodeRouter.Workload;
import com.cherryoj.problem.application.AuthoringService.JobSummary;
import com.cherryoj.problem.application.ProblemCalibrationService;
import com.cherryoj.problem.application.TestDataService;
import com.cherryoj.problem.application.VerificationService;
import com.cherryoj.problem.storage.TestDataMetadata;
import com.cherryoj.text.Utf8;
import java.time.*;
import java.util.*;
import java.util.function.Predicate;
import java.util.stream.IntStream;
import java.util.stream.Stream;
import org.springframework.beans.factory.ObjectProvider;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** 每个入口先复核原工具权限。比较和关系只使用已脱敏的字段，不把领域对象交给模型。 */
record BusinessResources(
        ProblemTools problems,
        ProblemLanguageTools languages,
        ProblemCalibrationService limits,
        TestDataService data,
        VerificationService verification,
        OperationsTools operations,
        JudgeNodeRouter router,
        ObjectProvider<Tools> tools,
        ObjectMapper json)
        implements EnvironmentResources {
    private static final Set<String> HISTORY = Set.of("BUILD", "VERIFICATION_REPORT", "SUBMISSION_STATS");

    @Override
    public boolean canInvestigate(String method, String problemId, Predicate<String> allowed) {
        if (problemId == null || !problemId.matches(States.UUID_PATTERN)) return false;
        // 题号是此时唯一确定的定位条件。不能假设还有第二个可比较对象或已知的作业编号。
        return switch (method) {
            case "resource_inspect", "resource_relations" ->
                allowed.test(permission("PROBLEM", problemId))
                        || allowed.test(permission("SUBMISSION_STATS", problemId));
            case "resource_list" ->
                Stream.of(
                                "LIMIT",
                                "TEST_DATA",
                                "BUILD",
                                "VERIFICATION_PROGRAM",
                                "VERIFICATION_REPORT",
                                "SUBMISSION_STATS")
                        .anyMatch(type -> allowed.test(permission(type, problemId)));
            case "environment_changes" -> HISTORY.stream().anyMatch(type -> allowed.test(permission(type, problemId)));
            default -> false;
        };
    }

    @Override
    public Page read(Scope scope, Query q) {
        check(scope, q.method());
        boolean listing = q.method().equals("resource_list");
        boolean changes = q.method().equals("environment_changes");
        boolean compare = q.method().equals("resource_compare");
        if (q.problemId() != null) uuid(q.problemId());
        if (compare != (q.compareId() != null)) throw invalid("比较时须同时给出 id 和 compareId。");
        if (compare && (q.id() == null || q.id().equals(q.compareId()))) throw invalid("请选择两个不同的资源。");
        boolean compareStats = compare && q.type().equals("SUBMISSION_STATS");
        if (compareStats && q.problemId() != null && !q.id().equals(q.problemId()))
            throw invalid("统计比较的第一道题应与 problemId 一致。");
        if (changes && !HISTORY.contains(q.type())) throw invalid("此资源无历史记录。");
        if (q.query() != null
                && !(q.type().equals("PROBLEM") && listing || q.type().equals("SUBMISSION_STATS")))
            throw invalid("请按编号定位资源，移除 query。");
        String permission = permission(q.type(), compareStats ? q.id() : q.problemId());
        if (listing && q.type().equals("PROBLEM")) {
            check(scope, "problem_search");
            if ("PRIVATE".equals(q.query())) check(scope, permission);
        } else check(scope, permission);

        long version = switch (q.type()) {
            case "BUILD", "VERIFICATION_PROGRAM", "VERIFICATION_REPORT" ->
                operations.authoring().draftVersion(uuid(q.problemId()));
            case "TEST_DATA", "LIMIT" -> {
                uuid(q.problemId());
                yield 0;
            }
            case "SUBMISSION_STATS" -> 0;
            default -> {
                if (q.problemId() != null) throw invalid("请用 id 定位此类资源。");
                yield 0;
            }
        };

        List<? extends JsonNode> rows;
        if (compareStats) {
            if (q.offset() != 0) throw invalid("比较从 0 开始。");
            rows = statistics(q);
        } else if (listing || changes) {
            if (q.id() != null) throw invalid("列表无需指定编号。");
            rows = list(scope, q, version);
        } else {
            if (q.id() == null) throw invalid("请先从列表中选取 id。");
            if (q.offset() != 0 && !q.method().equals("resource_relations")) throw invalid("详情和比较从 0 开始。");
            var item = inspect(scope, q, q.id(), version);
            rows = switch (q.method()) {
                case "resource_inspect" -> List.of(item);
                case "resource_compare" -> List.of(difference(item, inspect(scope, q, q.compareId(), version)));
                case "resource_relations" -> relations(scope, q, item);
                default -> throw invalid("资源读取方式无效。");
            };
        }
        List<JsonNode> items =
                rows.stream().limit(q.limit()).map(JsonNode.class::cast).toList();
        String source = switch (q.type()) {
            case "SUBMISSION_STATS" -> "submission";
            case "NODE" -> "judging";
            case "QUEUE" -> "judging+problem+agent";
            case "LANGUAGE", "LIMIT" -> "problem+judging";
            default -> "problem";
        };
        boolean stale = items.stream().anyMatch(item -> item.path("stale").asBoolean(false));
        return new Page(source, Utf8.sha256(json.writeValueAsString(items)), stale, items, rows.size() > q.limit());
    }

    private static String uuid(String id) {
        if (id == null || !id.matches(States.UUID_PATTERN)) throw invalid("需要有效的 UUID，请核对资源编号与题目编号。");
        return id;
    }

    private static String permission(String type, String problemId) {
        return switch (type) {
            case "PROBLEM" -> "problem_read";
            case "LANGUAGE" -> "language_list";
            case "LIMIT" -> "problem_limits";
            case "TEST_DATA" -> "testdata_list";
            case "BUILD" -> "authoring_result";
            case "VERIFICATION_PROGRAM", "VERIFICATION_REPORT" -> "testdata_verify";
            case "NODE" -> "judge_nodes";
            case "QUEUE" -> "task_overview";
            case "SUBMISSION_STATS" -> problemId == null ? "submission_statistics" : "problem_statistics";
            default -> throw invalid("未知的业务资源。");
        };
    }

    private boolean allowed(Scope scope, String tool) {
        return tools.getObject().allowed(scope.bot(), tool);
    }

    private void check(Scope scope, String tool) {
        if (!allowed(scope, tool)) throw invalid("需要已授权且在当前环境可用的工具 " + tool + "。");
    }

    private List<ObjectNode> list(Scope scope, Query q, long version) {
        int limit = q.limit() + 1;
        String problem = q.problemId();
        return switch (q.type()) {
            case "PROBLEM" -> {
                Visibility visibility = "PRIVATE".equals(q.query()) ? Visibility.PRIVATE : Visibility.PUBLIC;
                String keyword = visibility == Visibility.PRIVATE || "PUBLIC".equals(q.query()) ? null : q.query();
                yield problems.admin().activeDirectory(visibility, keyword, q.offset(), limit).stream()
                        .map(row -> {
                            var item = json.createObjectNode()
                                    .put("id", row.id())
                                    .put("visibility", row.visibility().name())
                                    .put("status", row.status().name())
                                    .put("rowVersion", row.rowVersion())
                                    .put(
                                            "updatedAt",
                                            row.updatedAt()
                                                    .toInstant(ZoneOffset.UTC)
                                                    .toString());
                            if (row.visibility() == Visibility.PUBLIC)
                                item.put("title", row.title()).put("slug", row.slug());
                            if (allowed(scope, "problem_read")) item.put("hasTestData", row.hasTestData());
                            return item;
                        })
                        .toList();
            }
            case "BUILD" ->
                operations.authoring().builds(problem, q.offset(), limit).stream()
                        .map(row -> build(problem, row, version))
                        .toList();
            case "VERIFICATION_REPORT" ->
                verification.overview(problem, q.offset(), limit).runs().stream()
                        .map(row -> run(scope, problem, row))
                        .toList();
            case "SUBMISSION_STATS" -> statistics(q).stream().skip(q.offset()).toList();
            default -> directory(scope, q).skip(q.offset()).limit(limit).toList();
        };
    }

    private ObjectNode inspect(Scope scope, Query q, String id, long version) {
        var problem = q.problemId();
        return switch (q.type()) {
            case "PROBLEM" ->
                problems.overview(problems.admin().getProblem(uuid(id))).put("id", id);
            case "BUILD" -> {
                var detail = operations.authoring().get(problem, uuid(id));
                if (detail.job().kind() != JobKind.BUILD) throw missing();
                var item = build(problem, detail.job(), version);
                if (detail.errorCode() != null)
                    item.put("error", detail.errorCode().name());
                if (detail.job().status() == JobStatus.SUCCEEDED && detail.buildResult() != null) {
                    var result = detail.buildResult();
                    var digest = result.path("testDataDigest").stringValue("");
                    if (TestDataMetadata.validDigest(digest)) item.put("testDataDigest", digest);
                    item.put("testcaseCount", result.path("testcaseCount").asInt(0));
                }
                yield item;
            }
            case "VERIFICATION_REPORT" -> {
                var report = verification.report(problem, uuid(id));
                var item = run(scope, problem, report.run());
                var proof = DataVerificationTools.safe(report);
                item.set("verdictCounts", json.valueToTree(proof.coverage().verdictCounts()));
                if (!proof.failedOrdinals().isEmpty())
                    item.set("failedOrdinals", json.valueToTree(proof.failedOrdinals()));
                yield item;
            }
            default -> {
                var rows = q.type().equals("SUBMISSION_STATS") ? statistics(q).stream() : directory(scope, q);
                var item = rows.filter(r -> id.equals(r.path("id").stringValue(null)))
                        .findFirst()
                        .orElseThrow(() -> missing());
                if (q.type().equals("LANGUAGE") && allowed(scope, "judge_nodes")) {
                    item.put("formalDispatchable", router.canDispatch(id, Workload.FORMAL))
                            .put("trialDispatchable", router.canDispatch(id, Workload.TRIAL));
                }
                yield item;
            }
        };
    }

    private Stream<ObjectNode> directory(Scope scope, Query q) {
        String problem = q.problemId();
        return switch (q.type()) {
            case "LANGUAGE" -> languages.directory().stream().map(row -> (ObjectNode) json.valueToTree(row));
            case "LIMIT" ->
                limits.limits(problem, scope.owner()).languages().stream()
                        .map(row -> json.createObjectNode()
                                .put("id", row.languageId())
                                .put("problemId", problem)
                                .put("source", row.limitSource())
                                .put("method", row.method())
                                .put("cpuNs", row.cpuNs())
                                .put("memoryBytes", row.memoryBytes())
                                .put("clockNs", row.clockNs())
                                .put("cpuCapped", row.cpuCapped())
                                .put("memoryCapped", row.memoryCapped())
                                .put("unavailableReason", row.unavailableReason()));
            case "TEST_DATA" -> {
                var draft = data.draftCases(problem);
                var names = draft.names();
                yield IntStream.range(0, names.size())
                        .mapToObj(index -> json.createObjectNode()
                                .put("problemId", problem)
                                .put("id", names.get(index))
                                .put("ordinal", index + 1)
                                .put("testcaseCount", names.size())
                                .put("testDataDigest", draft.digest()));
            }
            case "VERIFICATION_PROGRAM" ->
                verification.savedPrograms(problem).stream()
                        .map(row -> json.createObjectNode()
                                .put("id", row.kind().name())
                                .put("problemId", problem)
                                .put("version", row.version())
                                .put("updatedAt", row.updatedAt().toString()));
            case "NODE" ->
                nodes().stream().map(row -> {
                    var item = json.createObjectNode()
                            .put("id", row.nodeId())
                            .put("online", row.online())
                            .put("lastSeenAt", row.lastSeenAt().toString());
                    item.set("languages", json.valueToTree(row.languages()));
                    return item;
                });
            case "QUEUE" -> {
                var judge = operations.judge().getIfAvailable();
                var item = json.createObjectNode().put("id", "queue").put("judgeEnabled", judge != null);
                if (judge != null) item.set("judge", json.valueToTree(judge.backlog()));
                item.set("authoring", json.valueToTree(operations.authoring().backlog()));
                yield Stream.of(item);
            }
            default -> throw invalid("未知的业务资源。");
        };
    }

    private List<NodeStatus> nodes() {
        var registry = operations.nodes().getIfAvailable();
        if (registry == null) throw invalid("未启用节点注册。");
        return registry.status().items();
    }

    private ObjectNode build(String problem, JobSummary row, long version) {
        var item = json.createObjectNode()
                .put("id", row.id())
                .put("problemId", problem)
                .put("status", row.status().name())
                .put("stage", row.stage().name())
                .put("attempt", row.attempt())
                .put("rowVersion", row.rowVersion())
                .put("createdAt", row.createdAt().toString())
                .put("updatedAt", row.updatedAt().toString())
                .put("stale", row.rowVersion() != version || row.appliedAt() != null);
        if (row.mode() != null) item.put("mode", BuildMode.valueOf(row.mode()).name());
        if (row.appliedAt() != null) item.put("appliedAt", row.appliedAt().toString());
        return item;
    }

    private ObjectNode run(Scope scope, String problem, VerificationService.Run row) {
        var item = json.createObjectNode()
                .put("id", row.id())
                .put("problemId", problem)
                .put("kind", row.kind().name())
                .put("version", row.version())
                .put("target", row.target().name())
                .put("status", row.status().name())
                .put("stale", row.stale())
                .put("createdAt", row.createdAt().toString());
        item.set("counts", json.valueToTree(row.counts()));
        if (row.target() == VerificationTarget.CANDIDATE && allowed(scope, "authoring_result"))
            item.put("candidateJobId", row.candidateJobId()).put("testDataDigest", row.testDataDigest());
        if (row.target() == VerificationTarget.CURRENT
                && (allowed(scope, "testdata_list") || allowed(scope, "problem_read")))
            item.put("testDataDigest", row.testDataDigest());
        return item;
    }

    private List<ObjectNode> statistics(Query q) {
        Duration window = switch (Objects.requireNonNullElse(q.query(), "24h")) {
            case "1h" -> Duration.ofHours(1);
            case "24h" -> Duration.ofDays(1);
            case "7d" -> Duration.ofDays(7);
            default -> throw invalid("统计窗口支持 1h、24h、7d。");
        };
        var now = operations.clock().instant();
        var start = now.minus(window);
        if (q.method().equals("resource_compare"))
            return List.of(difference(window(uuid(q.id()), start, now), window(uuid(q.compareId()), start, now)));
        var current = window(q.problemId(), start, now);
        if (!q.method().equals("environment_changes")) return List.of(current);
        return List.of(current, window(q.problemId(), start.minus(window), start));
    }

    private ObjectNode window(String problem, Instant since, Instant before) {
        var counts = operations.submissions().recentOutcomes(since, before, problem);
        var item = json.createObjectNode()
                .put("id", Objects.requireNonNullElse(problem, "global"))
                .put("since", since.toString())
                .put("before", before.toString())
                .put(
                        "total",
                        counts.values().stream().mapToLong(Long::longValue).sum());
        item.set("outcomes", json.valueToTree(counts));
        return item;
    }

    private ObjectNode difference(ObjectNode left, ObjectNode right) {
        var result = json.createObjectNode()
                .put("id", left.required("id").asString())
                .put("compareId", right.required("id").asString())
                .put(
                        "stale",
                        left.path("stale").asBoolean(false)
                                || right.path("stale").asBoolean(false));
        var fields = new TreeSet<>(left.propertyNames());
        fields.addAll(right.propertyNames());
        fields.remove("id");
        var changed = result.putArray("changedFields");
        for (var key : fields) if (!left.path(key).equals(right.path(key))) changed.add(key);
        result.set("left", left);
        result.set("right", right);
        return result;
    }

    private List<ObjectNode> relations(Scope scope, Query q, ObjectNode item) {
        var links = new ArrayList<ObjectNode>();
        var problem = q.problemId();
        if (q.type().equals("PROBLEM")) {
            problem = q.id();
            link(scope, links, "LIMIT", problem, null);
            link(scope, links, "SUBMISSION_STATS", problem, problem);
            if (item.path("status").asString().equals("ACTIVE")
                    && item.path("visibility").asString().equals("PRIVATE")) {
                for (String type : List.of("TEST_DATA", "BUILD", "VERIFICATION_PROGRAM", "VERIFICATION_REPORT"))
                    link(scope, links, type, problem, null);
            }
        } else if (problem != null) {
            link(scope, links, "PROBLEM", null, problem);
            if (q.type().equals("LIMIT")) link(scope, links, "LANGUAGE", null, q.id());
            if (q.type().equals("VERIFICATION_REPORT")) {
                if (item.has("candidateJobId"))
                    link(
                            scope,
                            links,
                            "BUILD",
                            problem,
                            item.required("candidateJobId").asString());
                if (item.hasNonNull("version"))
                    link(
                            scope,
                            links,
                            "VERIFICATION_PROGRAM",
                            problem,
                            item.required("kind").asString());
            }
        }
        if (q.type().equals("LANGUAGE") && allowed(scope, "judge_nodes")) {
            for (var node : nodes())
                if (node.languages().contains(q.id())) link(scope, links, "NODE", null, node.nodeId());
        }
        for (var language : item.path("languages")) link(scope, links, "LANGUAGE", null, language.asString());
        return links.stream().skip(q.offset()).limit(q.limit() + 1).toList();
    }

    private void link(Scope scope, List<ObjectNode> links, String type, String problem, String id) {
        if (!allowed(scope, permission(type, problem))) return;
        links.add(json.createObjectNode()
                .put("type", type)
                .put("problemId", problem)
                .put("id", id));
    }
}
