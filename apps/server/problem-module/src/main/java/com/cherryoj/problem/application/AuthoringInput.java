package com.cherryoj.problem.application;

import static com.cherryoj.contract.AuthoringLimits.*;

import com.cherryoj.contract.States;
import com.cherryoj.contract.States.BuildMode;
import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.contract.States.Difficulty;
import com.cherryoj.contract.States.JobKind;
import com.cherryoj.error.FailureKind;
import com.cherryoj.problem.api.ProblemApiException;
import com.cherryoj.problem.domain.Sha256;
import com.cherryoj.problem.persistence.AdminProblemMapper;
import com.cherryoj.problem.persistence.AdminProblemRows.LanguageRow;
import com.cherryoj.problem.persistence.AdminProblemRows.ProblemRow;
import com.cherryoj.problem.storage.TestDataMetadata;
import com.cherryoj.text.Utf8;
import java.io.OutputStream;
import java.security.DigestOutputStream;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

@Component
final class AuthoringInput {
    static final Pattern GENERATOR_CASE_NAME = Pattern.compile("[a-z][a-z0-9-]{0,62}");

    record Language(LanguageRow row, String prefix) {}

    record Sample(int ordinal, String inputText, String expectedOutputText, String explanationMarkdown) {}

    record Snapshot(
            CodeMode codeMode,
            String statementDigest,
            String digest,
            List<Sample> samples,
            Map<String, Language> languages) {}

    record Frozen(JobKind kind, String snapshotDigest, String json) {
        String requestDigest() {
            return Sha256.hex(kind.name() + "\n" + snapshotDigest + "\n" + json);
        }
    }

    private final AdminProblemMapper problems;
    private final ObjectMapper json;

    AuthoringInput(AdminProblemMapper problems, ObjectMapper json) {
        this.problems = problems;
        this.json = json;
    }

    Snapshot snapshot(ProblemRow row) {
        var samples = problems.findSamples(row.id()).stream()
                .map(sample -> new Sample(
                        sample.ordinal(),
                        sample.inputText(),
                        sample.expectedOutputText(),
                        sample.explanationMarkdown()))
                .toList();
        var languages = new TreeMap<String, Language>();
        var configured = problems.findLanguages(row.id());
        // SQL 按语言编号一次加共享锁。TreeMap 保持原有快照顺序和指纹。
        var prefixes = problems.findCorePrefixes(row, configured, true);
        for (var item : configured) {
            var prefix = prefixes.get(item.languageId());
            languages.put(item.languageId(), new Language(item, prefix == null ? null : prefix.solutionPrefix()));
        }
        var statement = json.createObjectNode();
        statement.put("title", row.title());
        statement.put("statementMarkdown", row.statementMarkdown());
        statement.put("inputDescriptionMarkdown", row.inputDescriptionMarkdown());
        statement.put("outputDescriptionMarkdown", row.outputDescriptionMarkdown());
        statement.put("constraintsMarkdown", row.constraintsMarkdown());
        statement.put("hintMarkdown", row.hintMarkdown());
        statement.set("samples", json.valueToTree(samples));
        String statementDigest = Sha256.hex(json.writeValueAsString(statement));
        var state = json.createObjectNode();
        state.put("statementDigest", statementDigest);
        state.put("rowVersion", row.rowVersion());
        state.put("testDataLocation", row.testDataLocation());
        state.put("codeMode", row.codeMode().name());
        state.set("languages", json.valueToTree(languages));
        return new Snapshot(
                row.codeMode(),
                statementDigest,
                Sha256.hex(json.writeValueAsString(state)),
                samples,
                Map.copyOf(languages));
    }

    Frozen build(JsonNode request, Snapshot snapshot) {
        fields(request, "kind", "rowVersion", "input");
        var input = request.path("input");
        var plan = input.has("mode") ? generationInput(input, snapshot) : runnerInput(input, snapshot, false);
        return freeze(JobKind.BUILD, snapshot, plan);
    }

    Frozen proposal(JsonNode request, Snapshot snapshot, Function<String, JsonNode> previous) {
        fields(
                request,
                "kind",
                "rowVersion",
                "knowledgePoint",
                "difficulty",
                "goal",
                "basedOnProposalId",
                "revisionInstructions");
        var prompt = json.createObjectNode();
        prompt.put("knowledgePoint", requiredCharacters(request, "knowledgePoint", 160));
        var difficulty = parseEnum(Difficulty.class, requiredText(request, "difficulty", 12), "difficulty 无效。");
        prompt.put("difficulty", difficulty.name());
        prompt.put("goal", requiredCharacters(request, "goal", 4000));
        if (request.has("basedOnProposalId") != request.has("revisionInstructions")) {
            throw invalid("修订需同时指定原提案和修订指令。");
        }
        if (request.has("basedOnProposalId")) {
            String previousId = identifier(requiredText(request, "basedOnProposalId", 36));
            prompt.set("previousProposal", previous.apply(previousId));
            prompt.put("revisionInstructions", requiredCharacters(request, "revisionInstructions", 4000));
        }
        return freeze(JobKind.PROPOSAL, snapshot, prompt);
    }

