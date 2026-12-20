package com.cherryoj.problemservice.application;

import static com.cherryoj.contract.AuthoringLimits.*;
import static com.cherryoj.problemservice.application.AuthoringInput.*;

import com.cherryoj.problemservice.api.AdminProblemDtos.CodeMode;
import com.cherryoj.problemservice.persistence.AdminProblemRows.LanguageRow;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** 将题目资产投影为执行器唯一可读的冻结输入。测试文件和正式标定建议不参与生成。 */
final class PackageBuildInput {
    private PackageBuildInput() {}

    static ObjectNode runner(JsonNode materials, AuthoringInput inputs, ObjectMapper json) {
        var problem = materials.path("problem");
        var authoring = materials.path("authoring");
        var issues = warnings(problem, authoring);
        if (!issues.isEmpty()) throw invalid(String.join(" ", issues));

        var configured = languageMaterials(problem);
        Map<String, Language> languages = new HashMap<>();
        List<Sample> samples = new ArrayList<>();
        for (var sample : problem.path("samples")) {
            samples.add(new Sample(
                    sample.path("ordinal").asInt(),
                    sample.path("input").asString(),
                    sample.path("output").asString(),
                    sample.path("explanationMarkdown").stringValue(null)));
        }
        var plan = ((ObjectNode) authoring).deepCopy();
        plan.remove("toolchainDigests");
        for (var item : plan.path("languages")) {
            var configuration = (ObjectNode) item;
            String id = item.path("languageId").asString();
            var material = configured.get(id);
            var row = new LanguageRow(
                    id,
                    id,
                    languages.size(),
                    material.path("starterCode").asString(),
                    material.path("judgeTemplate").stringValue(null),
                    null);
            languages.put(id, new Language(row, item.path("solutionPrefix").stringValue(null)));
            configuration.remove("solutionPrefix");
            configuration.set("referenceSource", material.path("referenceSource"));
        }
        var snapshot = new Snapshot(
                CodeMode.valueOf(problem.path("codeMode").asString()),
                digestJson(json, problem),
                "",
                samples,
                languages);
        return inputs.runnerInput(plan, snapshot, true);
    }

