package com.cherryoj.server;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.cherryoj.agent.model.AgentModel.Call;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.context.TestPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.NullNode;

/** 后台模型、接收新消息、业务写入分别经过真实队列及事务。仅模型使用回环端点。 */
@TestPropertySource(properties = "cherry.agent.sandbox-enabled=true")
class AgentWorkspaceHttpTests extends AgentBrowserHttpTest {
    private String assistant(String mode, String... tools) throws Exception {
        var req = config(tools);
        req.put("autonomy", mode);
        req.put("maxSteps", 16);
        return CHATS + "/"
                + admin.post(BOTS, req, 200).at("/data/conversationId").asString();
    }

    private Call start(String goal) {
        return call(
                "work_start",
                Map.of(
                        "objective",
                        "准备加法题",
                        "plan",
                        "我会先整理题面再准备数据。",
                        "delivery",
                        goal,
                        "languageIds",
                        NullNode.getInstance(),
                        "publishOnly",
                        false));
    }

    private Call create(String slug) {
        return call(
                "problem_create",
                Map.of(
                        "codeMode",
                        "ACM",
                        "languageId",
                        "cpp",
                        "draft",
                        JSON.writeValueAsString(Map.of(
                                "slug",
                                slug,
                                "title",
                                "两个数的和",
                                "difficulty",
                                "EASY",
                                "statementMarkdown",
                                "原创内容标记",
                                "inputDescriptionMarkdown",
                                "两个整数",
                                "outputDescriptionMarkdown",
                                "输出和",
                                "samples",
                                List.of(Map.of(
                                        "ordinal", 1, "input", "1 1", "output", "2", "explanationMarkdown", "相加"))))));
    }

    private String target(JsonNode request) {
        return facts(request).at("/workspace/problemId").asString();
    }

    private Call edit(String id) {
        return call(
                "testdata_edit",
                Map.of(
                        "problemId",
                        id,
                        "baseDigest",
                        "NONE",
                        "mode",
                        "PATCH",
                        "changes",
                        List.of(
                                Map.of("op", "ADD", "name", "zero", "input", "0 0", "output", "0"),
                                Map.of("op", "ADD", "name", "negative", "input", "-7 2", "output", "-5"))));
    }

    private Call limits(String id) {
        return call(
                "problem_set_limits",
                JSON.createObjectNode()
                        .put("problemId", id)
                        .put("languageId", "cpp")
                        .put("kind", "BASE")
                        .put("cpuNs", 1000000000)
                        .put("memoryBytes", 268435456)
                        .putNull("clockNs"));
    }

    private Call publish(String id) {
        return call("problem_publish", Map.of("problemId", id));
    }

    private Call override(String id, String language) {
        var body = JSON.createObjectNode()
                .put("problemId", id)
                .put("languageId", language)
                .put("kind", "OVERRIDE")
                .put("cpuNs", 2000000000L)
                .put("memoryBytes", 268435456L)
                .put("clockNs", 10000000000L);
        return call("problem_set_limits", body);
    }

    private static final List<String> ALL_LANGUAGES = List.of("cpp", "c", "java", "pypy");

    private record Entry(String languageId, String starterCode, String judgeTemplate) {}

    private Call configure(String id, Entry... languages) {
        return call("problem_set_languages", Map.of("problemId", id, "languages", List.of(languages)));
    }

    private Call forLanguages(String goal, List<String> ids) {
        return call(
                "work_start",
                Map.of(
                        "objective",
                        "补齐语言",
                        "plan",
                        "我来核对。",
                        "delivery",
                        goal,
                        "publishOnly",
                        false,
                        "languageIds",
                        ids));
    }

    @Test
    void defaultNewProblemCoversTheOnlineCatalogAndDerivesAllLimits() throws Exception {
        register(31555, ALL_LANGUAGES);
        try {
            String path = assistant(
                    "AUTONOMOUS",
                    "language_list",
                    "problem_create",
                    "problem_set_languages",
                    "testdata_edit",
                    "problem_set_limits",
                    "problem_publish");
            model.answer("", start("PUBLISHED"));
            model.answer("", call("language_list", Map.of()));
            model.answer("", create("all-languages"));
            model.followUp(r -> configure(
                    target(r),
                    new Entry("c", "/* write C */", null),
                    new Entry("java", "class Main {}", null),
                    new Entry("pypy", "# write Python", null)));
            model.followUp(r -> edit(target(r)));
            model.followUp(r -> limits(target(r)));
            model.followUp(r -> publish(target(r)));
            model.answer("四门均已开放。");
            send(path, "出一道加法题并上线");
            var state = done(path);
            var ws = state.at("/runs/0/workspace");
            assertThat(ws.required("targetLanguageIds").valueStream().map(JsonNode::asString))
                    .containsExactlyInAnyOrderElementsOf(ALL_LANGUAGES);
            assertThat(ws.required("languages")).hasSize(4).allSatisfy(l -> {
                for (var key : List.of("ready", "online", "configured", "limitsReady"))
                    assertThat(l.required(key).asBoolean()).isTrue();
                assertThat(l.required("reason").isNull()).isTrue();
            });
            assertThat(ws.required("published").asBoolean()).isTrue();
            var saved = data(ROOT + "/" + ws.required("problemId").asString());
            assertThat(saved.required("allowedLanguages")
                            .valueStream()
                            .map(l -> l.required("id").asString()))
                    .containsExactlyElementsOf(ALL_LANGUAGES);
            assertThat(state.path("actions")
                            .valueStream()
                            .filter(a -> a.path("tool").asString().equals("problem_set_limits")))
                    .hasSize(1);
            var prompt = model.requests.stream().toList().get(2).toString();
            assertThat(prompt)
                    .contains("Main.py", "solution.py", "Solution.java", "coreSupported", "baseEligible")
                    .doesNotContain("import sys", "#include <stdio");
        } finally {
            register(31555);
        }
    }

    @Test
    void fullLanguageDirectoryReachesTheModelWithoutLeakingPrefixesOrTruncatingJson() throws Exception {
        try {
            for (int n = ALL_LANGUAGES.size(); n < 32; n++) {
                jdbc.update("""
                        INSERT INTO language (language_id, display_name, solution_prefix, updated_at)
                        VALUES (?, ?, CONCAT('private-prefix-marker', CHAR(10)), UTC_TIMESTAMP(6))
                        """, "catalog-test-" + n, "语言 " + n);
            }
            String path = assistant("AUTONOMOUS", "language_list");
            model.answer("", call("language_list", Map.of()));
            model.answer("已查看语言。");
            send(path, "看看平台有哪些语言");
            done(path);
            var prompt = model.requests.stream().toList().getLast();
            var directory = facts(prompt).at("/toolResults/0/result").asString();
            assertThat(directory).hasSizeGreaterThan(4096).doesNotContain("private-prefix-marker");
            var rows = JSON.readTree(directory);
            assertThat(rows).hasSize(32);
            assertThat(rows.valueStream().map(row -> row.required("id").asString()))
                    .contains("catalog-test-31", "pypy");
        } finally {
            jdbc.update("DELETE FROM language WHERE language_id LIKE 'catalog-test-%'");
        }
    }