    private Frozen freeze(JobKind kind, Snapshot snapshot, JsonNode payload) {
        String input = json.writeValueAsString(payload);
        if (!Utf8.fits(input, MAX_JOB_BYTES)) throw tooLarge();
        return new Frozen(kind, snapshot.digest(), input);
    }

    static <T extends Enum<T>> T parseEnum(Class<T> type, String value, String message) {
        try {
            return Enum.valueOf(type, value);
        } catch (IllegalArgumentException error) {
            throw invalid(message);
        }
    }

    JsonNode candidate(JsonNode candidate) {
        fields(
                candidate,
                "title",
                "statementMarkdown",
                "inputDescriptionMarkdown",
                "outputDescriptionMarkdown",
                "constraintsMarkdown",
                "samples",
                "languages",
                "input");
        requiredText(candidate, "title", 200);
        for (String field : List.of("statementMarkdown", "inputDescriptionMarkdown", "outputDescriptionMarkdown")) {
            requiredText(candidate, field, MAX_SOURCE_BYTES);
        }
        text(candidate, "constraintsMarkdown", MAX_SOURCE_BYTES);
        var samples = new java.util.ArrayList<Sample>();
        for (JsonNode sample : array(candidate, "samples", 1, MAX_BUILD_CASES)) {
            fields(sample, "ordinal", "input", "output", "explanationMarkdown");
            if (!sample.has("explanationMarkdown")) throw invalid("样例缺少 explanationMarkdown。");
            String explanation = sample.path("explanationMarkdown").isNull()
                    ? null
                    : text(sample, "explanationMarkdown", MAX_SOURCE_BYTES);
            int ordinal = (int) integer(sample, "ordinal", 1, 100);
            if (ordinal != samples.size() + 1) throw invalid("样例编号必须连续。");
            samples.add(new Sample(
                    ordinal,
                    text(sample, "input", MAX_TRIAL_BYTES),
                    requiredText(sample, "output", MAX_TRIAL_BYTES),
                    explanation));
        }
        var languages = new TreeMap<String, Language>();
        CodeMode mode = null;
        var offered = new LinkedHashMap<String, JsonNode>();
        for (var item : array(candidate, "languages", 1, MAX_BUILD_LANGUAGES)) {
            fields(item, "id", "starterCode", "judgeTemplate");
            String id = requiredText(item, "id", 32);
            if (!id.matches(States.LANGUAGE_ID_PATTERN) || offered.containsKey(id) || !item.has("judgeTemplate")) {
                throw invalid("提案语言配置无效。");
            }
            offered.put(id, item);
        }
        var platforms = problems.findLanguagePrefixes(List.copyOf(offered.keySet()), false);
        for (var entry : offered.entrySet()) {
            String id = entry.getKey();
            var item = entry.getValue();
            var platform = platforms.get(id);
            if (platform == null) throw invalid("提案语言未登记。");
            String driver =
                    item.path("judgeTemplate").isNull() ? null : requiredText(item, "judgeTemplate", MAX_SOURCE_BYTES);
            CodeMode next = driver == null ? CodeMode.ACM : CodeMode.CORE;
            if (mode != null && next != mode) throw invalid("提案语言的代码模式必须一致。");
            mode = next;
            languages.put(
                    id,
                    new Language(
                            new LanguageRow(
                                    id,
                                    platform.displayName(),
                                    languages.size(),
                                    text(item, "starterCode", MAX_SOURCE_BYTES),
                                    driver,
                                    null),
                            driver == null ? null : platform.solutionPrefix()));
        }
        runnerInput(candidate.path("input"), new Snapshot(mode, "0".repeat(64), "", samples, languages), false);
        return candidate;
    }

