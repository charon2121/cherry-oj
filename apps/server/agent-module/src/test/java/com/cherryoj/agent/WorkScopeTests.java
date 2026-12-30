package com.cherryoj.agent;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.cherryoj.agent.AgentDtos.Message;
import com.cherryoj.agent.AgentDtos.Tool;
import com.cherryoj.agent.AgentDtos.Workspace;
import com.cherryoj.agent.AgentRows.Work;
import com.cherryoj.agent.Tools.Entry;
import com.cherryoj.agent.Tools.Input;
import com.cherryoj.agent.Tools.Scope;
import com.cherryoj.agent.persistence.AgentMapper;
import com.cherryoj.contract.States.AgentDelivery;
import com.cherryoj.contract.States.AgentRole;
import com.cherryoj.contract.States.AgentRunStatus;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class WorkScopeTests {
    private static final String A = "018fd622-3f07-7fa9-9143-8118acb5d988";
    private static final String B = "018fd622-3f07-7fa9-9143-8118acb5d989";
    private final JsonMapper json = JsonMapper.builder().build();
    private final AgentMapper db = mock(AgentMapper.class);
    private final ProblemDelivery delivery = mock(ProblemDelivery.class);
    private final WorkScope goals = new WorkScope(new AgentStore(db, null, null, json, null, null), delivery);

    @BeforeEach
    void catalog() {
        when(delivery.languageNames())
                .thenReturn(Map.of("c", "C", "cpp", "C++", "jvm", "Java 21", "runtime", "Rust 1.80"));
    }

    private void user(String text) {
        when(db.inputs("chat", "task", 5L))
                .thenReturn(List.of(new Message("id", 5, AgentRole.USER, text, null, null, "task", Instant.EPOCH)));
    }

    private Workspace workspace(String id, List<String> languages) {
        return new Workspace(
                1, "plan", List.of(), "", AgentDelivery.READY, id, 0, false, false, false, null, languages, List.of());
    }

    private Work run(Workspace workspace, String issue) {
        return run("task", null, workspace, issue);
    }

    private Work run(String id, String parent, Workspace workspace, String issue) {
        return new Work(
                id,
                "chat",
                parent,
                "task",
                0,
                "objective",
                AgentRunStatus.RUNNING,
                1,
                0,
                0,
                Instant.EPOCH,
                Instant.EPOCH,
                workspace == null && parent == null,
                5L,
                workspace == null ? null : json.writeValueAsString(workspace),
                issue == null ? 0 : 1,
                issue,
                false,
                null,
                false);
    }

    private Work intake() {
        return run(null, null);
    }

    private Work requireReview(JsonNode args) {
        var issue = assertThrows(AgentException.class, () -> goals.requested(intake(), 5, args, null));
        return run(null, issue.getMessage());
    }

    private JsonNode start(String objective, String goal, List<String> ids) {
        return json.createObjectNode()
                .put("objective", objective)
                .put("delivery", goal)
                .set("languageIds", json.valueToTree(ids));
    }

    @Test
    void neverSilentlyInheritsEveryLanguageWhenSourceAndObjectiveNameOne() {
        String source = "只验收 C 语言的驱动，题号 " + A;
        user(source);
        for (var delivery : List.of("READY", "PUBLISHED")) {
            var unresolved = start(source, delivery, null);
            var reviewed = requireReview(unresolved);
            assertThrows(AgentException.class, () -> goals.requested(reviewed, 5, unresolved, null));
            assertThrows(
                    AgentException.class,
                    () -> goals.requested(reviewed, 5, start(source, delivery, List.of("c", "jvm")), null));
        }
        var reviewed = requireReview(start(source, "GENERAL", null));
        var expanded = json.createObjectNode()
                .put("objective", source)
                .put("plan", source)
                .put("delivery", "READY");
        expanded.putArray("languageIds");
        assertThrows(AgentException.class, () -> goals.requested(reviewed, 5, expanded, null));
        assertThrows(
                AgentException.class, () -> goals.requested(reviewed, 5, start("核对驱动", "READY", List.of("jvm")), null));
        for (String kind : List.of("GENERAL", "READY")) {
            assertThrows(AgentException.class, () -> goals.requested(reviewed, 5, start(source, kind, null), null));
            assertThrows(
                    AgentException.class, () -> goals.requested(reviewed, 5, start(source, kind, List.of()), null));
            assertThrows(AgentException.class, () -> goals.requested(reviewed, 5, start("核对驱动", kind, null), null));
        }
        assertEquals(List.of("c"), goals.requested(reviewed, 5, start(source, "READY", List.of("c")), null));
    }

    @Test
    void languageMentionsMayDescribeHelpersOrExamplesRatherThanBoundTargets() {
        user("给 " + A + " 写一个 C++ 验证程序");
        var helper = start("给 " + A + " 写 C++ 验证程序", "GENERAL", null);
        assertThrows(AgentException.class, () -> goals.requested(run(null, "其他纠正"), 5, helper, null));
        var reviewed = requireReview(helper);
        assertThrows(AgentException.class, () -> goals.requested(reviewed, 5, helper, null));
        var clarified = json.createObjectNode()
                .put("objective", "为 " + A + " 写验证程序")
                .put("plan", "用 C++ 编写辅助程序")
                .put("delivery", "GENERAL")
                .putNull("languageIds");
        assertNull(goals.requested(reviewed, 5, clarified, null));
        user("以 Java 为基准，全部可用语言都要覆盖");
        var all = start("覆盖全部语言，Java 作基准", "READY", List.of());
        assertEquals(List.of(), goals.requested(requireReview(all), 5, all, null));
    }

    @Test
    void usesCatalogLabelsAndDoesNotTreatSubstringsOrAuxiliaryProgramsAsTargets() {
        user("验证 C++，AC 后处理下一步");
        assertEquals(
                List.of("cpp"), goals.requested(intake(), 5, start("验证 C++，等待 AC", "READY", List.of("cpp")), null));
        assertThrows(
                AgentException.class, () -> goals.requested(intake(), 5, start("验证 C++", "READY", List.of("c")), null));
        user("用 C++ 写辅助程序，验收 Rust。");
        assertEquals(
                List.of("runtime"), goals.requested(intake(), 5, start("验收Rust", "READY", List.of("runtime")), null));
        assertThrows(AgentException.class, () -> goals.requested(intake(), 5, start("验收Rust", "READY", null), null));
        user("在 JavaScript 中使用 map，输出 AC");
        assertNull(goals.requested(intake(), 5, start("JavaScript 和 AC", "DRAFT", null), null));
    }

    @Test
    void preservesNewExistingAndRevisedGoalDefaults() {
        user("核对题目");
        when(delivery.targets(A, false)).thenReturn(List.of("c"));
        when(delivery.targets(A, true)).thenReturn(List.of("c", "runtime"));
        var initial = goals.requested(intake(), 5, start("核对题目", "READY", null), null);
        assertNull(initial);
        assertEquals(List.of("c"), goals.boundTargets(workspace(null, initial), A, false));
        assertEquals(List.of("c", "runtime"), goals.boundTargets(workspace(null, initial), A, true));
        var previous = workspace(A, List.of("runtime"));
        var revision = json.createObjectNode().put("requirement", "保留当前范围").putNull("languageIds");
        assertEquals(List.of("runtime"), goals.requested(intake(), 5, revision, previous));
        revision.putArray("languageIds");
        assertEquals(List.of("c", "runtime"), goals.requested(intake(), 5, revision, previous));
        user("再加 Java");
        revision.put("requirement", "再加 Java")
                .putArray("languageIds")
                .add("runtime")
                .add("jvm");
        assertEquals(List.of("runtime", "jvm"), goals.requested(intake(), 5, revision, previous));
    }

    @Test
    void incrementalGoalCanRetainOtherLanguagesWithoutReplacingTheRequestedOne() {
        user("增加 Rust");
        var retained = start("补齐语言", "DRAFT", List.of("runtime", "jvm"));
        assertEquals(List.of("runtime", "jvm"), goals.requested(intake(), 5, retained, null));
        assertThrows(
                AgentException.class, () -> goals.requested(intake(), 5, start("补齐语言", "DRAFT", List.of("jvm")), null));
        user("只验收 Rust，题号 " + A);
        assertThrows(AgentException.class, () -> goals.requested(intake(), 5, retained, null));
    }

    @Test
    void revisionsInheritExplicitTargetsWithoutRequestingANonexistentPlan() {
        user("给 " + A + " 用 Java 做基准，其他要求不变。");
        var update = json.createObjectNode().put("requirement", "用 Java 做基准").putNull("languageIds");
        var current = workspace(A, List.of("runtime"));
        assertEquals(List.of("runtime"), goals.requested(intake(), 5, update, current));
        update.putArray("languageIds").add("runtime");
        assertEquals(List.of("runtime"), goals.requested(intake(), 5, update, current));
        verify(delivery, never()).languageNames();
        user("给 " + A + " 用 Java 做基准，覆盖全部语言。");
        when(delivery.targets(A, true)).thenReturn(List.of("jvm", "runtime"));
        update.put("requirement", "覆盖全部可用语言").putArray("languageIds");
        assertEquals(List.of("jvm", "runtime"), goals.requested(intake(), 5, update, current));
        update.putArray("languageIds").add("cpp");
        assertThrows(AgentException.class, () -> goals.requested(intake(), 5, update, current));
    }

    private void guard(Workspace ws, String name, boolean approval, JsonNode args) {
        guard(run(ws, null), name, approval, args);
    }

    private void guard(Work run, String name, boolean approval, JsonNode args) {
        var entry = new Entry(new Tool(name, name, "group", "", approval), null, null, null, null, null, null);
        goals.requireTarget(entry, new Input(new Scope("owner", null, run), args, null));
    }

    @Test
    void delegatedWritesUseRootScopeEvenWhenChildHasNoWorkspace() {
        var child = run("child", "task", null, null);
        var args = json.createObjectNode().put("problemId", B).put("languageId", "c");
        guard(child, "problem_read", false, args);
        assertThrows(AgentException.class, () -> guard(child, "problem_set_limits", true, args));
        var settled = mock(Work.class);
        when(db.run("chat", "task")).thenReturn(settled);
        assertEquals(
                "AGENT_CHANGED",
                assertThrows(AgentException.class, () -> goals.owner(child)).code());
        var nested = run("nested", "child", null, null);
        var root = run(workspace(null, List.of("c")), null);
        when(db.run("chat", "task")).thenReturn(root);
        assertSame(root, goals.owner(root));
        assertSame(root, goals.owner(nested));
        user("仅处理 " + A);
        assertThrows(AgentException.class, () -> guard(child, "problem_set_limits", true, args));
        when(db.run("chat", "task")).thenReturn(run(workspace(A, List.of("c")), null));
        assertThrows(AgentException.class, () -> guard(child, "problem_set_limits", true, args));
        args.put("problemId", A);
        guard(child, "problem_set_limits", true, args);
        args.put("languageId", "jvm");
        assertThrows(AgentException.class, () -> guard(child, "problem_set_limits", true, args));
        var draft = json.createObjectNode().put("problemId", A).put("draft", "{\"title\":\"标题\"}");
        guard(child, "problem_update", true, draft);
        for (var field : List.of("starterCode", "judgeTemplate")) {
            draft.put("draft", json.createObjectNode().put(field, "code").toString());
            assertThrows(AgentException.class, () -> guard(child, "problem_update", true, draft));
        }
        assertThrows(AgentException.class, () -> guard(child, "problem_create", true, json.createObjectNode()));
    }

    @Test
    void verifiesTheOriginalObjectBeforeBindingAndChecksTheBoundObjectBeforeWriting() {
        user("核对 " + A);
        assertThrows(AgentException.class, () -> goals.requested(intake(), 5, start("核对 " + B, "READY", null), null));
        var other = json.createObjectNode().put("problemId", B);
        var unbound = workspace(null, List.of("c"));
        assertThrows(AgentException.class, () -> guard(unbound, "problem_check", false, other));
        assertThrows(AgentException.class, () -> guard(unbound, "testdata_verify", true, other));
        guard(unbound, "problem_read", false, other);
        user("应用 " + A + " 的候选 " + B);
        guard(
                unbound,
                "testdata_apply",
                true,
                json.createObjectNode().put("problemId", A).put("jobId", B));
        assertThrows(AgentException.class, () -> guard(workspace(A, List.of("c")), "problem_set_limits", true, other));
    }

    @Test
    void cannotRedirectAnAlreadyBoundWorkThroughARevision() {
        user("改为只处理 " + B);
        var revision = json.createObjectNode().put("requirement", "仅处理 " + B).putNull("languageIds");
        assertThrows(AgentException.class, () -> goals.requested(intake(), 5, revision, workspace(A, List.of("c"))));
    }

    @Test
    void usesTheLatestExplicitObjectFromAcceptedMessagesOnly() {
        var sources = List.of(5L, 8L, 10L);
        var ws = new Workspace(
                1,
                "plan",
                List.of(),
                "",
                AgentDelivery.READY,
                null,
                0,
                false,
                false,
                false,
                null,
                List.of("c"),
                List.of(),
                null,
                sources,
                null);
        when(db.sourceTexts("chat", sources)).thenReturn(List.of("保持其他要求", "仅处理 " + B, "只核对 " + A));
        guard(ws, "problem_check", false, json.createObjectNode().put("problemId", B));
        assertThrows(
                AgentException.class,
                () -> guard(ws, "problem_check", false, json.createObjectNode().put("problemId", A)));
    }

    @Test
    void checksSideEffectsAtEveryLanguageLocationAndAllowsReadOnlyQueries() {
        var ws = workspace(A, List.of("c"));
        var args = json.createObjectNode().put("problemId", A).put("languageId", "jvm");
        guard(ws, "problem_limits", false, args);
        for (String tool : List.of(
                "problem_create", "problem_set_limits", "problem_verify_driver", "testdata_generate", "code_run"))
            assertThrows(AgentException.class, () -> guard(ws, tool, true, args));
        args.put("languageId", "c");
        guard(ws, "problem_verify_driver", true, args);
        var batch = json.createObjectNode().put("problemId", A);
        batch.putArray("languages").addObject().put("languageId", "jvm");
        assertThrows(AgentException.class, () -> guard(ws, "problem_set_languages", true, batch));
        assertThrows(
                AgentException.class, () -> guard(ws, "authoring_build", true, args.put("input", batch.toString())));
        assertThrows(
                AgentException.class,
                () -> guard(ws, "calibration_run", true, args.put("request", "{\"languageId\":\"jvm\"}")));
    }
}