    @Test
    void explicitSubsetRemainsFixedEvenWhenOtherNodesAreOnline() throws Exception {
        register(31555, ALL_LANGUAGES);
        try {
            String path =
                    assistant("AUTONOMOUS", "problem_create", "testdata_edit", "problem_set_limits", "problem_publish");
            model.answer("", forLanguages("PUBLISHED", List.of("cpp")));
            model.answer("", create("only-cpp"));
            model.followUp(r -> edit(target(r)));
            model.followUp(r -> limits(target(r)));
            model.followUp(r -> publish(target(r)));
            model.answer("只开放了 C++。");
            send(path, "只出 C++ 题并上线");
            var ws = done(path).at("/runs/0/workspace");
            assertThat(ws.path("published").asBoolean()).isTrue();
            assertThat(ws.path("languages")).hasSize(1);
            assertThat(ws.at("/languages/0/languageId").asString()).isEqualTo("cpp");
        } finally {
            register(31555);
        }
    }

    @Test
    void botCannotDeliverOrPublishOnlyTheReadySubsetButManualPublicationIsUnchanged() throws Exception {
        String target = readySum("partial-languages");
        var problem = data(target);
        String id = problem.required("id").asString();
        var path = assistant("AUTONOMOUS", "problem_check", "problem_publish");
        model.answer("", forLanguages("PUBLISHED", List.of("cpp", "java")));
        model.answer("", call("problem_check", Map.of("problemId", id)));
        model.answer("", publish(id));
        model.answer("发布好了。");
        send(path, "要求 C++ 和 Java 都可提交");
        var result = done(path);
        assertThat(result.at("/runs/0/status").asString()).isEqualTo("FAILED");
        assertThat(result.at("/runs/0/workspace/ready").asBoolean()).isFalse();
        assertThat(result.at("/runs/0/workspace/languages/1/reason").asString()).contains("尚未配置", "在线节点");
        assertThat(result.path("messages").toString())
                .contains("Java", "配置私有题语言")
                .doesNotContain("发布好了");
        assertThat(data(target).path("visibility").asString()).isEqualTo("PRIVATE");
        admin.post(
                target + "/publish",
                Map.of("rowVersion", problem.required("rowVersion").asLong()),
                200);
    }

    @Test
    void aTruncatedReplyDoesNotAllowARewriteOfAReadyLanguage() throws Exception {
        var target = readySum("language-retry");
        var before = data(target);
        var id = before.required("id").asString();
        var path = assistant("AUTONOMOUS", "problem_set_languages");
        model.answer("", forLanguages("READY", List.of("cpp")));
        model.answer("", configure(id, new Entry("cpp", "// saved-once", null)));
        model.truncate();
        model.answer("", configure(id, new Entry("cpp", "// rewritten after retry", null)));
        model.answer("已保存。");
        send(path, "只更新 C++ 的初始代码");
        var result = done(path);
        assertThat(result.path("actions")).hasSize(1);
        assertThat(result.at("/runs/0/status").asString()).isEqualTo("COMPLETED");
        var retry = model.requests.stream().toList().get(3);
        assertThat(retry.path("tools").valueStream().map(t -> t.path("name").asString()))
                .doesNotContain("problem_set_languages");
        assertThat(retry.toString()).doesNotContain("saved-once");
        var current = data(target);
        assertThat(current.path("rowVersion").asLong())
                .isEqualTo(before.path("rowVersion").asLong() + 1);
        assertThat(current.at("/allowedLanguages/0/starterCode").asString()).isEqualTo("// saved-once");
    }

    @Test
    void userRevisionReopensTheLanguageAndCanExpandTheTargetSet() throws Exception {
        var target = readySum("language-revise");
        var id = data(target).required("id").asString();
        var path = assistant("AUTONOMOUS", "problem_set_languages");
        model.answer("", forLanguages("READY", List.of("cpp")));
        model.answer("", configure(id, new Entry("cpp", "// original", null)));
        var gate = model.pause("原方案已完成");
        register(31555, List.of("cpp", "c"));
        try {
            String root = send(path, "设置 C++ 初始代码").path("runId").asString();
            await().atMost(WAIT).until(() -> model.requests.size() == 3);
            model.answer(
                    "我来更新。",
                    call(
                            "work_update",
                            Map.of(
                                    "runId",
                                    root,
                                    "requirement",
                                    "重写 C++ 注释并且增加 C",
                                    "languageIds",
                                    List.of("cpp", "c"),
                                    "publishOnly",
                                    false)));
            model.answer("", configure(id, new Entry("cpp", "// revised", null), new Entry("c", "// new", null)));
            model.answer("两门语言都已保存。");
            send(path, "请换个注释，再加一门 C");
            var result = done(path);
            assertThat(result.path("messages").toString()).contains("两门语言都已保存").doesNotContain("原方案已完成");
            var current = data(target);
            assertThat(current.at("/allowedLanguages/0/starterCode").asString()).isEqualTo("// revised");
            assertThat(current.at("/allowedLanguages/1/starterCode").asString()).isEqualTo("// new");
        } finally {
            gate.countDown();
            register(31555);
        }
    }

    @Test
    void sameRoundIndependentOverridesDoNotExpireEachOther() throws Exception {
        String target = readySum("two-overrides");
        String id = data(target).required("id").asString();
        var initial = data(target + "/limits").at("/languages/0");
        register(31555, ALL_LANGUAGES);
        try {
            var path = assistant("AUTONOMOUS", "problem_set_languages", "problem_set_limits");
            model.answer("", forLanguages("READY", List.of("cpp", "java", "pypy")));
            model.answer(
                    "", configure(id, new Entry("java", "class Main {}", null), new Entry("pypy", "# python", null)));
            model.answer("", override(id, "java"), override(id, "pypy"));
            model.answer("已完成两门语言的设置。");
            send(path, "为 Java 和 Python 分别设置限制");
            var result = done(path);
            assertThat(result.at("/runs/0/status").asString()).isEqualTo("COMPLETED");
            assertThat(result.path("actions")
                            .valueStream()
                            .map(a -> a.path("status").asString()))
                    .containsExactly("SUCCEEDED", "SUCCEEDED", "SUCCEEDED");
            var actual = data(target + "/limits").required("languages");
            assertThat(actual.get(0)).isEqualTo(initial);
            assertThat(actual.valueStream().map(l -> l.path("limitSource").asString()))
                    .containsExactly("BASE", "OVERRIDE", "OVERRIDE");
            assertThat(model.requests).hasSize(4);
        } finally {
            register(31555);
        }
    }

