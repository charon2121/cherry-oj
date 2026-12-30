package com.cherryoj.server.agent;

import static com.cherryoj.agent.AgentException.*;
import static com.cherryoj.agent.Tools.Execution.EXTERNAL;
import static com.cherryoj.agent.Tools.Trait.*;

import com.cherryoj.agent.AgentDtos.Tool;
import com.cherryoj.agent.Tools;
import com.cherryoj.agent.Tools.Input;
import com.cherryoj.agent.Tools.Outcome;
import com.cherryoj.problem.api.ProblemApiException;
import com.cherryoj.problem.api.TestDataDtos.EditTestDataRequest;
import com.cherryoj.problem.application.TestDataService;
import com.cherryoj.problem.application.TestDataService.DraftCases;
import com.cherryoj.problem.storage.TestDataMetadata;
import com.cherryoj.problem.storage.TestDataStore.EditedCase;
import com.cherryoj.text.Utf8;
import java.io.IOException;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Objects;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** 直接编写文本和运行程序生成候选具有独立的授权。旧文件仅由题目模块按名称复制。 */
record TestDataTools(TestDataService data, ObjectMapper json) implements Tools.Provider {
    private static final int PAGE_SIZE = 20;
    private static final String NONE = "NONE";

    static JsonNode schemas(ObjectMapper json) {
        try (var stream = TestDataTools.class.getResourceAsStream("/agent-testdata.generated.json")) {
            if (stream == null) throw new IllegalStateException("Missing agent test data schemas");
            return json.readTree(stream);
        } catch (IOException error) {
            throw new IllegalStateException("Cannot read agent test data schemas", error);
        }
    }

    @Override
    public void register(Tools tools) {
        var schemas = schemas(json);
        tools.register(
                new Tool(
                        "testdata_list",
                        "查看私有题测试点",
                        "测试数据",
                        "按判题顺序列出在用私有题测试点的名称、总数和整套指纹，不读取文件正文。每页 20 组，从第 1 页开始。无数据时指纹为 NONE。",
                        false),
                schemas.required("testdata_list"),
                () -> true,
                Tools.Policy.of(READ, RELEASE),
                EXTERNAL,
                i -> null,
                this::list);
        tools.register(
                new Tool(
                        "testdata_edit",
                        "编写私有题测试点",
                        "测试数据",
                        "直接保存已知的输入和预期输出，无需沙箱，不执行程序或验题。仅限在用私有题。"
                                + "baseDigest 取当前 testDataDigest，无数据用 NONE。PATCH 按名称修改，ADD 提供两侧文本并追加，"
                                + "UPDATE 至少提供一侧，null 保留原侧，空字符串写入空文件。DELETE 两侧为 null。"
                                + "同题改动合并提交，每批 1–64 项，名称不含 .in/.out 扩展名。只有明确要求整套替换时用 REPLACE，按顺序列出全部 ADD。"
                                + "数据变化后旧限制失效。不要把程序候选转写为手写数据。",
                        true),
                schemas.required("testdata_edit"),
                () -> true,
                Tools.Policy.of(MUTATION, DELEGATE),
                EXTERNAL,
                this::review,
                this::edit);
    }

    private DraftCases draft(Input i) {
        try {
            return data.draftCases(i.text("problemId"));
        } catch (ProblemApiException failure) {
            if ("RESOURCE_STATE_CONFLICT".equals(failure.code())) throw conflict("只能维护在用私有题的测试数据。");
            throw failure;
        }
    }

    private Outcome list(Input i) {
        var current = draft(i);
        int page = i.args().required("page").asInt();
        int total = current.names().size();
        int start = Math.min(total, (page - 1) * PAGE_SIZE);
        var names = current.names().subList(start, Math.min(start + PAGE_SIZE, total));
        var result = json.createObjectNode()
                .put("page", page)
                .put("testcaseCount", total)
                .put("testDataDigest", Objects.requireNonNullElse(current.digest(), NONE));
        result.set("names", json.valueToTree(names));
        return new Outcome("共 " + total + " 组测试点", json.writeValueAsString(result), i.text("problemId"), null, false);
    }

