package com.cherryoj.problem.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.contract.States.Difficulty;
import com.cherryoj.contract.States.Sort;
import com.cherryoj.error.FailureKind;
import com.cherryoj.problem.api.ProblemApiException;
import com.cherryoj.problem.api.PublicProblemDtos.LanguageSummary;
import com.cherryoj.problem.api.PublicProblemDtos.ProblemDetail;
import com.cherryoj.problem.application.PublicProblemService;
import com.cherryoj.server.CherryServer;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.annotation.Transactional;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;
import tools.jackson.databind.ObjectMapper;

@DirtiesContext
@SpringBootTest(
        classes = CherryServer.class,
        properties = {
            "cherry.problem.test-data.root=${java.io.tmpdir}/cherry-oj-public-problem-testdata",
            "cherry.problem.test-data.recovery-enabled=false"
        })
@ActiveProfiles("dev")
@Testcontainers(disabledWithoutDocker = true)
class ProblemPersistenceIntegrationTests {

    @Container
    static final MySQLContainer MYSQL = new MySQLContainer("mysql:8.4")
            .withDatabaseName("cherry_oj_problem")
            .withUsername("cherry")
            .withPassword("test-password");

    @DynamicPropertySource
    static void mysqlProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", MYSQL::getJdbcUrl);
        registry.add("spring.datasource.username", MYSQL::getUsername);
        registry.add("spring.datasource.password", MYSQL::getPassword);
    }

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    PublicProblemService problems;

    @Autowired
    ObjectMapper json;

    @BeforeAll
    static void developmentStartsWithoutExamples(@Autowired JdbcTemplate jdbc) {
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM problem", Integer.class))
                .isZero();
    }

    @Test
    @Transactional
    void directoryIncludesRegisteredLanguagesWithoutAnyProblemOrJudge() {
        jdbc.update(
                "INSERT INTO language (language_id, display_name, solution_prefix, updated_at) VALUES (?, ?, ?, NOW(6))",
                "retired",
                "历史语言",
                "private prefix\n");
        var directory = problems.languageDirectory();
        assertThat(directory.items()).extracting(LanguageSummary::id).isSorted().doesNotHaveDuplicates();
        assertThat(directory.items())
                .contains(new LanguageSummary("cpp", "C++"), new LanguageSummary("retired", "历史语言"));
        assertThat(json.writeValueAsString(directory))
                .doesNotContain("solutionPrefix", "starterCode", "problemId", "private prefix");
    }

    @Test
    void publicQueriesRespectWhitelist() throws Exception {
        Integer tableCount = jdbc.queryForObject("""
                SELECT COUNT(*) FROM information_schema.tables
                WHERE table_schema = DATABASE()
                  AND table_name IN ('problem', 'problem_sample', 'problem_language', 'problem_audit_event')
                """, Integer.class);
        assertThat(tableCount).isEqualTo(4);
        // 题目没有版本：版本表不存在，数据库里也不存测试数据的指纹、清单或存储位置
        assertThat(jdbc.queryForObject("""
                SELECT COUNT(*) FROM information_schema.tables
                WHERE table_schema = DATABASE() AND table_name IN ('problem_version', 'test_data_version')
                """, Integer.class)).isZero();
        assertThat(jdbc.queryForObject("""
                SELECT COUNT(*) FROM information_schema.columns
                WHERE table_schema = DATABASE() AND table_name = 'problem'
                  AND (column_name LIKE '%version_id' OR column_name IN ('test_data_digest', 'manifest_json', 'storage_ref'))
                """, Integer.class)).isZero();

        ProblemFixtures.insertPublic(jdbc, "a-plus-b", "A+B Problem", "EASY", "入门", LocalDateTime.now(ZoneOffset.UTC));

        var page = problems.list(
                null, "A+B", Difficulty.EASY, List.of("入门"), CodeMode.ACM, "cpp", Sort.UPDATED_DESC, null, 20);
        assertThat(page.items()).hasSize(1);
        ProblemDetail detail = problems.detail("a-plus-b");
        assertThat(detail.samples()).hasSize(1);
        assertThat(detail.allowedLanguages())
                .extracting(language -> language.id())
                .containsExactly("cpp");

        jdbc.update("""
                UPDATE problem_language SET judge_template = 'HIDDEN_CANARY', judge_template_updated_at = UTC_TIMESTAMP(6)
                WHERE problem_id = UUID_TO_BIN(?) AND language_id = 'cpp'
                """, detail.problemId());
        assertThat(json.writeValueAsString(problems.detail("a-plus-b")))
                .doesNotContain("HIDDEN_CANARY", "judgeTemplate", "testData", "testDataLocation", "storageRef");

        // 数据库约束：公开的题目必须有测试数据地址和首次公开时间
        assertThatThrownBy(() -> jdbc.update("""
                INSERT INTO problem
                    (id, slug, visibility, status, code_mode, title, statement_markdown,
                     input_description_markdown, output_description_markdown, difficulty, tags_json,
                     checker_type, created_by, created_at, updated_at, row_version)
                VALUES (UUID_TO_BIN(UUID()), 'invalid-public', 'PUBLIC', 'ACTIVE', 'ACM', 't', 's', 'i', 'o',
                        'EASY', JSON_ARRAY(), 'DEFAULT', UUID_TO_BIN(UUID()), UTC_TIMESTAMP(6), UTC_TIMESTAMP(6), 0)
                """)).isInstanceOf(DataAccessException.class);

        List<Map<String, Object>> plan = jdbc.queryForList("""
                EXPLAIN SELECT p.id
                FROM problem p FORCE INDEX (idx_problem_listing)
                WHERE p.visibility = 'PUBLIC' AND p.status = 'ACTIVE'
                ORDER BY p.updated_at DESC, p.id DESC LIMIT 21
                """);
        assertThat(plan.stream().map(row -> String.valueOf(row.get("key")))).contains("idx_problem_listing");
    }

    @Test
    void exactIdStillRequiresPublicActiveProblemAndAllOtherFilters() {
        String id = ProblemFixtures.insertPublic(
                jdbc, "history-link", "历史提交", "MEDIUM", "history", LocalDateTime.of(2026, 11, 19, 16, 0));
        var sort = Sort.UPDATED_DESC;
        var visible = problems.list(id, null, null, null, null, null, sort, null, 20);
        assertThat(visible.items()).extracting(item -> item.slug()).containsExactly("history-link");
        assertThat(visible.hasMore()).isFalse();
        assertThat(problems.list(id, "other", null, null, null, null, sort, null, 20)
                        .items())
                .isEmpty();

        jdbc.update("UPDATE problem SET visibility = 'PRIVATE' WHERE id = UUID_TO_BIN(?)", id);
        assertThat(problems.list(id, null, null, null, null, null, sort, null, 20)
                        .items())
                .isEmpty();
        jdbc.update("UPDATE problem SET status = 'ARCHIVED', visibility = 'PUBLIC' WHERE id = UUID_TO_BIN(?)", id);
        assertThat(problems.list(id, null, null, null, null, null, sort, null, 20)
                        .items())
                .isEmpty();
    }

    @Test
    void titleCursorKeepsTheDatabaseOrderForLongTitlesAndRefusesMovedAnchors() {
        // 与真实翻页相同，每次 list 单独开启事务，避免同一 MyBatis 会话缓存上一次查询的标题。
        var time = LocalDateTime.of(2026, 8, 29, 1, 0);
        String tag = "long-title";
        List<String> expected = new ArrayList<>();
        for (String title : List.of("题".repeat(512), "🍒".repeat(512), "\"\\\n\t".repeat(128))) {
            var a = ProblemFixtures.insertPublic(jdbc, "title-a-" + expected.size(), title, "MEDIUM", tag, time);
            var b = ProblemFixtures.insertPublic(jdbc, "title-b-" + expected.size(), title, "MEDIUM", tag, time);
            expected.addAll(List.of(a, b));
        }
        var order = jdbc.queryForList("""
                SELECT BIN_TO_UUID(id) FROM problem WHERE JSON_CONTAINS(tags_json, JSON_QUOTE(?))
                ORDER BY title, id
                """, String.class, tag);
        assertThat(order).containsExactlyInAnyOrderElementsOf(expected);
        var tags = List.of(tag);
        String cursor = null;
        List<String> cursors = new ArrayList<>();
        for (String id : order) {
            var page = problems.list(null, null, null, tags, null, null, Sort.TITLE_ASC, cursor, 1);
            assertThat(page.items()).extracting(item -> item.problemId()).containsExactly(id);
            cursor = page.nextCursor();
            if (!id.equals(order.getLast())) assertThat(cursor).isNotBlank().hasSizeLessThanOrEqualTo(2048);
            cursors.add(cursor);
        }
        assertThat(cursor).isNull();
        jdbc.update("UPDATE problem SET title = 'new title' WHERE id = UUID_TO_BIN(?)", order.get(0));
        jdbc.update("UPDATE problem SET status = 'ARCHIVED' WHERE id = UUID_TO_BIN(?)", order.get(1));
        jdbc.update("UPDATE problem SET visibility = 'PRIVATE' WHERE id = UUID_TO_BIN(?)", order.get(2));
        for (String originalCursor : cursors.subList(0, 3)) {
            assertThatThrownBy(
                            () -> problems.list(null, null, null, tags, null, null, Sort.TITLE_ASC, originalCursor, 1))
                    .isInstanceOfSatisfying(ProblemApiException.class, error -> {
                        assertThat(error.kind()).isEqualTo(FailureKind.MALFORMED);
                        assertThat(error.code()).isEqualTo("INVALID_CURSOR");
                    });
        }
    }

    @Test
    void keysetPaginationHandlesEqualTimestampsAndConcurrentNewerRows() {
        LocalDateTime sharedTime = LocalDateTime.of(2026, 8, 29, 1, 0);
        for (int index = 0; index < 25; index++) {
            ProblemFixtures.insertPublic(
                    jdbc,
                    "page-" + String.format("%02d", index),
                    "page-" + String.format("%02d", index),
                    "MEDIUM",
                    "pagination",
                    sharedTime);
        }

        // 分页途中插入的新题不应出现在后续页面。
        int publicBeforePaging = jdbc.queryForObject(
                "SELECT COUNT(*) FROM problem WHERE visibility = 'PUBLIC' AND status = 'ACTIVE'", Integer.class);
        var first = problems.list(null, null, null, null, null, null, Sort.UPDATED_DESC, null, 10);
        assertThat(first.items()).hasSize(10);
        assertThat(first.hasMore()).isTrue();

        ProblemFixtures.insertPublic(
                jdbc,
                "newer-during-pagination",
                "newer-during-pagination",
                "MEDIUM",
                "pagination",
                LocalDateTime.now(ZoneOffset.UTC).plusMinutes(1));

        List<String> seen = new ArrayList<>(
                first.items().stream().map(item -> item.problemId()).toList());
        String cursor = first.nextCursor();
        while (cursor != null) {
            var page = problems.list(null, null, null, null, null, null, Sort.UPDATED_DESC, cursor, 10);
            seen.addAll(page.items().stream().map(item -> item.problemId()).toList());
            cursor = page.nextCursor();
        }
        assertThat(seen).hasSize(publicBeforePaging);
        assertThat(new HashSet<>(seen)).hasSize(publicBeforePaging);

        var filtered = problems.list(
                null, null, Difficulty.MEDIUM, List.of("pagination"), CodeMode.ACM, "cpp", Sort.TITLE_ASC, null, 100);
        assertThat(filtered.items()).hasSize(26);
        assertThat(filtered.items()).extracting(item -> item.title()).isSorted();
    }
}