    @Test
    void publishingChecksTheFrozenTargetsAgainWhenNodesDisappear() throws Exception {
        var target = readySum("lost-language-node");
        String id = data(target).required("id").asString();
        register(31555, ALL_LANGUAGES);
        var path = assistant("AUTONOMOUS", "problem_check", "problem_set_languages", "problem_publish");
        model.answer("", forLanguages("PUBLISHED", List.of()));
        model.answer("", call("problem_check", Map.of("problemId", id)));
        model.answer(
                "",
                configure(
                        id,
                        new Entry("c", "/* write C */", null),
                        new Entry("java", "class Main {}", null),
                        new Entry("pypy", "# write Python", null)));
        var gate = model.pause("", publish(id));
        try {
            send(path, "全部语言可用后发布");
            await().atMost(WAIT).until(() -> model.requests.size() == 4);
            var ws = data(path).at("/runs/0/workspace");
            assertThat(ws.path("ready").asBoolean()).isTrue();
            assertThat(ws.path("targetLanguageIds")).hasSize(4);
            register(31555);
            for (int n = 0; n < 3; n++) model.answer("已经公开。");
            gate.countDown();
            var result = done(path);
            assertThat(result.at("/runs/0/status").asString()).isEqualTo("FAILED");
            assertThat(result.at("/runs/0/workspace/ready").asBoolean()).isFalse();
            assertThat(result.at("/runs/0/workspace/targetLanguageIds")).isEqualTo(ws.path("targetLanguageIds"));
            assertThat(result.at("/actions/0/status").asString()).isEqualTo("FAILED");
            assertThat(result.path("messages").toString()).contains("在线节点").doesNotContain("已经公开。");
            assertThat(data(target).path("visibility").asString()).isEqualTo("PRIVATE");
        } finally {
            gate.countDown();
            register(31555);
        }
    }

    @Test
    void approvedLanguageChangesAreIncrementalAndDoNotExposeExistingSource() throws Exception {
        var target = readySum("keep-cpp");
        var before = data(target);
        String id = before.required("id").asString();
        var path = assistant("COPILOT", "problem_set_languages");
        model.answer("", forLanguages("DRAFT", List.of("cpp", "java")));
        model.answer("", configure(id, new Entry("java", "class Main {}", null)));
        model.answer("已经保存。");
        send(path, "给这道题增加 Java");
        var request = pending(path);
        assertThat(data(target).path("allowedLanguages")).hasSize(1);
        var details = data(path + "/actions/" + request.required("id").asString());
        assertThat(details.path("baseline").asString())
                .contains("rowVersion", "languageDigest")
                .doesNotContain("class Main", "solutionPrefix");
        decide(path, request, true, 204);
        var state = done(path);
        assertThat(state.at("/actions/0/status").asString()).isEqualTo("SUCCEEDED");
        var after = data(target);
        assertThat(after.at("/allowedLanguages/0")).isEqualTo(before.at("/allowedLanguages/0"));
        assertThat(after.at("/allowedLanguages/1/starterCode").asString()).isEqualTo("class Main {}");
        assertThat(after.path("testData")).isEqualTo(before.path("testData"));
        assertThat(model.requests.toString()).doesNotContain("java.util.*;", "#include <bits", "solutionPrefix");
    }

    @Test
    void cannotRewriteTheFirstLanguageOutsideTheTargetOrApplyAnInvalidBatch() throws Exception {
        var target = readySum("scoped-languages");
        var before = data(target);
        var id = before.required("id").asString();
        var path = assistant("AUTONOMOUS", "problem_update", "problem_set_languages");
        model.answer("", forLanguages("DRAFT", List.of("c", "java")));
        model.answer("", call("problem_update", Map.of("problemId", id, "draft", "{\"starterCode\":\"overwrite\"}")));
        model.answer("", configure(id, new Entry("c", "/* valid */", null), new Entry("java", "starter", "invalid")));
        model.answer("", configure(id, new Entry("c", "one", null), new Entry("c", "two", null)));
        model.answer("", configure(id, new Entry("c", "/* approved */", null)));
        model.answer("已添加 C。");
        send(path, "给这道题新增语言，不改原有配置");
        var result = done(path);
        assertThat(result.path("actions")
                        .valueStream()
                        .map(a -> a.path("status").asString()))
                .containsExactly("SUCCEEDED", "FAILED", "FAILED", "FAILED");
        var after = data(target);
        assertThat(after.path("rowVersion").asLong())
                .isEqualTo(before.path("rowVersion").asLong() + 1);
        assertThat(after.at("/allowedLanguages/0")).isEqualTo(before.at("/allowedLanguages/0"));
        assertThat(after.at("/allowedLanguages/1/starterCode").asString()).isEqualTo("/* approved */");
        assertThat(after.path("allowedLanguages")).hasSize(2);
    }

    @Test
    void languageApprovalExpiresAfterManualEdit() throws Exception {
        var target = readySum("changed-languages");
        var before = data(target);
        var path = assistant("COPILOT", "problem_set_languages");
        model.answer("", forLanguages("DRAFT", List.of("cpp", "c")));
        model.answer("", configure(before.required("id").asString(), new Entry("c", "/* model */", null)));
        send(path, "补 C");
        var change = pending(path);
        admin.request(
                "PUT",
                target + "/languages",
                Map.of(
                        "rowVersion",
                        before.path("rowVersion").asLong(),
                        "allowedLanguages",
                        List.of(JSON.readTree("{\"id\":\"cpp\",\"starterCode\":\"manual\",\"judgeTemplate\":null}"))),
                200);
        decide(path, change, true, 409);
        var after = data(target);
        assertThat(after.path("allowedLanguages")).hasSize(1);
        assertThat(after.at("/allowedLanguages/0/starterCode").asString()).isEqualTo("manual");
        admin.post(path + "/runs/" + change.required("runId").asString() + "/stop", null, 204);
    }

