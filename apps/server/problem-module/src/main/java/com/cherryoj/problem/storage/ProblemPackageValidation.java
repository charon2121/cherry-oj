package com.cherryoj.problem.storage;

import com.cherryoj.contract.AuthoringLimits;
import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.ProblemTextLimits;
import com.cherryoj.error.FailureKind;
import com.cherryoj.problem.api.ProblemApiException;
import com.cherryoj.text.Utf8;
import com.networknt.schema.Schema;
import com.networknt.schema.SchemaRegistry;
import com.networknt.schema.SchemaRegistryConfig;
import com.networknt.schema.dialect.Dialect;
import com.networknt.schema.dialect.Dialects;
import com.networknt.schema.keyword.NonValidationKeyword;
import com.networknt.schema.regex.JDKRegularExpressionFactory;
import java.io.IOException;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

final class ProblemPackageValidation {
    private final Schema schema;
    private final long fileLimit;

    ProblemPackageValidation(long fileLimit) {
        this.fileLimit = fileLimit;
        try (var input = getClass().getResourceAsStream("/contracts/problem-package.schema.json")) {
            if (input == null)
                throw new IllegalStateException("Missing contract resource: /contracts/problem-package.schema.json");
            var dialect = Dialect.builder(Dialects.getDraft202012())
                    .keyword(new NonValidationKeyword("x-contract-version"))
                    .keyword(new NonValidationKeyword("x-max-utf8-bytes"))
                    .build();
            var config = SchemaRegistryConfig.builder()
                    .regularExpressionFactory(pattern -> {
                        // 契约使用 ECMAScript 空白字符集与无多行标志的结尾锚点。
                        String spaces = "\\p{Zs}\\u0009-\\u000d\\u2028\\u2029\\ufeff";
                        String jdk = pattern.replace("\\s", "[" + spaces + "]").replace("\\S", "[^" + spaces + "]");
                        if (jdk.endsWith("$")) jdk = jdk.substring(0, jdk.length() - 1) + "\\z";
                        return JDKRegularExpressionFactory.getInstance().getRegularExpression(jdk);
                    })
                    .build();
            schema = SchemaRegistry.withDefaultDialect(dialect, builder -> builder.schemaRegistryConfig(config))
                    .getSchema(input);
        } catch (IOException error) {
            throw new IllegalStateException("Could not load problem package contract", error);
        }
    }

