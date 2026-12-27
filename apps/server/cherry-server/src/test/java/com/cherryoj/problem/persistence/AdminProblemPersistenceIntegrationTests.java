package com.cherryoj.problem.persistence;

import static com.cherryoj.problem.TestArchives.uploadZip;
import static com.cherryoj.problem.persistence.ProblemFixtures.ACTOR;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.contract.States.Difficulty;
import com.cherryoj.contract.States.ProblemStatus;
import com.cherryoj.contract.States.Sort;
import com.cherryoj.contract.States.Visibility;
import com.cherryoj.problem.api.ProblemApiException;
import com.cherryoj.problem.api.ProblemRequests.CreateProblemRequest;
import com.cherryoj.problem.api.ProblemRequests.SampleInput;
import com.cherryoj.problem.api.ProblemRequests.UpdateProblemRequest;
import com.cherryoj.problem.application.AdminProblemService;
import com.cherryoj.problem.application.ProblemAgentEdits;
import com.cherryoj.problem.application.PublicProblemService;
import com.cherryoj.problem.application.TestDataService;
import com.cherryoj.problem.application.TestDataService.PrivateBaseline;
import com.cherryoj.server.CherryServer;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import org.apache.commons.compress.archivers.zip.ZipArchiveEntry;
import org.apache.commons.compress.archivers.zip.ZipArchiveOutputStream;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;
import tools.jackson.databind.ObjectMapper;

@DirtiesContext
@SpringBootTest(classes = CherryServer.class)
@ActiveProfiles("dev")
@Testcontainers(disabledWithoutDocker = true)
class AdminProblemPersistenceIntegrationTests {

    private static final Path STORAGE_ROOT = temporaryRoot();