    @Test
    void progressAnswersDuringGenerationAndRevisionSupersedesOldPlanBeforeAnyWrites() throws Exception {
        var path = assistant("AUTONOMOUS", "problem_create", "testdata_edit", "problem_set_limits", "problem_publish");
        register(31555);
        model.answer("我来准备这道题。", start("PUBLISHED"));
        var gate = model.pause("旧计划", create("obsolete-plan"));
        try {
            var root = send(path, "出题并上线").required("runId").asString();
            await().atMost(WAIT).until(() -> model.requests.size() == 2);
            assertThat(data(path).at("/messages/1/text").asString()).isEqualTo("我来准备这道题。");
            model.answer("", call("work_reply", Map.of("text", "", "evidenceRunIds", List.of(root))));
            send(path, "现在到哪里了");
            var live = expect(path, "/runs/0/status", "COMPLETED");
            assertThat(live.at("/messages/3/text").asString()).contains("还没有保存目标题目");
            assertThat(live.at("/runs/1/status").asString()).isEqualTo("RUNNING");
            assertThat(live.path("actions")).isEmpty();
            assertThat(model.requests.stream()
                            .toList()
                            .getLast()
                            .path("tools")
                            .valueStream()
                            .map(t -> t.path("name").asString()))
                    .containsExactly("work_start", "work_update", "work_reply");
            assertThat(model.requests.stream()
                            .toList()
                            .getLast()
                            .path("tool_choice")
                            .asString())
                    .isEqualTo("required");
            model.answer(
                    "好的，我会覆盖负数。",
                    call(
                            "work_update",
                            Map.of(
                                    "runId",
                                    root,
                                    "requirement",
                                    "务必加入负数测试点",
                                    "languageIds",
                                    NullNode.getInstance(),
                                    "publishOnly",
                                    false)));
            model.answer("", create("revised-sum"));
            model.answer("错误地声称已经上线");
            model.followUp(req -> edit(target(req)));
            model.followUp(req -> limits(target(req)));
            model.followUp(req -> publish(target(req)));
            send(path, "补充一个约束，检查负数");
            var state = done(path);
            assertThat(state.path("messages").toString())
                    .contains("好的，我会覆盖负数。", "题目已公开，可以正式提交。")
                    .doesNotContain("旧计划", "错误地声称", "已归入");
            assertThat(state.path("actions")
                            .valueStream()
                            .map(a -> a.required("tool").asString()))
                    .containsExactly("problem_publish", "problem_set_limits", "testdata_edit", "problem_create");
            for (var step : state.path("actions")) {
                assertThat(step.path("status").asString()).isEqualTo("SUCCEEDED");
                assertThat(step.path("approved").isNull()).isTrue();
            }
            var run = state.at("/runs/2");
            assertThat(run.path("id").asString()).isEqualTo(root);
            assertThat(run.path("status").asString()).isEqualTo("COMPLETED");
            var workspace = run.path("workspace");
            assertThat(workspace.path("version").asInt()).isGreaterThan(1);
            assertThat(workspace.at("/requirements/0").asString()).isEqualTo("务必加入负数测试点");
            assertThat(workspace.path("testcaseCount").asInt()).isEqualTo(2);
            for (var key : List.of("limitsReady", "ready", "published"))
                assertThat(workspace.path(key).asBoolean()).isTrue();
            var api = ROOT + "/" + workspace.path("problemId").asString();
            assertThat(data(api).path("visibility").asString()).isEqualTo("PUBLIC");
            assertThat(data(api + "/limits").at("/languages/0/method").asString())
                    .isEqualTo("MANUAL");
            assertThat(data(ROOT + "?q=obsolete-plan").path("items")).isEmpty();
            var calls = model.requests.stream().skip(4).toList().toString();
            assertThat(calls).contains("务必加入负数测试点", "原创内容标记", "还没有正式测试数据").doesNotContain("现在到哪里了");
        } finally {
            gate.countDown();
        }
    }

