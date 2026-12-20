package com.cherryoj.problemservice.persistence;

import static com.cherryoj.problemservice.persistence.ProblemFixtures.ACTOR;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;

import com.cherryoj.identity.token.CallUser;
import com.cherryoj.problemservice.api.AdminProblemDtos.CodeMode;
import com.cherryoj.problemservice.api.AdminProblemDtos.CreateProblemRequest;
import com.cherryoj.problemservice.api.AdminProblemDtos.Difficulty;
import com.cherryoj.problemservice.api.AdminProblemDtos.ProblemLanguageInput;
import com.cherryoj.problemservice.api.AdminProblemDtos.ReplaceProblemLanguagesRequest;
import com.cherryoj.problemservice.api.AdminProblemDtos.Visibility;
import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.application.AdminProblemService;
import com.cherryoj.problemservice.application.ProblemPackageService;
import com.cherryoj.problemservice.integration.judging.JudgingClient;
import com.cherryoj.problemservice.integration.judging.JudgingDtos.LanguageLimits;
import com.cherryoj.problemservice.integration.judging.JudgingDtos.LanguageLimitsList;
import com.cherryoj.problemservice.storage.TestDataMetadata;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.containers.MySQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

@SpringBootTest
@ActiveProfiles("dev")
@Testcontainers(disabledWithoutDocker = true)
class ProblemPackagePersistenceIntegrationTests {
    @Container
    static final MySQLContainer<?> MYSQL = new MySQLContainer<>("mysql:8.4").withCommand("--max-allowed-packet=1M");

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) throws IOException {
        Path root = Files.createTempDirectory("package-persistence-");
        registry.add("spring.datasource.url", MYSQL::getJdbcUrl);
        registry.add("spring.datasource.username", MYSQL::getUsername);
        registry.add("spring.datasource.password", MYSQL::getPassword);
        registry.add("cherry.problem.test-data.root", root::toString);
        registry.add("cherry.problem.test-data.recovery-enabled", () -> "false");
    }

    @Autowired
    AdminProblemService admin;

    @Autowired
    ProblemPackageService packages;

    @Autowired
    ObjectMapper json;

    @Autowired
    JdbcTemplate jdbc;

    @MockitoBean
    JudgingClient judging;

    private ObjectNode fixture() {
        var original = admin.create(
                new CreateProblemRequest(
                        "source-" + UUID.randomUUID(), "带私有材料的题", Difficulty.EASY, CodeMode.CORE, "cpp"),
                ACTOR);
        var envelope = packages.buildMaterials(original.id());
        var p = (ObjectNode) envelope.get("problem");
        p.put("statementMarkdown", "\uFEFF示例  \r\n");
        var languages = (ArrayNode) p.get("languages");
        var cpp = (ObjectNode) languages.get(0);
        cpp.put("referenceSource", "// private reference\r\n");
        cpp.put("judgeTemplate", "// private driver\n");
        var inactive = cpp.deepCopy();
        inactive.put("id", "c");
        inactive.put("allowed", false);
        inactive.put("starterCode", "// dormant\r\n");
        languages.insert(0, inactive);
        var hints = (ArrayNode) p.get("limitHints");
        hints.addObject()
                .put("kind", "BASE")
                .put("languageId", "removed-language")
                .put("cpuNs", Long.MAX_VALUE)
                .put("memoryBytes", 2)
                .putNull("clockNs");
        var data = envelope.putObject("testData");
        data.put("digest", "70affe3eac90c681ccc5d31a5b99b5da92666b85bf1c3224888004adb83e2c16");
        var cases = data.putArray("testcases");
        cases.addObject().put("name", "sample").put("input", "2 3\n").put("output", "5\n");
        cases.addObject().put("name", "negative").put("input", "-3 -2\n").put("output", "-5\n");
        return envelope;
    }

    @Test
    void importsToPrivateQuestionAndExportsCurrentContentWithOriginalBytesAndDisabledAssets() throws Exception {
        var envelope = fixture();
        var bytes = json.writeValueAsBytes(envelope);
        var preview = packages.preview(new ByteArrayInputStream(bytes), null);
        assertThat(preview.get("testcaseCount").asInt()).isEqualTo(2);
        assertThat(preview.get("warnings").toString()).contains("生成方案", "标识");
        var created = packages.importPackage(new ByteArrayInputStream(bytes), "roundtrip", key(), ACTOR);
        var detail = admin.getProblem(created.id());
        assertThat(detail.visibility()).isEqualTo(Visibility.PRIVATE);
        assertThat(detail.allowedLanguages()).extracting(lang -> lang.id()).containsExactly("cpp");
        assertThat(admin.preview(created.id()).toString())
                .doesNotContain("private driver", "private reference", "dormant");
        ((ObjectNode) envelope.get("problem")).put("slug", created.slug());
        Path temp;
        try (var exported = packages.exportPackage(created.id(), null, null)) {
            temp = exported.path();
            assertThat(json.readTree(temp)).isEqualTo(envelope);
        }
        assertThat(temp).doesNotExist();
        var view = packages.materials(created.id(), null, null);
        var expected = view.deepCopy();
        var cpp = (ObjectNode) expected.get("references").get(1);
        cpp.put("referenceSource", "// updated!\r\n");
        var updated = packages.saveMaterials(created.id(), expected, ACTOR);
        assertThat(updated.get("references")).isEqualTo(expected.get("references"));
        assertThat(updated.get("rowVersion").asLong()).isEqualTo(1);
        assertThatThrownBy(() -> packages.saveMaterials(created.id(), view, ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class, e -> assertThat(e.code()).isEqualTo("ROW_VERSION_CONFLICT"));

        // 原工作台重配语言、改代码再关闭入口。导出取最后保存的驱动/起始代码，且保留关闭语言的标程。
        admin.replaceLanguages(
                created.id(),
                new ReplaceProblemLanguagesRequest(
                        1L,
                        List.of(
                                new ProblemLanguageInput("cpp", "updated starter", "updated driver"),
                                new ProblemLanguageInput("c", "active c", null))),
                ACTOR);
        admin.replaceLanguages(
                created.id(),
                new ReplaceProblemLanguagesRequest(2L, List.of(new ProblemLanguageInput("c", "active c", null))),
                ACTOR);
        var langs = packages.buildMaterials(created.id()).at("/problem/languages");
        var closed = langs.valueStream()
                .filter(item -> "cpp".equals(item.get("id").asString()))
                .findFirst()
                .orElseThrow();
        assertThat(closed.get("allowed").asBoolean()).isFalse();
        assertThat(closed.get("judgeTemplate").asString()).isEqualTo("updated driver");
        assertThat(closed.get("starterCode").asString()).isEqualTo("updated starter");
        assertThat(closed.get("referenceSource").asString()).isEqualTo("// updated!\r\n");
    }

    @Test
    void concurrentReplaysCreateExactlyOneQuestionAndFailedReservationsRollBack() throws Exception {
        var envelope = fixture();
        var bytes = json.writeValueAsBytes(envelope);
        String key = key();
        String slug = "concurrent-" + UUID.randomUUID();
        var start = new CountDownLatch(1);
        try (var threads = Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<ProblemPackageService.Imported> action = () -> {
                start.await();
                return packages.importPackage(new ByteArrayInputStream(bytes), slug, key, ACTOR);
            };
            var left = threads.submit(action);
            var right = threads.submit(action);
            start.countDown();
            assertThat(left.get()).isEqualTo(right.get());
        }
        assertThatThrownBy(() -> packages.importPackage(new ByteArrayInputStream(bytes), slug + "-other", key, ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class, e -> assertThat(e.code()).isEqualTo("IDEMPOTENCY_CONFLICT"));
        String retry = key();
        assertThatThrownBy(() -> packages.importPackage(new ByteArrayInputStream(bytes), slug, retry, ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class, e -> assertThat(e.code()).isEqualTo("SLUG_CONFLICT"));
        // slug 冲突回滚了整笔事务和请求键，可改用新标识。
        assertThat(packages.importPackage(new ByteArrayInputStream(bytes), slug + "-other", retry, ACTOR)
                        .slug())
                .isEqualTo(slug + "-other");
        ((ObjectNode) envelope.at("/problem/languages/0")).put("id", "uninstalled");
        assertThatThrownBy(() -> packages.preview(new ByteArrayInputStream(json.writeValueAsBytes(envelope)), null))
                .isInstanceOfSatisfying(
                        ProblemApiException.class, e -> assertThat(e.code()).isEqualTo("UNSUPPORTED_LANGUAGE"));
    }

    @Test
    void legacyExportUsesOnlyExplicitLimitsForThePinnedDataIncludingClosedBaseLanguage() throws Exception {
        var envelope = fixture();
        var created = packages.importPackage(
                new ByteArrayInputStream(json.writeValueAsBytes(envelope)), "legacy-limits", key(), ACTOR);
        jdbc.update("DELETE FROM problem_package_material WHERE problem_id=UUID_TO_BIN(?)", created.id());
        var actor = new CallUser(ACTOR, CallUser.ADMIN);
        when(judging.limits(
                        eq(created.id()),
                        anyList(),
                        eq(envelope.at("/testData/digest").asString()),
                        eq(9L),
                        eq(null),
                        eq(actor),
                        eq(null)))
                .thenAnswer(call -> {
                    List<String> languages = call.getArgument(1);
                    return new LanguageLimitsList(languages.stream()
                            .map(id -> new LanguageLimits(
                                    id,
                                    "c".equals(id) ? "BASE" : "DERIVED",
                                    123L,
                                    456L,
                                    null,
                                    "test",
                                    false,
                                    false,
                                    null,
                                    "MANUAL",
                                    null))
                            .toList());
                });
        try (var file = packages.exportPackage(created.id(), actor, null)) {
            var hints = json.readTree(file.path()).at("/problem/limitHints");
            assertThat(hints.size()).isOne();
            assertThat(hints.get(0).get("languageId").asString()).isEqualTo("c");
            assertThat(hints.get(0).get("cpuNs").asLong()).isEqualTo(123);
        }
        var materials = packages.materials(created.id(), actor, null);
        var inherited = json.readTree(json.writeValueAsBytes(materials.get("limitHints")));
        assertThat(inherited.size()).isOne();
        assertThat(inherited.get(0).get("kind").asString()).isEqualTo("BASE");
        ((ObjectNode) materials.get("references").get(1)).put("referenceSource", "private replacement");
        var saved = packages.saveMaterials(created.id(), materials, ACTOR);
        assertThat(packages.materials(created.id(), actor, null).get("limitHints"))
                .isEqualTo(inherited);
        try (var file = packages.exportPackage(created.id(), actor, null)) {
            assertThat(json.readTree(file.path()).at("/problem/limitHints")).isEqualTo(inherited);
        }
        saved.putArray("limitHints");
        packages.saveMaterials(created.id(), saved, ACTOR);
        assertThat(packages.materials(created.id(), actor, null)
                        .get("limitHints")
                        .isEmpty())
                .isTrue();
        try (var file = packages.exportPackage(created.id(), actor, null)) {
            assertThat(json.readTree(file.path()).at("/problem/limitHints").isEmpty())
                    .isTrue();
        }
    }

    @Test
    void databasePacketLimitAppliesToIndividualMaterialsAndDoesNotLimitTestFiles() throws Exception {
        var envelope = fixture();
        String input = "x".repeat((1 << 20) + 1);
        var digest = MessageDigest.getInstance("SHA-256");
        var testcase = new TestDataMetadata.TestcaseEntry(
                "large",
                new TestDataMetadata.FileEntry(
                        input.length(),
                        HexFormat.of().formatHex(digest.digest(input.getBytes(StandardCharsets.UTF_8)))),
                new TestDataMetadata.FileEntry(0, HexFormat.of().formatHex(digest.digest())));
        var data = envelope.putObject("testData");
        data.put("digest", TestDataMetadata.digestOf(List.of(testcase)));
        data.putArray("testcases")
                .addObject()
                .put("name", "large")
                .put("input", input)
                .put("output", "");
        var accepted = json.writeValueAsBytes(envelope);
        assertThat(packages.preview(new ByteArrayInputStream(accepted), null)
                        .get("testcaseCount")
                        .asInt())
                .isOne();
        var imported = packages.importPackage(new ByteArrayInputStream(accepted), "large-test-file", key(), ACTOR);
        assertThat(admin.getProblem(imported.id()).testData().totalBytes()).isEqualTo(input.length());
        ((ObjectNode) envelope.get("problem")).put("statementMarkdown", input);
        var rejected = json.writeValueAsBytes(envelope);
        assertThatThrownBy(() -> packages.preview(new ByteArrayInputStream(rejected), null))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        e -> assertThat(e.getMessage()).contains("1048576", "/problem"));
        assertThatThrownBy(
                        () -> packages.importPackage(new ByteArrayInputStream(rejected), "over-db-limit", key(), ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class, e -> assertThat(e.code()).isEqualTo("PAYLOAD_TOO_LARGE"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM problem WHERE slug='over-db-limit'", Integer.class))
                .isZero();
    }

    private static String key() {
        return UUID.randomUUID().toString();
    }
}