    private ObjectNode generationInput(JsonNode plan, Snapshot snapshot) {
        var mode = parseEnum(BuildMode.class, requiredText(plan, "mode", 32), "未知的生成模式。");
        String inputField = switch (mode) {
            case ANSWERS_ONLY -> {
                fields(plan, "mode", "languageId", "limits", "referenceSource", "cases");
                yield "input";
            }
            case GENERATE_CASES -> {
                fields(plan, "mode", "languageId", "limits", "referenceSource", "generatorSource", "cases");
                yield "generatorInput";
            }
        };
        String id = requiredText(plan, "languageId", 32);
        var language = snapshot.languages().get(id);
        if (language == null) throw invalid("题目未配置这门标程语言。");
        var runner = json.createObjectNode()
                .put("schemaVersion", 1)
                .put("statementDigest", snapshot.statementDigest())
                .put("mode", mode.name())
                .put("languageId", id);
        copyLimits(plan, runner);
        if (mode == BuildMode.GENERATE_CASES) {
            runner.put("generatorSource", requiredText(plan, "generatorSource", MAX_SOURCE_BYTES));
        }
        runner.set(
                "reference",
                program(
                        language,
                        requiredText(plan, "referenceSource", MAX_SOURCE_BYTES),
                        snapshot.codeMode() == CodeMode.CORE));
        var cases = runner.putArray("cases");
        var names = new HashSet<String>();
        for (var item : array(plan, "cases", 1, MAX_BUILD_CASES)) {
            fields(item, "name", inputField);
            String name = requiredText(item, "name", 124);
            if (!TestDataMetadata.NAME.matcher(name).matches() || !names.add(name)) {
                throw invalid("测试点名称无效或重复。");
            }
            cases.addObject().put("name", name).put(inputField, text(item, inputField, MAX_TRIAL_BYTES));
        }
        return runner;
    }

    private static void copyLimits(JsonNode item, ObjectNode target) {
        var limits = item.path("limits");
        fields(limits, "cpuNs", "clockNs", "memoryBytes");
        target.putObject("limits")
                .put("cpuNs", integer(limits, "cpuNs", 1, MAX_CPU_NS))
                .put("clockNs", integer(limits, "clockNs", 1, MAX_CLOCK_NS))
                .put("memoryBytes", integer(limits, "memoryBytes", 1, MAX_MEMORY_BYTES));
    }

    ObjectNode runnerInput(JsonNode plan, Snapshot snapshot, boolean packageOrder) {
        fields(plan, "generatorSource", "validatorSource", "oracleSource", "answerLanguageId", "cases", "languages");
        var runner = json.createObjectNode().put("schemaVersion", 1).put("statementDigest", snapshot.statementDigest());
        for (String name : List.of("generatorSource", "validatorSource", "oracleSource")) {
            runner.put(name, requiredText(plan, name, MAX_SOURCE_BYTES));
        }
        String answer = requiredText(plan, "answerLanguageId", 32);
        runner.put("answerLanguageId", answer);
        Map<String, ObjectNode> cases = packageOrder ? new LinkedHashMap<>() : new TreeMap<>();
        var samples = snapshot.samples().stream().collect(Collectors.toMap(Sample::ordinal, Function.identity()));
        var ordinals = new HashSet<Integer>();
        boolean hasOracle = false;
        for (JsonNode item : array(plan, "cases", 1, MAX_BUILD_CASES)) {
            fields(item, "name", "generatorInput", "oracle", "expectedOutput", "sampleOrdinal");
            String name = requiredText(item, "name", 63);
            if (!GENERATOR_CASE_NAME.matcher(name).matches()
                    || cases.containsKey(name)
                    || !item.path("oracle").isBoolean()) {
                throw invalid("测试点名字须唯一，且需明确是否使用独立解。");
            }
            boolean oracle = item.path("oracle").asBoolean();
            hasOracle |= oracle;
            var testcase = json.createObjectNode()
                    .put("name", name)
                    .put("generatorInput", text(item, "generatorInput", MAX_TRIAL_BYTES))
                    .put("oracle", oracle);
            String expected = item.has("expectedOutput") ? expectedOutput(item, packageOrder) : null;
            if (item.has("sampleOrdinal")) {
                int ordinal = (int) integer(item, "sampleOrdinal", 1, 100);
                var sample = samples.get(ordinal);
                if (sample == null || !ordinals.add(ordinal)) throw invalid("公开样例编号不存在或重复。");
                if (expected != null && !expected.equals(sample.expectedOutputText())) throw invalid("独立答案与公开样例输出不一致。");
                expected = sample.expectedOutputText();
                if (!packageOrder && expected.isBlank()) throw invalid("样例输出缺失。");
                if (!Utf8.fits(sample.inputText(), MAX_TRIAL_BYTES) || !Utf8.fits(expected, MAX_TRIAL_BYTES)) {
                    throw tooLarge();
                }
                testcase.put("sampleInput", sample.inputText());
            }
            if (expected != null) testcase.put("expectedOutput", expected);
            else if (!oracle) throw invalid("每个点都需要独立核对依据。");
            cases.put(name, testcase);
        }
        if (!hasOracle || samples.isEmpty() || ordinals.size() != samples.size()) {
            throw invalid("所有公开样例都须绑定测试点，至少一项须使用独立解核对。");
        }
        var caseList = runner.putArray("cases");
        cases.values().forEach(caseList::add);

        var configured = new TreeMap<String, ObjectNode>();
        for (JsonNode item : array(plan, "languages", 1, MAX_BUILD_LANGUAGES)) {
            fields(item, "languageId", "limits", "referenceSource", "wrongSolutions");
            String id = requiredText(item, "languageId", 32);
            var language = snapshot.languages().get(id);
            if (language == null || configured.containsKey(id)) throw invalid("作答语言未配置或重复。");
            String reference = requiredText(item, "referenceSource", MAX_SOURCE_BYTES);
            var target = json.createObjectNode().put("languageId", id);
            copyLimits(item, target);
            boolean core = snapshot.codeMode() == CodeMode.CORE;
            target.set("reference", program(language, reference, core));
            if (core)
                target.set("starter", program(language, source(language.row().starterCode(), "CORE 起始代码"), true));
            var wrong = target.putArray("wrongSolutions");
            for (JsonNode solution : array(item, "wrongSolutions", 1, MAX_WRONG_SOLUTIONS)) {
                fields(solution, "witnessCaseName", "source");
                String witness = requiredText(solution, "witnessCaseName", 63);
                if (!cases.containsKey(witness)) throw invalid("错误解的指定测试点不存在。");
                wrong.addObject()
                        .put("witnessCaseName", witness)
                        .set("program", program(language, requiredText(solution, "source", MAX_SOURCE_BYTES), core));
            }
            configured.put(id, target);
        }
        if (!configured.containsKey(answer)) throw invalid("答案语言必须在作答语言列表中。");
        var languageList = runner.putArray("languages");
        configured.values().forEach(languageList::add);
        return runner;
    }