    /** 循环地址的模拟节点只回固定结果。验证完整业务链和发送给节点的载荷，不在测试 JVM 中执行模型代码。 */
    @Test
    void revisedCoreProblemCanBeSubmittedWithTheVerifiedDataAndDriver() throws Exception {
        String path = assistant(
                "AUTONOMOUS",
                "problem_create",
                "testdata_edit",
                "problem_set_limits",
                "problem_verify_driver",
                "problem_publish");
        String driver = """
                #include <bits/stdc++.h>
                using namespace std;
                struct TreeNode { int val; TreeNode *left, *right; };
                #include "solution.cpp"
                TreeNode *readTree() {
                    string v;
                    if (!(cin >> v) || v == "#") return nullptr;
                    return new TreeNode{stoi(v), readTree(), readTree()};
                }
                int main() {
                    auto result = Solution().inorderTraversal(readTree());
                    for (size_t i = 0; i < result.size(); ++i) {
                        if (i) cout << ' ';
                        cout << result[i];
                    }
                }
                """;
        String solution = """
                class Solution {
                    vector<int> result;
                    void visit(TreeNode *root) {
                        if (!root) return;
                        visit(root->left);
                        result.push_back(root->val);
                        visit(root->right);
                    }
                public:
                    vector<int> inorderTraversal(TreeNode *root) { visit(root); return result; }
                };
                """;
        var draft = Map.of(
                "slug",
                "inorder",
                "title",
                "二叉树中序遍历",
                "difficulty",
                "EASY",
                "statementMarkdown",
                "返回二叉树中序遍历的节点值序列。",
                "inputDescriptionMarkdown",
                "先序表示，空节点用 #，空格分隔。",
                "outputDescriptionMarkdown",
                "输出按空格分隔的中序遍历序列，空树无输出。",
                "samples",
                List.of(Map.of("ordinal", 1, "input", "1 2 # # #", "output", "2 1", "explanationMarkdown", "先左后根")),
                "judgeTemplate",
                driver,
                "starterCode",
                "class Solution { public: vector<int> inorderTraversal(TreeNode *root); };");
        var judge = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        var received = new AtomicReference<JsonNode>();
        var digest = new AtomicReference<String>();
        judge.createContext("/judge", exchange -> {
            try (exchange) {
                received.set(JSON.readTree(exchange.getRequestBody()));
                String expected =
                        received.get().path("solutionSource").asString().contains("return {999};") ? "WA" : "AC";
                byte[] body = JSON.writeValueAsBytes(Map.of(
                        "testDataDigest",
                        digest.get(),
                        "score",
                        expected.equals("AC") ? 100 : 0,
                        "verdict",
                        expected,
                        "cpuNs",
                        9,
                        "memoryBytes",
                        2048,
                        "testcaseResults",
                        List.of(
                                Map.of("idx", 1, "verdict", expected, "cpuNs", 4, "memoryBytes", 2048),
                                Map.of("idx", 2, "verdict", expected, "cpuNs", 5, "memoryBytes", 2048))));
                exchange.sendResponseHeaders(200, body.length);
                exchange.getResponseBody().write(body);
            }
        });
        judge.start();
        model.answer(
                "",
                call(
                        "work_start",
                        Map.of(
                                "objective",
                                "二叉树中序遍历，C++ 核心代码模式并上线",
                                "plan",
                                "我先写好题面和驱动。",
                                "delivery",
                                "PUBLISHED",
                                "languageIds",
                                NullNode.getInstance(),
                                "publishOnly",
                                false)));
        model.answer(
                "",
                call(
                        "problem_create",
                        Map.of("codeMode", "CORE", "languageId", "cpp", "draft", JSON.writeValueAsString(draft))));
        var gate = model.pause("未按补充要求写入数据的旧结论");
        try {
            register(judge.getAddress().getPort());
            String root = send(path, "新建中序遍历核心代码题，直接上线").required("runId").asString();
            await().atMost(WAIT).until(() -> model.requests.size() == 3);
            var ws = data(path).at("/runs/0/workspace");
            String id = ws.required("problemId").asString();
            assertThat(ws.required("testcaseCount").asInt()).isZero();
            assertThat(ws.required("published").asBoolean()).isFalse();
            model.answer("", call("work_reply", Map.of("text", "", "evidenceRunIds", List.of(root))));
            send(path, "进展如何");
            var progress = expect(path, "/runs/0/status", "COMPLETED");
            assertThat(progress.at("/messages/3/text").asString()).contains("已保存私有草稿", "还没有正式测试数据");
            model.answer(
                    "好，我会加入空树。",
                    call(
                            "work_update",
                            Map.of(
                                    "runId",
                                    root,
                                    "requirement",
                                    "覆盖空树和重复负数",
                                    "languageIds",
                                    NullNode.getInstance(),
                                    "publishOnly",
                                    false)));
            model.answer(
                    "",
                    call(
                            "testdata_edit",
                            Map.of(
                                    "problemId",
                                    id,
                                    "mode",
                                    "PATCH",
                                    "baseDigest",
                                    "NONE",
                                    "changes",
                                    List.of(
                                            Map.of("op", "ADD", "name", "empty", "input", "#", "output", ""),
                                            Map.of(
                                                    "op",
                                                    "ADD",
                                                    "name",
                                                    "negative",
                                                    "input",
                                                    "1 -7 # -7 # # #",
                                                    "output",
                                                    "-7 -7 1")))));
            model.answer("", limits(id));
            model.followUp(request -> {
                digest.set(
                        JSON.readTree(facts(request).at("/toolResults/0/result").asString())
                                .required("testDataDigest")
                                .asString());
                return call(
                        "problem_verify_driver",
                        Map.of(
                                "problemId",
                                id,
                                "languageId",
                                "cpp",
                                "referenceSource",
                                solution,
                                "wrongSource",
                                "class Solution { public: vector<int> inorderTraversal(TreeNode*) { return {999}; } };",
                                "cases",
                                List.of(
                                        Map.of("input", "#", "expected", ""),
                                        Map.of("input", "2 # #", "expected", "2"))));
            });
            model.answer("", publish(id));
            send(path, "补充两个要求，覆盖空树和重复负数");
            var state = done(path);
            assertThat(model.requests.stream()
                            .toList()
                            .getLast()
                            .path("tools")
                            .valueStream()
                            .map(tool -> tool.path("name").asString()))
                    .containsExactly("problem_publish");
            assertThat(state.path("messages").toString()).doesNotContain("旧结论");
            assertThat(state.at("/runs/2/workspace/testcaseCount").asInt()).isEqualTo(2);
            assertThat(state.at("/runs/2/workspace/published").asBoolean()).isTrue();
            assertThat(state.at("/runs/2/workspace/languages/0/driverVerification/passed")
                            .asInt())
                    .isEqualTo(8);
            var saved = data(ROOT + "/" + id);
            digest.set(saved.at("/testData/digest").asString());
            var submitted = admin.request(
                    "POST",
                    "/api/submissions",
                    Map.of("problemId", id, "languageId", "cpp", "source", solution),
                    201,
                    "Idempotency-Key",
                    UUID.randomUUID().toString());
            var submission = submitted.at("/data/id").asString();
            expect("/api/submissions/" + submission, "/verdict", "AC");
            var request = received.get();
            assertThat(request.path("mode").asString()).isEqualTo("submit");
            assertThat(request.path("submissionId").asString()).isEqualTo(submission);
            assertThat(request.path("problemId").asString()).isEqualTo(id);
            assertThat(request.path("source").asString()).isEqualTo(driver);
            assertThat(request.path("solutionSource").asString()).endsWith(solution);
            assertThat(request.at("/limits/cpuNs").asLong()).isEqualTo(1000000000);
            assertThat(request.at("/limits/memoryBytes").asLong()).isEqualTo(268435456);
            assertThat(jdbc.queryForObject("""
                            SELECT a.test_data_digest FROM judge_attempt a
                            JOIN judge_task t ON t.id = a.task_id WHERE t.submission_id = ?
                            """, String.class, submission)).isEqualTo(digest.get());
            model.answer("", call("work_reply", Map.of("text", "", "evidenceRunIds", List.of(root))));
            var question = send(path, "现在能做了吗");
            var answer = done(path);
            assertThat(answer.at("/messages/" + question.required("sequence").asLong() + "/text")
                            .asString())
                    .contains("题目已公开")
                    .containsOnlyOnce("8/8");
            assertThat(model.requests.stream().toList().getLast().toString())
                    .doesNotContain("readTree()", "visit(root", "-7 -7 1");
        } finally {
            gate.countDown();
            judge.stop(0);
        }
    }

    private Call rename(String id, String title) {
        return call(
                "problem_update", Map.of("problemId", id, "draft", JSON.writeValueAsString(Map.of("title", title))));
    }

    @Test
    void publicationReceiptCompletesAnAcmGoalEvenOnTheFinalAllowedTurn() throws Exception {
        String target = readySum("receipt-acm");
        String id = target.substring(ROOT.length() + 1);
        var req = config("problem_check", "problem_publish");
        req.put("autonomy", "AUTONOMOUS");
        req.put("maxSteps", 3);
        var path = CHATS + "/"
                + admin.post(BOTS, req, 200).at("/data/conversationId").asString();
        model.answer("", start("PUBLISHED"));
        model.answer("", call("problem_check", Map.of("problemId", id)));
        model.answer("", publish(id));
        send(path, "核对现有题目并发布");
        var state = done(path);
        assertThat(model.requests).hasSize(3);
        assertThat(state.at("/runs/0/workspace/published").asBoolean()).isTrue();
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("COMPLETED");
        assertThat(state.path("messages").toString()).contains("已公开").doesNotContain("达到调用次数");
    }

    @Test
    void conflictingWritesToOneVersionAreRejectedBeforeEitherIsSaved() throws Exception {
        String target = readySum("same-version");
        String id = target.substring(ROOT.length() + 1);
        String path = assistant("AUTONOMOUS", "problem_update", "problem_publish");
        model.answer("", start("PUBLISHED"));
        model.answer(
                "",
                rename(id, "半成品"),
                call(
                        "problem_update",
                        Map.of("problemId", id, "draft", JSON.writeValueAsString(Map.of("slug", "other-name")))));
        model.answer("", rename(id, "完整修改"));
        model.answer("", publish(id));
        send(path, "修改后发布");
        var state = done(path);
        assertThat(data(target).path("title").asString()).isEqualTo("完整修改");
        assertThat(state.path("actions").valueStream().map(a -> a.path("tool").asString()))
                .containsExactly("problem_publish", "problem_update");
    }