    private String review(Input i) {
        var current = draft(i);
        var edits = plan(current, i);
        return json.writeValueAsString(json.createObjectNode()
                .put("rowVersion", current.rowVersion())
                .put("currentCount", current.names().size())
                .put("testcaseCount", edits.size()));
    }

    private Outcome edit(Input i) {
        var current = draft(i);
        long version = json.readTree(i.baseline()).required("rowVersion").asLong();
        if (version != current.rowVersion()) throw conflict("题目已经变化，请重新核对。");
        var request = new EditTestDataRequest(current.digest(), plan(current, i));
        String id = i.text("problemId");
        var saved = data.editDraft(id, version, request, i.owner(), i.guard());
        boolean changed = !saved.digest().equals(current.digest());
        var result = json.createObjectNode()
                .put("testcaseCount", saved.testcaseCount())
                .put("testDataDigest", saved.digest())
                .put("changed", changed)
                .put("verified", false);
        String summary = changed ? "已保存 " + saved.testcaseCount() + " 组测试点，未验题" : "测试数据未变化，未验题";
        if (changed && current.digest() != null) summary += "。原数据的运行限制不再适用";
        return new Outcome(summary, json.writeValueAsString(result), id, null, false);
    }

    /** PATCH 从完整名单开始。未提及的测试点、未改的一侧均引用旧文件，包括超过在线编辑上限的文件。 */
    private static List<EditedCase> plan(DraftCases current, Input i) {
        if (!i.text("baseDigest").equals(Objects.requireNonNullElse(current.digest(), NONE)))
            throw conflict("测试数据指纹已变化，请重新核对清单。");
        boolean replace = "REPLACE".equals(i.text("mode"));
        var edits = new LinkedHashMap<String, EditedCase>();
        if (!replace) {
            for (var name : current.names()) edits.put(name, new EditedCase(name, name, null, null));
        }
        var seen = new HashSet<String>();
        for (var change : i.args().required("changes")) {
            String name = change.required("name").asString();
            if (!TestDataMetadata.NAME.matcher(name).matches()) throw invalid("测试点名称无效。");
            if (!seen.add(name)) throw invalid("同一批次不能多次操作同名测试点。");
            String op = change.required("op").asString();
            if (replace && !op.equals("ADD")) throw invalid("整套替换只能包含 ADD。");
            String input = content(change, "input");
            String output = content(change, "output");
            switch (op) {
                case "ADD" -> {
                    if (edits.containsKey(name)) throw conflict("测试点已存在，请使用新名称或明确修改。");
                    if (input == null || output == null) throw invalid("新增测试点需要输入和预期输出。");
                    edits.put(name, new EditedCase(name, null, input, output));
                }
                case "UPDATE" -> {
                    if (input == null && output == null) throw invalid("修改测试点至少需要提供一侧文本。");
                    if (edits.replace(name, new EditedCase(name, name, input, output)) == null)
                        throw conflict("待修改的测试点不存在，请重新核对清单。");
                }
                case "DELETE" -> {
                    if (input != null || output != null) throw invalid("删除测试点时输入和输出均须为 null。");
                    if (edits.remove(name) == null) throw conflict("待删除的测试点不存在，请重新核对清单。");
                }
                default -> throw invalid("未知的测试点操作。");
            }
        }
        if (edits.isEmpty() || edits.size() > TestDataMetadata.MAX_CASES) throw invalid("保存后须保留 1–1000 组测试点。");
        return List.copyOf(edits.values());
    }

    private static String content(JsonNode change, String key) {
        String value = change.required(key).stringValue(null);
        if (value != null && Utf8.length(value) < 0) throw invalid("测试数据须为有效的 UTF-8 文本。");
        return value;
    }
}
