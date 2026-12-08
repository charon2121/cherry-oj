package com.cherryoj.problemservice.application;

import com.cherryoj.problemservice.persistence.AdminProblemMapper;
import com.cherryoj.problemservice.persistence.AdminProblemRows.LanguageRow;
import com.cherryoj.problemservice.persistence.AdminProblemRows.ProblemRow;
import com.cherryoj.problemservice.persistence.ProblemPackageMapper;
import com.cherryoj.problemservice.persistence.ProblemPackageMapper.Language;
import com.cherryoj.problemservice.storage.ProblemPackageCodec;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/** 按当前题面的作答语言与顺序合并私有材料。此处不读取测试文件或构建任务。 */
@Component
class ProblemPackageMaterials {
    record Snapshot(ObjectNode problem, JsonNode authoring, boolean hasSavedHints) {}

    private final AdminProblemMapper problems;
    private final ProblemPackageMapper packages;
    private final ObjectMapper json;
    private final ProblemPackageCodec codec;

    ProblemPackageMaterials(
            AdminProblemMapper problems, ProblemPackageMapper packages, ObjectMapper json, ProblemPackageCodec codec) {
        this.problems = problems;
        this.packages = packages;
        this.json = json;
        this.codec = codec;
    }

    Snapshot snapshot(ProblemRow row) {
        var node = json.createObjectNode();
        node.put("slug", row.slug());
        node.put("title", row.title());
        node.put("difficulty", row.difficulty().name());
        node.set("tags", json.readTree(row.tagsJson()));
        node.put("codeMode", row.codeMode().name());
        node.put("checkerType", "DEFAULT");
        node.put("statementMarkdown", row.statementMarkdown());
        node.put("inputDescriptionMarkdown", row.inputDescriptionMarkdown());
        node.put("outputDescriptionMarkdown", row.outputDescriptionMarkdown());
        node.put("constraintsMarkdown", row.constraintsMarkdown());
        node.put("hintMarkdown", row.hintMarkdown());
        var samples = node.putArray("samples");
        for (var sample : problems.findSamples(row.id())) {
            var item = samples.addObject();
            item.put("ordinal", sample.ordinal());
            item.put("input", sample.inputText());
            item.put("output", sample.expectedOutputText());
            item.put("explanationMarkdown", sample.explanationMarkdown());
            item.put("intentionallyEmpty", sample.intentionallyEmpty());
        }
        node.set("languages", languages(problems.findLanguages(row.id()), packages.languages(row.id())));
        var saved = packages.material(row.id());
        node.set("limitHints", saved == null ? json.createArrayNode() : json.readTree(saved.limitHintsJson()));
        var authoring = saved == null || saved.authoringJson() == null
                ? json.nullNode()
                : codec.storedAuthoring(saved.authoringJson());
        return new Snapshot(node, authoring, saved != null);
    }

    private ArrayNode languages(List<LanguageRow> active, List<Language> saved) {
        // 私有项仅保存关闭作答时的起始代码和驱动。即使曾经导入，也始终取开放语言的最新内容。
        var enabled = new LinkedHashMap<String, ObjectNode>();
        Map<String, Language> byId = new LinkedHashMap<>();
        saved.forEach(item -> byId.put(item.languageId(), item));
        for (var item : active) {
            var source = byId.get(item.languageId());
            enabled.put(
                    item.languageId(),
                    language(
                            item.languageId(),
                            true,
                            item.starterCode(),
                            item.judgeTemplate(),
                            source == null ? null : source.referenceSource()));
        }
        // 题目重排后仍须采用真实作答顺序；未重排的包可完整保留开放与关闭语言的交错顺序。
        var result = json.createArrayNode();
        boolean sameOrder = saved.stream()
                .map(Language::languageId)
                .filter(enabled::containsKey)
                .toList()
                .equals(List.copyOf(enabled.keySet()));
        if (!sameOrder) enabled.values().forEach(result::add);
        for (var item : saved) {
            var current = enabled.get(item.languageId());
            if (current != null) {
                if (sameOrder) result.add(current);
            } else if (item.inactiveStarter() != null) {
                result.add(language(
                        item.languageId(),
                        false,
                        item.inactiveStarter(),
                        item.inactiveTemplate(),
                        item.referenceSource()));
            }
        }
        return result;
    }

    private ObjectNode language(String id, boolean allowed, String starter, String template, String source) {
        var node = json.createObjectNode();
        node.put("id", id);
        node.put("allowed", allowed);
        node.put("starterCode", starter);
        node.put("judgeTemplate", template);
        node.put("referenceSource", source);
        return node;
    }

    ObjectNode view(long version, ObjectNode problem, JsonNode authoring) {
        var result = json.createObjectNode();
        result.put("rowVersion", version);
        var refs = result.putArray("references");
        for (var lang : problem.path("languages")) {
            var entry = refs.addObject();
            entry.set("languageId", lang.get("id"));
            entry.set("referenceSource", lang.get("referenceSource"));
        }
        result.set("authoring", authoring);
        result.set("limitHints", problem.get("limitHints"));
        return result;
    }

    void save(String id, ObjectNode problem, JsonNode authoring) {
        packages.saveMaterial(
                id,
                authoring.isNull() ? null : json.writeValueAsString(authoring),
                json.writeValueAsString(problem.get("limitHints")));
        int order = 0;
        for (var lang : problem.path("languages")) {
            boolean active = lang.get("allowed").asBoolean();
            packages.saveLanguage(
                    id,
                    new Language(
                            lang.get("id").asString(),
                            ++order,
                            text(lang, "referenceSource"),
                            active ? null : text(lang, "starterCode"),
                            active ? null : text(lang, "judgeTemplate")));
        }
    }

    static String text(JsonNode node, String key) {
        return node.get(key).isNull() ? null : node.get(key).asString();
    }
}