    @Test
    void readsOutsideThePromptWindowDoNotReopenAlreadyCommittedFields() throws Exception {
        String target = readySum("outside-window");
        String id = target.substring(ROOT.length() + 1);
        String path = assistant("AUTONOMOUS", "problem_search", "problem_update", "problem_publish");
        model.answer("", start("PUBLISHED"));
        model.answer("", rename(id, "已核对标题"));
        for (int group = 0; group < 2; group++) {
            var queries = new Call[8];
            for (int i = 0; i < queries.length; i++)
                queries[i] = call("problem_search", Map.of("query", "query-" + group + "-" + i));
            model.answer("", queries);
        }
        model.answer("", rename(id, "不应写入"));
        model.answer("", publish(id));
        send(path, "改标题并检查后发布");
        var state = done(path);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("COMPLETED");
        assertThat(data(target).path("title").asString()).isEqualTo("已核对标题");
        assertThat(model.requests).hasSize(6);
        assertThat(model.requests.stream().toList().get(5).toString()).contains("这些字段已保存");
    }

    @Test
    void readinessPreventsRewritingTheSameFieldsWithDifferentArguments() throws Exception {
        String target = readySum("keep-ready");
        String id = target.substring(ROOT.length() + 1);
        String path = assistant("AUTONOMOUS", "problem_update", "problem_publish");
        model.answer("", start("PUBLISHED"));
        model.answer("", rename(id, "最后定稿"));
        model.answer("", rename(id, "反复改写"));
        model.answer("", publish(id));
        model.answer("已经上线。");
        send(path, "修订标题并上线");
        var state = done(path);
        assertThat(data(target).path("title").asString()).isEqualTo("最后定稿");
        assertThat(state.at("/runs/0/workspace/published").asBoolean()).isTrue();
        assertThat(state.path("actions").valueStream().map(a -> a.path("tool").asString()))
                .containsExactly("problem_publish", "problem_update");
        var correction = model.requests.stream().toList().get(3);
        assertThat(correction.toString()).contains("这些字段已保存");
        assertThat(correction
                        .path("tools")
                        .valueStream()
                        .map(t -> t.path("name").asString()))
                .containsExactly("problem_publish");
    }

    @Test
    void explicitReleaseOnlyRevisionCancelsInFlightEditAndRejectsLaterWrites() throws Exception {
        String target = readySum("keep-existing");
        String id = target.substring(ROOT.length() + 1);
        var before = data(target);
        String path = assistant(
                "AUTONOMOUS",
                "problem_update",
                "problem_check",
                "problem_publish",
                "problem_create",
                "problem_set_limits",
                "testdata_edit");
        model.answer("", start("PUBLISHED"));
        model.answer("", call("problem_check", Map.of("problemId", id)));
        var gate = model.pause("旧请求", rename(id, "迟到的旧版"));
        try {
            String root = send(path, "准备修订并上线").path("runId").asString();
            await().atMost(WAIT).until(() -> model.requests.size() == 3);
            model.answer("空口承诺不再改。");
            model.answer(
                    "",
                    call(
                            "work_update",
                            Map.of(
                                    "runId",
                                    root,
                                    "requirement",
                                    "保留当前版本，只核对并发布",
                                    "languageIds",
                                    NullNode.getInstance(),
                                    "publishOnly",
                                    true)));
            model.answer("", rename(id, "绕过范围改名"));
            model.answer("", publish(id));
            send(path, "不用再改了，直接上线");
            var state = done(path);
            assertThat(state.path("messages").toString())
                    .contains("只核对并发布", "题目已公开，可以正式提交。")
                    .doesNotContain("旧请求", "空口承诺");
            assertThat(state.at("/runs/1/workspace/requirements/0").asString()).contains("保留当前版本");
            assertThat(state.at("/runs/1/workspace/published").asBoolean()).isTrue();
            var restricted = model.requests.stream().toList().get(5);
            assertThat(restricted
                            .path("tools")
                            .valueStream()
                            .map(v -> v.path("name").asString()))
                    .containsExactlyInAnyOrder("problem_check", "problem_publish");
            assertThat(state.path("actions")
                            .valueStream()
                            .filter(a -> a.path("tool").asString().equals("problem_update")))
                    .allMatch(a -> "FAILED".equals(a.path("status").asString()));
            var after = data(target);
            assertThat(after.path("title")).isEqualTo(before.path("title"));
            assertThat(after.path("testData")).isEqualTo(before.path("testData"));
            assertThat(after.path("rowVersion").asLong())
                    .isEqualTo(before.path("rowVersion").asLong() + 1);
        } finally {
            gate.countDown();
        }
    }

    @Test
    void laterUpdateCannotLiftReleaseOnlyOrReuseEarlierApproval() throws Exception {
        String target = readySum("binding-release");
        String id = target.substring(ROOT.length() + 1);
        var before = data(target);
        String path = assistant("COPILOT", "problem_update", "testdata_edit", "problem_publish");
        model.answer(
                "",
                call(
                        "work_start",
                        Map.of(
                                "objective",
                                "按原样上线",
                                "plan",
                                "我来核对。",
                                "delivery",
                                "PUBLISHED",
                                "languageIds",
                                NullNode.getInstance(),
                                "publishOnly",
                                true)));
        model.answer("", publish(id));
        String root = send(path, "保留现状上线").path("runId").asString();
        var old = pending(path);
        model.answer(
                "",
                call(
                        "work_update",
                        Map.of(
                                "runId",
                                root,
                                "requirement",
                                "完成后只告诉我结果",
                                "languageIds",
                                NullNode.getInstance(),
                                "publishOnly",
                                false)));
        model.answer("", publish(id));
        model.answer("已上线。");
        send(path, "最后只说结果");
        var state = expect(path, "/actions/1/status", "CANCELLED");
        var again = state.at("/actions/0");
        assertThat(again.path("status").asString()).isEqualTo("PENDING");
        assertThat(model.requests.stream()
                        .toList()
                        .get(3)
                        .path("tools")
                        .valueStream()
                        .map(f -> f.path("name").asString()))
                .containsExactly("problem_publish");
        decide(path, old, true, 409);
        assertThat(data(target)).isEqualTo(before);
        decide(path, again, true, 204);
        assertThat(done(path).at("/runs/1/workspace/published").asBoolean()).isTrue();
    }

    @Test
    void releaseOnlyCannotSilentlyRepairMissingData() throws Exception {
        String target = draft(admin, "no-repair");
        String id = target.substring(ROOT.length() + 1);
        String path = assistant("AUTONOMOUS", "problem_check", "testdata_edit", "problem_publish");
        model.answer(
                "",
                call(
                        "work_start",
                        Map.of(
                                "objective",
                                "按原样上线",
                                "plan",
                                "我先核对。",
                                "delivery",
                                "PUBLISHED",
                                "languageIds",
                                NullNode.getInstance(),
                                "publishOnly",
                                true)));
        model.answer("", call("problem_check", Map.of("problemId", id)));
        model.answer("", edit(id));
        model.answer("数据已补齐。");
        send(path, "只核对并上线，别改");
        var state = done(path);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("FAILED");
        assertThat(state.path("messages").toString())
                .contains("没有正式测试数据", "保留现状")
                .doesNotContain("数据已补齐");
        assertThat(data(target).path("testData").isNull()).isTrue();
        assertThat(data(target).path("visibility").asString()).isEqualTo("PRIVATE");
    }