    static List<String> warnings(JsonNode problem, JsonNode authoring) {
        if (authoring == null || !authoring.isObject()) return List.of("尚未保存生成方案。");
        var issues = new ArrayList<String>();
        for (String field : List.of("generatorSource", "validatorSource", "oracleSource", "answerLanguageId")) {
            if (!authoring.path(field).isString()) issues.add("生成方案缺少 " + field + "。");
        }
        JsonNode cases = authoring.path("cases");
        if (cases.isEmpty()) issues.add("至少需要一个生成点。");
        if (cases.size() > MAX_BUILD_CASES) issues.add("当前构建器最多支持 " + MAX_BUILD_CASES + " 个生成点。");
        JsonNode samples = problem.path("samples");
        var bound = new HashSet<Integer>();
        var names = new HashSet<String>();
        boolean hasOracle = false;
        for (var item : cases) {
            String name = item.path("name").asString();
            names.add(name);
            if (!name.matches("[a-z][a-z0-9-]{0,62}")) issues.add("当前构建器不支持测试点名「" + name + "」。");
            boolean oracle = item.path("oracle").asBoolean();
            hasOracle |= oracle;
            if (!oracle && !item.has("expectedOutput") && !item.has("sampleOrdinal")) {
                issues.add("测试点「" + name + "」缺少独立核对依据。");
            }
            if (item.has("expectedOutput"))
                checkAnswer(issues, name, item.path("expectedOutput").asString());
            if (item.has("sampleOrdinal")) {
                int ordinal = item.path("sampleOrdinal").asInt();
                if (ordinal < 1 || ordinal > samples.size() || !bound.add(ordinal)) {
                    issues.add("测试点「" + name + "」的样例编号无效或重复。");
                } else {
                    var sample = samples.get(ordinal - 1);
                    if (size(sample.path("input").asString()) > MAX_TRIAL_BYTES) {
                        issues.add("测试点「" + name + "」的样例输入超过构建器 " + (MAX_TRIAL_BYTES >> 10) + " KiB 上限。");
                    }
                    checkAnswer(issues, name, sample.path("output").asString());
                    if (item.has("expectedOutput")
                            && !item.path("expectedOutput").equals(sample.path("output"))) {
                        issues.add("测试点「" + name + "」的独立期望与公开样例输出不一致。");
                    }
                }
            }
        }
        if (!hasOracle) issues.add("至少一个生成点须使用独立核对解。");
        if (samples.isEmpty() || bound.size() != samples.size()) issues.add("需要至少一组公开样例，且每组均须绑定生成点。");

        var materials = languageMaterials(problem);
        var languages = authoring.path("languages");
        if (languages.isEmpty() || languages.size() > MAX_BUILD_LANGUAGES)
            issues.add("当前构建器支持 1 至 " + MAX_BUILD_LANGUAGES + " 门验题语言。");
        boolean core = "CORE".equals(problem.path("codeMode").asString());
        boolean hasAnswer = false;
        for (var config : languages) {
            String id = config.path("languageId").asString();
            hasAnswer |= id.equals(authoring.path("answerLanguageId").asString());
            var language = materials.get(id);
            if (language == null) {
                issues.add("缺少语言 " + id + " 的题目材料。");
                continue;
            }
            String prefix = core ? config.path("solutionPrefix").stringValue(null) : "";
            if (core) {
                if (prefix == null) issues.add(id + " 缺少源站 CORE 前缀。");
                checkSource(issues, id + " 驱动", language.path("judgeTemplate"), "");
                checkSource(issues, id + " 起始代码", language.path("starterCode"), prefix);
            }
            checkSource(issues, id + " 标程", language.path("referenceSource"), prefix);
            if (!core
                    && id.equals("cpp")
                    && id.equals(authoring.path("answerLanguageId").asString())
                    && language.path("referenceSource").isString()
                    && language.path("referenceSource").equals(authoring.path("oracleSource"))) {
                issues.add("答案标程和独立核对解的源码相同。");
            }
            if (!config.path("limits").isObject()) issues.add(id + " 缺少验题预算。");
            var wrong = config.path("wrongSolutions");
            if (wrong.isEmpty()) issues.add(id + " 至少需要一份带见证点的错误解。");
            if (wrong.size() > MAX_WRONG_SOLUTIONS) issues.add(id + " 最多支持 " + MAX_WRONG_SOLUTIONS + " 份错误解。");
            for (var solution : wrong) {
                checkSource(issues, id + " 错误解", solution.path("source"), prefix);
                if (!names.contains(solution.path("witnessCaseName").asString())) issues.add(id + " 错误解指定的见证点不存在。");
            }
        }
        if (!hasAnswer) issues.add("答案语言须属于验题语言。");
        return List.copyOf(issues);
    }

    private static Map<String, JsonNode> languageMaterials(JsonNode problem) {
        Map<String, JsonNode> materials = new HashMap<>();
        problem.path("languages").forEach(item -> materials.put(item.path("id").asString(), item));
        return materials;
    }

    private static void checkAnswer(List<String> issues, String name, String value) {
        if (value.isEmpty() || size(value) > MAX_TRIAL_BYTES) {
            issues.add("测试点「" + name + "」的期望输出须符合当前构建器的 1 字节至 " + (MAX_TRIAL_BYTES >> 10) + " KiB 限制。");
        }
    }

    private static void checkSource(List<String> issues, String name, JsonNode value, String prefix) {
        if (!value.isString() || value.asString().isBlank()) issues.add(name + " 尚未填写。");
        else if (size(value.asString()) + (prefix == null ? 0 : size(prefix)) > MAX_SOURCE_BYTES) {
            issues.add(name + " 超过构建器 " + (MAX_SOURCE_BYTES >> 10) + " KiB 源码上限。");
        }
    }

    private static int size(String value) {
        return value.getBytes(StandardCharsets.UTF_8).length;
    }
}