    @Container
    static final MySQLContainer MYSQL = new MySQLContainer("mysql:8.4")
            .withDatabaseName("cherry_oj_problem_admin")
            .withUsername("cherry")
            .withPassword("test-password");

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", MYSQL::getJdbcUrl);
        registry.add("spring.datasource.username", MYSQL::getUsername);
        registry.add("spring.datasource.password", MYSQL::getPassword);
        registry.add("cherry.problem.test-data.root", () -> STORAGE_ROOT.toString());
        registry.add("cherry.problem.test-data.recovery-enabled", () -> "false");
    }

    @Autowired
    AdminProblemService admin;

    @Autowired
    ProblemAgentEdits edits;

    @Autowired
    ObjectMapper json;

    @Autowired
    PublicProblemService publicProblems;

    @Autowired
    TestDataService testData;

    @Autowired
    JdbcTemplate jdbc;

    @Test
    void visibilityFiltersBothTotalAndRowsBeforePagination() {
        ProblemFixtures.insertPublic(
                jdbc, "filter-visible", "可见性组合", "EASY", "search", LocalDateTime.of(2026, 1, 1, 0, 0));
        for (String slug : List.of("filter-first", "filter-second")) {
            admin.create(new CreateProblemRequest(slug, "可见性组合", Difficulty.EASY, CodeMode.ACM, "cpp"), ACTOR);
        }
        var page = admin.list("可见性组合", ProblemStatus.ACTIVE, Visibility.PRIVATE, 2, 1);
        assertThat(page.totalElements()).isEqualTo(2);
        assertThat(page.totalPages()).isEqualTo(2);
        assertThat(page.items())
                .singleElement()
                .satisfies(item -> assertThat(item.visibility()).isEqualTo(Visibility.PRIVATE));
        assertThat(admin.list("可见性组合", null, Visibility.PUBLIC, 1, 20).items())
                .extracting(item -> item.slug())
                .containsExactly("filter-visible");
        assertThat(admin.list("可见性组合", ProblemStatus.ARCHIVED, Visibility.PRIVATE, 1, 20)
                        .totalElements())
                .isZero();
        assertThat(admin.list("可见性组合", null, null, 1, 20).totalElements()).isEqualTo(3);
    }

    @Test
    void searchMatchesUnicodeTitlesAndLiteralWildcardsAndKeepsSlugCaseSensitivity() {
        var updatedAt = LocalDateTime.of(2026, 1, 1, 0, 0);
        String problemId =
                ProblemFixtures.insertPublic(jdbc, "unicode-search", "组合检索%_专项题目", "EASY", "search", updatedAt);
        ProblemFixtures.insertPublic(jdbc, "search-percent-decoy", "组合检索X_备用题目", "EASY", "search", updatedAt);
        ProblemFixtures.insertPublic(jdbc, "search-underscore-decoy", "组合检索%X备用题目", "EASY", "search", updatedAt);

        assertSearchMatches("专项题目", problemId);
        assertSearchMatches("组合检索%_", problemId);
        assertSearchMatches("unicode-search", problemId);
        assertSearchMatches("UNICODE-SEARCH");
    }

    @Test
    void createSavePreviewConflictAndRollbackAreAtomic() {
        String slug = "managed-" + UUID.randomUUID().toString().substring(0, 8);
        var created =
                admin.create(new CreateProblemRequest(slug, "Managed", Difficulty.EASY, CodeMode.ACM, "cpp"), ACTOR);
        assertThat(created.visibility()).isEqualTo(Visibility.PRIVATE);
        assertThat(created.testData()).isNull();

        UpdateProblemRequest update = new UpdateProblemRequest(
                slug,
                "Managed A+B",
                "statement",
                "input",
                "output",
                "constraints",
                null,
                Difficulty.EASY,
                List.of("入门", "数学"),
                List.of(new SampleInput(1, "1 2\n", "3\n", null), new SampleInput(2, "4 5\n", "9\n", "解释")),
                "int main() {}",
                null,
                0);
        var saved = admin.update(created.id(), update, ACTOR);
        assertThat(saved.rowVersion()).isEqualTo(1);
        assertThat(saved.samples()).extracting(sample -> sample.ordinal()).containsExactly(1, 2);
        assertThat(saved.allowedLanguages().getFirst().starterCode()).isEqualTo("int main() {}");
        assertThat(admin.preview(created.id()).statementMarkdown()).isEqualTo("statement");

        // 同一个 rowVersion 再提交一次：乐观锁拒绝，内容不变
        assertThatThrownBy(() -> admin.update(created.id(), update, ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("ROW_VERSION_CONFLICT"));

        // 样例序号不连续：整次修改回滚，标题、样例都保持原样
        UpdateProblemRequest invalidSamples = new UpdateProblemRequest(
                slug,
                "Should rollback",
                "statement",
                "input",
                "output",
                null,
                null,
                Difficulty.EASY,
                List.of(),
                List.of(new SampleInput(2, "x", "y", null)),
                "",
                null,
                1);
        assertThatThrownBy(() -> admin.update(created.id(), invalidSamples, ACTOR))
                .isInstanceOf(ProblemApiException.class);
        var unchanged = admin.getProblem(created.id());
        assertThat(unchanged.title()).isEqualTo("Managed A+B");
        assertThat(unchanged.samples()).hasSize(2);
        assertThat(unchanged.rowVersion()).isEqualTo(1);

        List<String> actions = jdbc.queryForList("""
                SELECT action FROM problem_audit_event WHERE problem_id = UUID_TO_BIN(?) ORDER BY created_at
                """, String.class, created.id());
        assertThat(actions).containsExactly("PROBLEM_CREATED", "PROBLEM_UPDATED");
        String details = jdbc.queryForObject("""
                SELECT CAST(JSON_ARRAYAGG(detail_json) AS CHAR) FROM problem_audit_event WHERE problem_id = UUID_TO_BIN(?)
                """, String.class, created.id());
        assertThat(details).doesNotContain("int main", "1 2", "statement");
    }

    /** 语言只认平台语言表：没有这一行就不能建题；显示名也从语言表取，改了表就跟着变，代码里不写死任何语言。 */
    @Test
    void problemsUseOnlyPlatformLanguagesAndTheirTableDisplayNames() {
        String slug = "lang-" + UUID.randomUUID().toString().substring(0, 8);
        assertThatThrownBy(() -> admin.create(
                        new CreateProblemRequest(slug, "Unknown", Difficulty.EASY, CodeMode.ACM, "python"), ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("VALIDATION_FAILED"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM problem WHERE slug = ?", Integer.class, slug))
                .isZero();

        var created =
                admin.create(new CreateProblemRequest(slug, "Known", Difficulty.EASY, CodeMode.ACM, "cpp"), ACTOR);
        assertThat(created.allowedLanguages().getFirst().displayName()).isEqualTo("C++");
        jdbc.update("UPDATE language SET display_name = 'C++17' WHERE language_id = 'cpp'");
        try {
            assertThat(admin.getProblem(created.id())
                            .allowedLanguages()
                            .getFirst()
                            .displayName())
                    .isEqualTo("C++17");
        } finally {
            jdbc.update("UPDATE language SET display_name = 'C++' WHERE language_id = 'cpp'");
        }
    }

    /** 驱动代码原地保存：省略或原样提交都不动它的修改时间，只有内容真的变了才更新时间并留下只含指纹的审计。 */
    @Test
    void aCoreDriverKeepsItsTimeUntilItReallyChanges() {
        var created = admin.create(
                new CreateProblemRequest(
                        "core-" + UUID.randomUUID().toString().substring(0, 8),
                        "Core",
                        Difficulty.EASY,
                        CodeMode.CORE,
                        "cpp"),
                ACTOR);
        assertThat(created.codeMode()).isEqualTo(CodeMode.CORE);
        assertThat(created.allowedLanguages().getFirst().judgeTemplate()).isNull();
        assertThat(created.allowedLanguages().getFirst().solutionPrefix())
                .isEqualTo("#include <bits/stdc++.h>\nusing namespace std;\n");

        String driver = "#include \"solution.cpp\"\nint main() { /* driver-canary */ }\n";
        var saved = admin.update(created.id(), coreUpdate(created.slug(), driver, 0), ACTOR);
        assertThat(saved.allowedLanguages().getFirst().judgeTemplate()).isEqualTo(driver);
        LocalDateTime past = LocalDateTime.of(2026, 1, 1, 0, 0);
        jdbc.update(
                "UPDATE problem_language SET judge_template_updated_at = ? WHERE problem_id = UUID_TO_BIN(?)",
                past,
                created.id());

        var omitted = admin.update(created.id(), coreUpdate(created.slug(), null, saved.rowVersion()), ACTOR);
        var same = admin.update(created.id(), coreUpdate(created.slug(), driver, omitted.rowVersion()), ACTOR);
        assertThat(same.allowedLanguages().getFirst().judgeTemplate()).isEqualTo(driver);
        assertThat(templateUpdatedAt(created.id())).isEqualTo(past);

        admin.update(created.id(), coreUpdate(created.slug(), driver + "// v2\n", same.rowVersion()), ACTOR);
        assertThat(templateUpdatedAt(created.id())).isAfter(past);

        String audits = jdbc.queryForObject("""
                SELECT CAST(JSON_ARRAYAGG(detail_json) AS CHAR) FROM problem_audit_event
                WHERE problem_id = UUID_TO_BIN(?) AND action = 'PROBLEM_JUDGE_TEMPLATE_CHANGED'
                """, String.class, created.id());
        assertThat(audits).contains("judgeTemplateSha256").doesNotContain("driver-canary");
        assertThat(jdbc.queryForObject("""
                SELECT COUNT(*) FROM problem_audit_event
                WHERE problem_id = UUID_TO_BIN(?) AND action = 'PROBLEM_JUDGE_TEMPLATE_CHANGED'
                """, Integer.class, created.id())).isEqualTo(2);
    }

    @Test
    void driverCodeIsRejectedForAcmAndCannotBeBlank() {
        var acm = admin.create(
                new CreateProblemRequest(
                        "acm-" + UUID.randomUUID().toString().substring(0, 8),
                        "Acm",
                        Difficulty.EASY,
                        CodeMode.ACM,
                        "cpp"),
                ACTOR);
        assertThat(acm.allowedLanguages().getFirst().solutionPrefix()).isNull();
        assertThatThrownBy(() -> admin.update(acm.id(), coreUpdate(acm.slug(), "int main() {}", 0), ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.getMessage()).contains("ACM 题目没有驱动代码"));

        var core = admin.create(
                new CreateProblemRequest(
                        "core-" + UUID.randomUUID().toString().substring(0, 8),
                        "Core",
                        Difficulty.EASY,
                        CodeMode.CORE,
                        "cpp"),
                ACTOR);
        assertThatThrownBy(() -> admin.update(core.id(), coreUpdate(core.slug(), "  \n", 0), ACTOR))
                .isInstanceOf(ProblemApiException.class);
        assertThat(admin.getProblem(core.id()).rowVersion()).isZero();
    }

    private static UpdateProblemRequest coreUpdate(String slug, String judgeTemplate, long rowVersion) {
        return new UpdateProblemRequest(
                slug,
                "Core",
                "statement",
                "input",
                "output",
                null,
                null,
                Difficulty.EASY,
                List.of(),
                List.of(new SampleInput(1, "1 2\n", "3\n", null)),
                "class Solution {};",
                judgeTemplate,
                rowVersion);
    }

    private LocalDateTime templateUpdatedAt(String problemId) {
        return jdbc.queryForObject(
                "SELECT judge_template_updated_at FROM problem_language WHERE problem_id = UUID_TO_BIN(?)",
                LocalDateTime.class,
                problemId);
    }

    /** 题目没有版本，改了就是改了：公开题目的编辑立即对读者生效，但不能被改成读不懂的样子。 */
    @Test
    void editsToAPublicProblemTakeEffectImmediatelyButCannotBlankTheStatement() {
        String slug = "live-" + UUID.randomUUID().toString().substring(0, 8);
        ProblemFixtures.insertPublic(jdbc, slug, "Live problem", "EASY", "live", LocalDateTime.now(ZoneOffset.UTC));
        var before = admin.getProblem(
                admin.list(slug, null, null, 1, 10).items().getFirst().id());
        assertThat(publicProblems.detail(slug).statementMarkdown()).isEqualTo("statement");

        var edited = admin.update(
                before.id(),
                new UpdateProblemRequest(
                        slug,
                        "Live problem v2",
                        "new statement",
                        "input",
                        "output",
                        null,
                        null,
                        Difficulty.HARD,
                        List.of("live"),
                        List.of(new SampleInput(1, "1", "1", null)),
                        "int main() {}",
                        null,
                        before.rowVersion()),
                ACTOR);

        assertThat(edited.visibility()).isEqualTo(Visibility.PUBLIC);
        assertThat(publicProblems.detail(slug).statementMarkdown()).isEqualTo("new statement");
        assertThat(publicProblems.detail(slug).title()).isEqualTo("Live problem v2");

        assertThatThrownBy(() -> admin.update(
                        before.id(),
                        new UpdateProblemRequest(
                                slug,
                                "Blank",
                                "",
                                "input",
                                "output",
                                null,
                                null,
                                Difficulty.HARD,
                                List.of(),
                                List.of(new SampleInput(1, "1", "1", null)),
                                "",
                                null,
                                edited.rowVersion()),
                        ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("VALIDATION_FAILED"));
        assertThatThrownBy(() -> admin.update(
                        before.id(),
                        new UpdateProblemRequest(
                                slug,
                                "No samples",
                                "statement",
                                "input",
                                "output",
                                null,
                                null,
                                Difficulty.HARD,
                                List.of(),
                                List.of(),
                                "",
                                null,
                                edited.rowVersion()),
                        ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("VALIDATION_FAILED"));
        assertThat(publicProblems.detail(slug).statementMarkdown()).isEqualTo("new statement");
    }

    @Test
    void agentEditsOnlyChangedStatementFieldsAndCanRevertOnceWithOriginalOwnerBotAndVersion() {
        String id = ProblemFixtures.insertPublic(
                jdbc, "agent-live", "原题名", "EASY", "不变标签", LocalDateTime.of(2026, 1, 1, 0, 0));
        var source = agentSource();
        var original = publicProblems.detail("agent-live");
        var patch = json.readTree("""
                {"title":"新题名","difficulty":"HARD","hintMarkdown":"提示","tags":["不变标签"],
                 "samples":[{"ordinal":1,"input":"2\\n","output":"3\\n","explanationMarkdown":"样例说明"}]}
                """);
        var changed = edits.update(source, id, 0, patch);
        assertThat(changed.rowVersion()).isOne();
        assertThat(changed.visibility()).isEqualTo(Visibility.PUBLIC);
        assertThat(publicProblems.detail("agent-live").title()).isEqualTo("新题名");
        assertThat(changed.samples().getFirst().input()).isEqualTo("2\n");
        var summary = edits.describe(ACTOR, source.botId(), source.actionId());
        assertThat(summary.fields()).containsExactlyInAnyOrder("title", "difficulty", "hintMarkdown", "samples");
        assertThat(summary.version()).isOne();
        assertThat(summary.reverted()).isFalse();
        String stored = jdbc.queryForObject("""
                SELECT CAST(JSON_ARRAY(before_json, after_json) AS CHAR)
                FROM problem_agent_edit WHERE action_id = UUID_TO_BIN(?)
                """, String.class, source.actionId());
        assertThat(stored)
                .contains("原题名", "新题名", "样例说明")
                .doesNotContain("不变标签", "int main", "starterCode", "judgeTemplate", "testData", "statementMarkdown");
        var other = UUID.randomUUID().toString();
        assertThat(edits.describe(other, source.botId(), source.actionId())).isNull();
        assertThat(edits.describe(ACTOR, other, source.actionId())).isNull();
        assertThatThrownBy(() -> edits.revert(other, source.botId(), source.actionId(), 1))
                .isInstanceOf(ProblemApiException.class);
        assertThatThrownBy(() -> edits.revert(ACTOR, other, source.actionId(), 1))
                .isInstanceOf(ProblemApiException.class);
        assertThatThrownBy(() -> edits.revert(ACTOR, source.botId(), source.actionId(), 0))
                .isInstanceOf(ProblemApiException.class);
        assertThat(admin.getProblem(id)).isEqualTo(changed);

        edits.revert(ACTOR, source.botId(), source.actionId(), 1);
        edits.revert(ACTOR, source.botId(), source.actionId(), 1);
        assertThat(edits.describe(ACTOR, source.botId(), source.actionId()).reverted())
                .isTrue();
        assertThat(admin.getProblem(id).rowVersion()).isEqualTo(2);
        assertThat(publicProblems.detail("agent-live")).isEqualTo(original);
        String audit = jdbc.queryForObject("""
                SELECT CAST(JSON_ARRAYAGG(detail_json) AS CHAR) FROM problem_audit_event WHERE problem_id = UUID_TO_BIN(?)
                """, String.class, id);
        assertThat(audit).contains(source.actionId(), source.botId()).doesNotContain("原题名", "新题名", "样例说明", "int main");
    }

    @Test
    void agentPublicEditsRejectForbiddenFieldsAndRollbackWhenSnapshotCannotBeRecorded() {
        String id = ProblemFixtures.insertPublic(
                jdbc, "agent-safe", "原题名", "EASY", "标签", LocalDateTime.of(2026, 1, 1, 0, 0));
        var source = agentSource();
        for (String field : List.of(
                "slug",
                "starterCode",
                "judgeTemplate",
                "codeMode",
                "testData",
                "allowedLanguages",
                "visibility",
                "rowVersion",
                "unexpected")) {
            var patch = json.createObjectNode().put("title", "拒绝").put(field, "不可更改");
            assertThatThrownBy(() -> edits.preview(admin.getProblem(id), patch))
                    .isInstanceOf(ProblemApiException.class);
            assertThatThrownBy(() -> edits.update(source, id, 0, patch)).isInstanceOf(ProblemApiException.class);
        }
        assertThatThrownBy(() -> edits.update(source, id, 0, json.readTree("{\"samples\":[]}")))
                .isInstanceOf(ProblemApiException.class);
        assertThatThrownBy(() -> edits.update(source, id, 0, json.readTree("{\"title\":\"原题名\"}")))
                .isInstanceOf(ProblemApiException.class);
        assertThat(edits.describe(ACTOR, source.botId(), source.actionId())).isNull();
        var saved = edits.update(source, id, 0, json.createObjectNode().put("title", "已保存"));
        // 同一 action 不能写入第二份快照。随后插入失败必须连题面、样例与审计一起回滚。
        assertThatThrownBy(() ->
                        edits.update(source, id, 1, json.createObjectNode().put("title", "不能提交")))
                .isInstanceOf(DuplicateKeyException.class);
        assertThat(admin.getProblem(id)).isEqualTo(saved);
        assertThat(jdbc.queryForObject("""
                SELECT COUNT(*) FROM problem_audit_event WHERE problem_id = UUID_TO_BIN(?) AND action = 'PROBLEM_UPDATED'
                """, Integer.class, id)).isOne();
        var manual = admin.update(id, coreUpdate(saved.slug(), null, saved.rowVersion()), ACTOR);
        assertThatThrownBy(() -> edits.revert(ACTOR, source.botId(), source.actionId(), 1))
                .isInstanceOf(ProblemApiException.class);
        assertThatThrownBy(() -> edits.update(
                        agentSource(), id, 1, json.createObjectNode().put("title", "过期修改")))
                .isInstanceOf(ProblemApiException.class);
        assertThat(admin.getProblem(id)).isEqualTo(manual);
        assertThat(edits.describe(ACTOR, source.botId(), source.actionId()).reverted())
                .isFalse();
    }

    @Test
    void agentPublicEditsRejectDraftsArchivedProblemsAndUnexpectedDivergence() {
        var draft = admin.create(
                new CreateProblemRequest("agent-private", "草稿", Difficulty.EASY, CodeMode.ACM, "cpp"), ACTOR);
        var patch = json.createObjectNode().put("title", "新标题");
        assertThatThrownBy(() -> edits.update(agentSource(), draft.id(), 0, patch))
                .isInstanceOf(ProblemApiException.class);
        String id = ProblemFixtures.insertPublic(
                jdbc, "agent-conflict", "原题名", "EASY", "标签", LocalDateTime.of(2026, 1, 1, 0, 0));
        var source = agentSource();
        edits.update(source, id, 0, patch);
        jdbc.update("UPDATE problem SET title = '其他内容' WHERE id = UUID_TO_BIN(?)", id);
        assertThatThrownBy(() -> edits.revert(ACTOR, source.botId(), source.actionId(), 1))
                .isInstanceOf(ProblemApiException.class);
        assertThat(admin.getProblem(id).title()).isEqualTo("其他内容");
        var archived = admin.archive(id, 1, ACTOR);
        assertThatThrownBy(() -> edits.update(agentSource(), id, archived.rowVersion(), patch))
                .isInstanceOf(ProblemApiException.class);
    }

    private static ProblemAgentEdits.Source agentSource() {
        return new ProblemAgentEdits.Source(
                ACTOR,
                UUID.randomUUID().toString(),
                UUID.randomUUID().toString(),
                UUID.randomUUID().toString());
    }

    @Test
    void slugAndUpdateConcurrencyHaveOneWinner() throws Exception {
        String slug = "concurrent-" + UUID.randomUUID().toString().substring(0, 8);
        CountDownLatch start = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(() -> createAfter(start, slug));
            var second = executor.submit(() -> createAfter(start, slug));
            start.countDown();
            assertThat(List.of(first.get(), second.get())).containsExactlyInAnyOrder("CREATED", "SLUG_CONFLICT");
        }

        var problem = admin.create(
                new CreateProblemRequest(
                        "race-" + UUID.randomUUID().toString().substring(0, 8),
                        "Race",
                        Difficulty.EASY,
                        CodeMode.ACM,
                        "cpp"),
                ACTOR);
        CountDownLatch updateStart = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(() -> updateAfter(updateStart, problem.id(), problem.slug(), "first", 0));
            var second = executor.submit(() -> updateAfter(updateStart, problem.id(), problem.slug(), "second", 0));
            updateStart.countDown();
            assertThat(List.of(first.get(), second.get())).containsExactlyInAnyOrder("UPDATED", "ROW_VERSION_CONFLICT");
        }
        assertThat(admin.getProblem(problem.id()).rowVersion()).isEqualTo(1);
    }

    @Test
    void archiveKeepsTheProblemAndImmediatelyRemovesPublicRead() {
        String slug = "archive-" + UUID.randomUUID().toString().substring(0, 8);
        ProblemFixtures.insertPublic(
                jdbc, slug, "Published fixture", "MEDIUM", "fixture", LocalDateTime.now(ZoneOffset.UTC));
        var before = admin.getProblem(
                admin.list(slug, null, null, 1, 10).items().getFirst().id());
        assertThat(publicProblems.detail(slug).title()).isEqualTo("Published fixture");

        var archived = admin.archive(before.id(), before.rowVersion(), ACTOR);

        assertThat(archived.status().name()).isEqualTo("ARCHIVED");
        assertThat(archived.samples()).isNotEmpty();
        assertThatThrownBy(() -> publicProblems.detail(slug))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("PROBLEM_NOT_FOUND"));
    }

    @Test
    void deletingANeverPublishedProblemKeepsInFlightTestDataReadable() throws Exception {
        var draft = admin.create(
                new CreateProblemRequest(
                        "draft-" + UUID.randomUUID().toString().substring(0, 8),
                        "Draft",
                        Difficulty.EASY,
                        CodeMode.ACM,
                        "cpp"),
                ACTOR);
        var uploaded = testData.upload(draft.id(), uploadZip(zip()), ACTOR, new PrivateBaseline(null));
        Path address = Path.of(testData.forJudging(draft.id()).location());
        assertThat(address).isDirectory();
        assertThat(uploaded.digest()).matches("[a-f0-9]{64}");

        admin.delete(draft.id(), admin.getProblem(draft.id()).rowVersion());

        assertThatThrownBy(() -> admin.getProblem(draft.id()))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("PROBLEM_NOT_FOUND"));
        // 题目和审计立即消失，已经领取的地址由回收任务延后清理。
        assertThat(jdbc.queryForObject(
                        "SELECT COUNT(*) FROM problem_audit_event WHERE problem_id = UUID_TO_BIN(?)",
                        Integer.class,
                        draft.id()))
                .isZero();
        assertThat(Files.readString(address.resolve("testdata.json"))).contains(uploaded.digest());

        String slug = "never-delete-" + UUID.randomUUID().toString().substring(0, 8);
        ProblemFixtures.insertPublic(jdbc, slug, "Published", "EASY", "x", LocalDateTime.now(ZoneOffset.UTC));
        var published = admin.getProblem(
                admin.list(slug, null, null, 1, 10).items().getFirst().id());
        assertThatThrownBy(() -> admin.delete(published.id(), published.rowVersion()))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("RESOURCE_STATE_CONFLICT"));
        // 公开过的题目哪怕转回私有也不能删：它可能已经有提交
        assertThat(admin.getProblem(published.id()).slug()).isEqualTo(slug);
    }

    private void assertSearchMatches(String query, String... expectedIds) {
        var adminPage = admin.list(query, null, null, 1, 10);
        assertThat(adminPage.totalElements()).as("Admin count for %s", query).isEqualTo(expectedIds.length);
        assertThat(adminPage.items())
                .extracting(problem -> problem.id())
                .as("Admin results for %s", query)
                .containsExactly(expectedIds);

        var publicPage = publicProblems.list(null, query, null, null, null, null, Sort.UPDATED_DESC, null, 10);
        assertThat(publicPage.items())
                .extracting(problem -> problem.problemId())
                .as("Public results for %s", query)
                .containsExactly(expectedIds);
    }

    private String createAfter(CountDownLatch start, String slug) throws Exception {
        start.await();
        try {
            admin.create(new CreateProblemRequest(slug, "Race", Difficulty.EASY, CodeMode.ACM, "cpp"), ACTOR);
            return "CREATED";
        } catch (ProblemApiException error) {
            return error.code();
        }
    }

    private String updateAfter(CountDownLatch start, String problemId, String slug, String title, long rowVersion)
            throws Exception {
        start.await();
        try {
            admin.update(
                    problemId,
                    new UpdateProblemRequest(
                            slug,
                            title,
                            "s",
                            "i",
                            "o",
                            null,
                            null,
                            Difficulty.EASY,
                            List.of(),
                            List.of(),
                            "",
                            null,
                            rowVersion),
                    ACTOR);
            return "UPDATED";
        } catch (ProblemApiException error) {
            return error.code();
        }
    }

    private static byte[] zip() throws Exception {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        try (ZipArchiveOutputStream archive = new ZipArchiveOutputStream(output)) {
            for (String[] file : new String[][] {{"1.in", "1 2\n"}, {"1.out", "3\n"}}) {
                archive.putArchiveEntry(new ZipArchiveEntry(file[0]));
                archive.write(file[1].getBytes(StandardCharsets.UTF_8));
                archive.closeArchiveEntry();
            }
        }
        return output.toByteArray();
    }

    private static Path temporaryRoot() {
        try {
            return Files.createTempDirectory("cherry-admin-problem-");
        } catch (Exception error) {
            throw new ExceptionInInitializerError(error);
        }
    }
}