    private static String expectedOutput(JsonNode item, boolean packageOrder) {
        return packageOrder
                ? text(item, "expectedOutput", MAX_TRIAL_BYTES)
                : requiredText(item, "expectedOutput", MAX_TRIAL_BYTES);
    }

    private ObjectNode program(Language language, String submission, boolean core) {
        var program = json.createObjectNode();
        if (!core) return program.put("source", submission);
        if (language.prefix() == null) throw invalid("缺少 CORE 语言前缀配置。");
        return program.put("source", source(language.row().judgeTemplate(), "CORE 驱动"))
                .put("solutionSource", source(language.prefix() + submission, "CORE 用户文件"));
    }

    static String identifier(String value) {
        try {
            if (UUID.fromString(value).toString().equalsIgnoreCase(value))
                return value.toLowerCase(java.util.Locale.ROOT);
        } catch (IllegalArgumentException ignored) {
            // 统一返回请求错误。
        }
        throw invalid("标识符格式无效。");
    }

    static void fields(JsonNode node, String... names) {
        if (!node.isObject() || !Set.of(names).containsAll(node.propertyNames())) throw invalid("请求包含未知字段或对象格式无效。");
    }

    private static Iterable<JsonNode> array(JsonNode node, String name, int min, int max) {
        var value = node.path(name);
        if (!value.isArray() || value.size() < min || value.size() > max) throw invalid(name + " 数量无效。");
        return value;
    }

    static long integer(JsonNode node, String name, long min, long max) {
        var value = node.path(name);
        if (!value.isIntegralNumber() || !value.canConvertToLong() || value.asLong() < min || value.asLong() > max) {
            throw invalid(name + " 数值无效。");
        }
        return value.asLong();
    }

    static String requiredCharacters(JsonNode node, String name, int limit) {
        var value = node.path(name).stringValue(null);
        if (value == null || value.isBlank() || !Utf8.fitsCodePoints(value, limit)) {
            throw invalid(name + " 须为 1–" + limit + " 个字符的非空白文本。");
        }
        return value;
    }

    static String requiredText(JsonNode node, String name, int limit) {
        String value = text(node, name, limit);
        if (value.isBlank()) throw invalid(name + " 不能为空。");
        return value;
    }

    private static String text(JsonNode node, String name, int limit) {
        var value = node.path(name).stringValue(null);
        if (value == null || !Utf8.fits(value, limit)) throw invalid(name + " 格式无效或超过大小上限。");
        return value;
    }

    private static String source(String value, String name) {
        if (value == null || value.isBlank() || !Utf8.fits(value, MAX_SOURCE_BYTES))
            throw invalid(name + " 缺失或超过大小上限。");
        return value;
    }

    static String digestJson(ObjectMapper json, JsonNode node) {
        var hash = Sha256.newDigest();
        json.writeValue(new DigestOutputStream(OutputStream.nullOutputStream(), hash), node);
        return HexFormat.of().formatHex(hash.digest());
    }

    static ProblemApiException invalid(String detail) {
        return new ProblemApiException(FailureKind.INVALID, "VALIDATION_FAILED", detail);
    }

    static ProblemApiException tooLarge() {
        return new ProblemApiException(FailureKind.TOO_LARGE, "PAYLOAD_TOO_LARGE", "出题输入超过大小上限。");
    }
}