    @Test
    void firstTurnRequiresAnActualHandoffAndAllowsAnOrdinaryReply() throws Exception {
        String path = assistant("AUTONOMOUS", "problem_create");
        model.answer("没安排操作的口头承诺");
        model.answer("", start("DRAFT"));
        model.answer("", create("real-handoff"));
        model.answer("草稿已保存。");
        send(path, "请出题存成草稿");
        var created = done(path);
        assertThat(created.path("messages").toString()).doesNotContain("没安排操作").contains("我会先整理题面", "草稿已保存。");
        assertThat(created.at("/runs/0/workspace/problemId").asString()).isNotBlank();
        assertThat(created.path("actions")).hasSize(1);
        assertThat(model.requests.stream().map(r -> r.path("tool_choice").asString("default")))
                .containsExactly("required", "required", "default", "default");

        model.answer("", call("work_reply", Map.of("text", "不客气！", "evidenceRunIds", List.of())));
        send(path, "谢谢");
        var state = done(path);
        assertThat(state.at("/messages/4/text").asString()).isEqualTo("不客气！");
        assertThat(state.at("/runs/0").hasNonNull("workspace")).isFalse();
        assertThat(state.path("actions")).hasSize(1);
    }

    @Test
    void cannotQuoteAnotherBotsWorkEvenWhenBothConversationsHaveTheSameOwner() throws Exception {
        String other = assistant("AUTONOMOUS", "problem_create");
        model.answer("", start("DRAFT"));
        model.answer("", create("foreign-work"));
        model.answer("已保存另一份草稿。");
        var foreign = send(other, "在另一个会话里存草稿").required("runId").asString();
        var problem = done(other).at("/runs/0/workspace/problemId").asString();
        assertThat(problem).isNotBlank();

        model.reset();
        String path = assistant("AUTONOMOUS", "problem_create");
        model.answer("", call("work_reply", Map.of("text", "不可信的跨会话回复", "evidenceRunIds", List.of(foreign))));
        model.answer("", call("work_reply", Map.of("text", "请确认要核对哪项工作。", "evidenceRunIds", List.of())));
        send(path, "上次的工作怎样了？");
        var result = done(path);
        assertThat(result.at("/messages/1/text").asString()).isEqualTo("请确认要核对哪项工作。");
        assertThat(result.path("messages")).hasSize(2);
        assertThat(result.path("actions")).isEmpty();
        assertThat(model.requests).hasSize(2);
        assertThat(model.requests.stream().toList().getLast().toString())
                .contains("请仅引用本会话")
                .doesNotContain(problem, "已保存另一份草稿", "已保存私有草稿");
    }

    @Test
    void preliminaryQueryAndMalformedArgumentsStillAllowAValidatedDraft() throws Exception {
        var path = assistant("AUTONOMOUS", "language_list", "problem_create");
        model.answer("我开始写题面。", start("DRAFT"));
        model.answer("", call("language_list", Map.of()));
        model.answer("", new Call("problem_create", "{"));
        model.answer("", create("after-query"));
        model.answer("草稿已保存。");
        send(path, "先查语言，再保存一道加法题草稿");
        var state = done(path);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("COMPLETED");
        assertThat(state.at("/runs/0/workspace/delivery").asString()).isEqualTo("DRAFT");
        assertThat(state.at("/runs/0/workspace/testcaseCount").asInt()).isZero();
        assertThat(state.at("/runs/0/workspace/checkedAt").isString()).isTrue();
        assertThat(state.at("/actions/0/status").asString()).isEqualTo("SUCCEEDED");
        assertThat(state.at("/actions/1/status").asString()).isEqualTo("FAILED");
        assertThat(state.path("messages").toString()).contains("我开始写题面", "草稿已保存");
        assertThat(model.requests.stream()
                        .findFirst()
                        .orElseThrow()
                        .required("tools")
                        .valueStream()
                        .map(t -> t.required("name").asString()))
                .containsExactly("work_start", "work_reply");
    }

    @Test
    void checksLastCommittedWriteWithoutExceedingTheCallBudget() throws Exception {
        var req = config("problem_create", "testdata_edit");
        req.put("autonomy", "AUTONOMOUS");
        req.put("maxSteps", 3);
        String path = CHATS + "/"
                + admin.post(BOTS, req, 200).at("/data/conversationId").asString();
        model.answer("", start("PUBLISHED"));
        model.answer("", create("last-action"));
        model.followUp(r -> edit(target(r)));
        send(path, "准备可作答的题目");
        var state = done(path);
        assertThat(model.requests).hasSize(3);
        assertThat(state.at("/runs/0/steps").asInt()).isEqualTo(3);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("FAILED");
        assertThat(state.at("/runs/0/workspace/testcaseCount").asInt()).isEqualTo(2);
        assertThat(state.at("/runs/0/workspace/checkedAt").isString()).isTrue();
        assertThat(state.path("messages").toString()).contains("私有草稿", "2 组测试数据", "运行限制", "上限");
    }

    @Test
    void rejectsBrokenDriverBeforeMutationAndCanRepairWithOriginalMaterial() throws Exception {
        String path = assistant("AUTONOMOUS", "problem_create");
        var args = (tools.jackson.databind.node.ObjectNode)
                JSON.readTree(create("driver-repair").arguments());
        var draft = (tools.jackson.databind.node.ObjectNode)
                JSON.readTree(args.required("draft").asString());
        args.put("codeMode", "CORE");
        String prefix = "#include \"solution.cpp\"\nint main(){std::cout << ";
        draft.put("judgeTemplate", prefix + "\"broken\n\";}");
        args.put("draft", JSON.writeValueAsString(draft));
        model.answer("", start("DRAFT"));
        model.answer("", call("problem_create", args));
        draft.put("judgeTemplate", prefix + "std::endl;}");
        args.put("draft", JSON.writeValueAsString(draft));
        model.answer("", call("problem_create", args));
        model.answer("已修复并保存。");
        send(path, "创建一份核心代码草稿");
        var state = done(path);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("COMPLETED");
        assertThat(state.at("/actions/1/status").asString()).isEqualTo("FAILED");
        assertThat(state.at("/actions/1/summary").asString()).contains("被换行截断");
        assertThat(model.requests.stream().toList().get(2).toString()).contains("broken", "被换行截断");
        var problem = data(
                "/api/admin/problems/" + state.at("/runs/0/workspace/problemId").asString());
        assertThat(problem.at("/allowedLanguages/0/judgeTemplate").asString()).endsWith("std::endl;}");
    }