    void validate(ObjectNode envelope) {
        if (!"cherry-oj.problem".equals(envelope.path("format").asString(""))) {
            throw invalid("/format", "仅支持 cherry-oj.problem 题包");
        }
        if (!envelope.path("schemaVersion").isIntegralNumber()
                || !envelope.path("schemaVersion").bigIntegerValue().equals(java.math.BigInteger.ONE)) {
            throw invalid("/schemaVersion", "仅支持版本 1");
        }
        checkScalarValues(envelope, "");
        var slug = envelope.at("/problem/slug");
        if (slug.isString() && slug.asString().length() > 128) {
            throw invalid("/problem/slug", "题目标识最多 128 个 ASCII 字符");
        }
        var errors = schema.validate(envelope);
        if (!errors.isEmpty()) {
            // Schema 的英文消息会带上字段值；错误响应只展示位置和规则。
            var error = errors.getFirst();
            String path = error.getInstanceLocation().toString();
            if (error.getProperty() != null) path += "/" + error.getProperty();
            throw invalid(path, "不满足题包字段规则（" + error.getKeyword() + "）");
        }
        var problem = envelope.get("problem");
        var languageIds = unique(problem.get("languages"), "id", "/problem/languages");
        unique(problem.get("limitHints"), "languageId", "/problem/limitHints");
        for (String field : List.of(
                "statementMarkdown",
                "inputDescriptionMarkdown",
                "outputDescriptionMarkdown",
                "constraintsMarkdown",
                "hintMarkdown")) {
            checkBytes(problem.get(field), "/problem/" + field, ProblemTextLimits.MAX_MARKDOWN_BYTES);
        }
        boolean core = "CORE".equals(problem.path("codeMode").stringValue(null));
        var materials = problem.get("languages");
        for (int i = 0; i < materials.size(); i++) {
            String base = "/problem/languages/" + i;
            checkBytes(
                    materials.get(i).get("judgeTemplate"), base + "/judgeTemplate", ExecutionLimits.MAX_DRIVER_BYTES);
            checkBytes(
                    materials.get(i).get("referenceSource"),
                    base + "/referenceSource",
                    core ? ExecutionLimits.MAX_SOURCE_BYTES : ExecutionLimits.MAX_DRIVER_BYTES);
        }
        var samples = problem.get("samples");
        for (int i = 0; i < samples.size(); i++) {
            if (samples.get(i).get("ordinal").intValue() != i + 1) {
                throw invalid("/problem/samples/" + i + "/ordinal", "样例序号应与位置一致，从 1 开始");
            }
        }
        var authoring = envelope.get("authoring");
        if (authoring.isNull()) return;
        for (String field : List.of("generatorSource", "validatorSource", "oracleSource")) {
            checkBytes(authoring.get(field), "/authoring/" + field, AuthoringLimits.MAX_SOURCE_BYTES);
        }
        var cases = authoring.get("cases");
        unique(cases, "name", "/authoring/cases");
        for (int i = 0; i < cases.size(); i++) {
            var entry = cases.get(i);
            String base = "/authoring/cases/" + i;
            checkBytes(entry.get("generatorInput"), base + "/generatorInput", AuthoringLimits.MAX_TRIAL_BYTES);
            checkBytes(entry.get("expectedOutput"), base + "/expectedOutput", fileLimit);
        }
        var languages = authoring.get("languages");
        var used = unique(languages, "languageId", "/authoring/languages");
        for (int i = 0; i < languages.size(); i++) {
            var entry = languages.get(i);
            String base = "/authoring/languages/" + i;
            if (!languageIds.contains(entry.get("languageId").asString())) {
                throw invalid(base + "/languageId", "引用的语言不在题目材料中");
            }
            checkBytes(entry.get("solutionPrefix"), base + "/solutionPrefix", ExecutionLimits.MAX_PREFIX_BYTES);
            var wrongSolutions = entry.get("wrongSolutions");
            for (int j = 0; j < wrongSolutions.size(); j++) {
                checkBytes(
                        wrongSolutions.get(j).get("source"),
                        base + "/wrongSolutions/" + j + "/source",
                        AuthoringLimits.MAX_SOURCE_BYTES);
            }
        }
        used.add("cpp");
        if (!authoring.get("answerLanguageId").isNull())
            used.add(authoring.get("answerLanguageId").asString());
        var digests = authoring.get("toolchainDigests");
        if (digests != null && !used.containsAll(digests.propertyNames())) {
            throw invalid("/authoring/toolchainDigests", "工具链指纹只能引用方案使用的语言");
        }
    }

    private static Set<String> unique(JsonNode array, String field, String path) {
        var values = new HashSet<String>();
        for (int i = 0; i < array.size(); i++) {
            if (!values.add(array.get(i).get(field).asString())) {
                throw invalid(path + "/" + i + "/" + field, "值重复");
            }
        }
        return values;
    }

    static void checkScalarValues(JsonNode node, String path) {
        if (node.isObject()) {
            node.forEachEntry((key, value) -> {
                utf8Length(key, path);
                checkScalarValues(value, path + "/" + key);
            });
        } else if (node.isArray()) {
            for (int i = 0; i < node.size(); i++) checkScalarValues(node.get(i), path + "/" + i);
        } else if (node.isString()) {
            utf8Length(node.asString(), path);
        } else if (node.isNumber() && (!node.isIntegralNumber() || !node.canConvertToLong())) {
            throw invalid(path, "需要精确的 64 位整数");
        }
    }

    private static void checkBytes(JsonNode node, String path, long limit) {
        if (node != null && node.isString()) new PackageByteBudget(path, limit).add(utf8Length(node.asString(), path));
    }

    /** 按标量值计数字节，禁止 String.getBytes 对未配对的代理项静默替换为问号。 */
    private static long utf8Length(String text, String path) {
        long bytes = Utf8.length(text);
        if (bytes < 0) throw invalid(path, "含未配对的 Unicode 代理码点");
        return bytes;
    }

    static ProblemApiException invalid(String path, String reason) {
        // 只显示有限长度的字段路径，JSON 结构或键中也可能含有控制字符。
        String label = path.length() <= 200 ? path : path.substring(0, 200);
        return new ProblemApiException(
                FailureKind.INVALID,
                "INVALID_PROBLEM_PACKAGE",
                (label.isEmpty() ? "/" : label.replaceAll("\\p{Cntrl}", "?")) + "：" + reason + "。");
    }
}