    @Test
    void conflictingSlugReusesOnlyTheDraftFromThisWork() throws Exception {
        String original = draft(admin, "slug-used");
        String originalState = data(original).toString();
        var path = assistant("AUTONOMOUS", "problem_create");
        model.answer("", start("DRAFT"));
        model.answer("", create("slug-used"));
        model.answer("", create("slug-retry"));
        model.answer("已另存新题。");
        send(path, "请新建草稿");
        var state = done(path);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("COMPLETED");
        assertThat(state.at("/actions/1/status").asString()).isEqualTo("FAILED");
        assertThat(state.at("/actions/0/status").asString()).isEqualTo("SUCCEEDED");
        assertThat(data(original).toString()).isEqualTo(originalState);
        var retry = model.requests.stream().toList().get(2).toString();
        assertThat(retry).contains("标识已被占用", "原创内容标记", "slug-used", "authoredHere");
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void onlyTruncationKeepsReducedEffortAcrossStepsOfOneWork(boolean truncated) throws Exception {
        var next = connection(
                "https://api.deepseek.com",
                "deepseek-v4-pro",
                KEY,
                data(CONFIG).required("version").asLong());
        admin.request("PUT", CONFIG, next, 200);
        var path = assistant("AUTONOMOUS", "problem_create");
        model.answer("", start("DRAFT"));
        if (truncated) model.truncate();
        else model.disconnect();
        model.answer("", create("retry-light-" + truncated));
        model.answer("已保存。");
        send(path, "新建题目草稿");
        var state = done(path);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("COMPLETED");
        assertThat(state.path("actions")).hasSize(1);
        // 下一份草稿在接单时也发生截断，恢复后首次后台请求仍从 low 开始。
        model.truncate();
        model.answer("", start("DRAFT"));
        model.answer("", create("next-draft-" + truncated));
        model.answer("已另存。");
        send(path, "再新建一份独立草稿");
        var nextWork = done(path);
        assertThat(nextWork.path("actions")).hasSize(2);
        assertThat(nextWork.at("/runs/0/status").asString()).isEqualTo("COMPLETED");
        String afterFailure = truncated ? "none" : "low";
        assertThat(model.requests.stream()
                        .map(r -> r.at("/reasoning/effort").asString())
                        .toList())
                .containsExactly("none", "low", afterFailure, afterFailure, "none", "none", "low", "low");
    }

    @Test
    void missingPermissionProducesAConcreteNextStepInsteadOfLooping() throws Exception {
        var path = assistant("AUTONOMOUS", "problem_create");
        model.answer("", start("PUBLISHED"));
        model.answer("", create("missing-grant"));
        model.answer("已经可以作答了。");
        send(path, "请把新题上线");
        var state = done(path);
        assertThat(model.requests).hasSize(3);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("FAILED");
        assertThat(state.path("messages").toString())
                .contains("私有草稿", "没有保存测试点的权限", "Bot 设置")
                .doesNotContain("已经可以作答了");
    }

    @Test
    void exhaustedCorrectionsNeverDeliverAnEmptyDraftAndExplainTheBlocker() throws Exception {
        String path = assistant("AUTONOMOUS", "problem_create", "testdata_edit");
        model.answer("", start("PUBLISHED"));
        model.answer("", create("undelivered"));
        for (int i = 0; i < 3; i++) model.answer("已经上线啦");
        send(path, "创建一道可提交的题目");
        var state = done(path);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("FAILED");
        assertThat(state.at("/runs/0/workspace/testcaseCount").asInt()).isZero();
        assertThat(state.path("messages").toString()).doesNotContain("已经上线啦").contains("私有草稿", "没有正式测试数据");
        assertThat(state.path("actions")).hasSize(1);
        assertThat(model.requests).hasSize(5);
    }

    @Test
    void partialModelOutputAndDuplicateWritesDoNotRepeatTheActualEffect() throws Exception {
        String path = assistant("AUTONOMOUS", "memory_save");
        var save = call("memory_save", Map.of("text", "偏好简短题面"));
        model.answer("", save);
        model.truncate();
        model.answer("", save);
        model.answer("记住了");
        send(path, "请记住");
        var state = done(path);
        assertThat(state.path("actions")).hasSize(1);
        assertThat(state.at("/messages/1/text").asString()).isEqualTo("记住了");
        assertThat(state.at("/runs/0/outputTokens").asInt()).isEqualTo(146);
        assertThat(state.at("/runs/0/inputTokens").asInt()).isEqualTo(109);
        assertThat(model.requests.toString()).contains("上一次响应中断", "相同操作已成功").doesNotContain("超长响应的部分内容");
    }

    @Test
    void updateInvalidatesPendingApprovalAndOnlyRevisedDecisionCanWrite() throws Exception {
        var path = assistant("COPILOT", "problem_create");
        model.answer("", start("DRAFT"));
        model.answer("", create("old-body"));
        String root = send(path, "请保存私有草稿").required("runId").asString();
        var old = pending(path);
        model.answer(
                "",
                call(
                        "work_update",
                        Map.of(
                                "runId",
                                root,
                                "requirement",
                                "换一个题目版本",
                                "languageIds",
                                NullNode.getInstance(),
                                "publishOnly",
                                false)));
        model.answer("", create("new-body"));
        model.answer("新版草稿已保存。");
        send(path, "请换一个版本");
        var state = expect(path, "/actions/1/status", "CANCELLED");
        assertThat(state.at("/actions/0/status").asString()).isEqualTo("PENDING");
        decide(path, old, true, 409);
        decide(path, state.at("/actions/0"), true, 204);
        var ws = done(path).at("/runs/1/workspace");
        assertThat(data(ROOT + "/" + ws.path("problemId").asString())
                        .path("slug")
                        .asString())
                .isEqualTo("new-body");
        assertThat(ws.path("published").asBoolean()).isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {"problem_set_limits", "problem_publish"})
    void reviewBindsTheEffectiveLimitsEvenWhenTheDataIsUnchanged(String tool) throws Exception {
        String target = draft(admin, "conflict-" + (tool.endsWith("limits") ? "limit" : "publish"));
        String id = target.substring(ROOT.length() + 1);
        var cases = JSON.readTree("""
            {"baseDigest":null,"testcases":[{"name":"one","input":"5 8","output":"13"}]}
            """);
        var digest = admin.patch(target + "/test-data", cases, 200)
                .at("/data/digest")
                .asString();
        var path = assistant("COPILOT", tool);
        model.answer("", start("PUBLISHED"));
        model.answer("", tool.endsWith("limits") ? limits(id) : publish(id));
        send(path, "对这道题设置限制并发布");
        var request = pending(path);
        var manual = JSON.readTree("""
            {"languageId":"cpp","kind":"BASE","cpuNs":900000000,"memoryBytes":268435456,"clockNs":null,"testDataDigest":"%s","expectedCalibrationId":null}
            """.formatted(digest));
        admin.request("PUT", target + "/limits", manual, 204);
        decide(path, request, true, 409);
        assertThat(data(target).path("visibility").asString()).isEqualTo("PRIVATE");
        admin.post(path + "/runs/" + request.path("runId").asString() + "/stop", null, 204);
    }
}
