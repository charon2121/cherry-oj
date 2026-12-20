package com.cherryoj.problemservice.application;

import static com.cherryoj.problemservice.application.ProblemPackageMaterials.text;

import com.cherryoj.identity.token.CallUser;
import com.cherryoj.problemservice.api.AdminProblemDtos.CodeMode;
import com.cherryoj.problemservice.api.AdminProblemDtos.Difficulty;
import com.cherryoj.problemservice.api.AdminProblemDtos.ProblemStatus;
import com.cherryoj.problemservice.api.AdminProblemDtos.Visibility;
import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.config.TestDataStorageProperties;
import com.cherryoj.problemservice.domain.UuidV7;
import com.cherryoj.problemservice.integration.judging.JudgingClient;
import com.cherryoj.problemservice.integration.judging.JudgingDtos.LanguageLimits;
import com.cherryoj.problemservice.integration.judging.JudgingDtos.LanguageLimitsList;
import com.cherryoj.problemservice.persistence.AdminProblemMapper;
import com.cherryoj.problemservice.persistence.AdminProblemRows.LanguagePrefixRow;
import com.cherryoj.problemservice.persistence.AdminProblemRows.ProblemRow;
import com.cherryoj.problemservice.persistence.ProblemPackageMapper;
import com.cherryoj.problemservice.storage.ProblemPackageCodec;
import com.cherryoj.problemservice.storage.ProblemPackageCodec.Decoded;
import com.cherryoj.problemservice.storage.TestDataStore;
import com.cherryoj.problemservice.storage.TestDataStore.AssetException;
import java.io.BufferedOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

@Service
public class ProblemPackageService {
    private static final Pattern SLUG = Pattern.compile("[a-z0-9]+(?:-[a-z0-9]+)*");
    private final ProblemPackageCodec codec;
    private final ProblemPackageMaterials assets;
    private final AdminProblemMapper problems;
    private final ProblemPackageMapper packages;
    private final ProblemAuditWriter audit;
    private final TestDataStore store;
    private final JudgingClient judging;
    private final UuidV7 ids;
    private final Clock clock;
    private final ObjectMapper json;
    private final TransactionTemplate transactions;
    private final Path transferDirectory;

    public record Imported(String id, String slug) {}

    public record Exported(String slug, Path path) implements AutoCloseable {
        @Override
        public void close() throws IOException {
            Files.deleteIfExists(path);
        }
    }

    private record PackageSnapshot(
            long rowVersion,
            ProblemPackageMaterials.Snapshot materials,
            String location,
            String limitSetId,
            TestDataStore.Info info,
            List<String> catalog) {}

    ProblemPackageService(
            ProblemPackageCodec codec,
            ProblemPackageMaterials assets,
            AdminProblemMapper problems,
            ProblemPackageMapper packages,
            ProblemAuditWriter audit,
            TestDataStore store,
            JudgingClient judging,
            UuidV7 ids,
            Clock clock,
            ObjectMapper json,
            PlatformTransactionManager transactions,
            TestDataStorageProperties storage) {
        this.codec = codec;
        this.assets = assets;
        this.problems = problems;
        this.packages = packages;
        this.audit = audit;
        this.store = store;
        this.judging = judging;
        this.ids = ids;
        this.clock = clock;
        this.json = json;
        this.transactions = new TransactionTemplate(transactions);
        this.transferDirectory = storage.root().resolve("tmp");
    }

    public ObjectNode preview(InputStream source, String requestedSlug) {
        var decoded = codec.read(ids.next().toString(), source);
        try {
            String slug = slug(decoded.problem(), requestedSlug);
            var catalog = requireLanguages(decoded.problem());
            ProblemPackageDatabaseBudget.check(
                    json, packages.maxAllowedPacket(), decoded.problem(), decoded.authoring(), true);
            var warnings = new ArrayList<>(PackageBuildInput.warnings(decoded.problem(), decoded.authoring()));
            if (packages.slugExists(slug)) warnings.add("该题目标识已被使用，创建时请另选标识。");
            if ("CORE".equals(text(decoded.problem(), "codeMode"))) {
                for (var language : decoded.authoring().path("languages")) {
                    var target = catalog.get(text(language, "languageId"));
                    if (language.path("solutionPrefix").isNull()) {
                        warnings.add(language.get("languageId").asString() + " 缺少源站前缀，无法核对目标站差异。");
                    } else if (target != null && !target.solutionPrefix().equals(text(language, "solutionPrefix"))) {
                        warnings.add(language.get("languageId").asString() + " 的源站前缀与本站不同，公开作答使用本站前缀。");
                    }
                }
            }
            var preview = json.createObjectNode();
            preview.put("title", text(decoded.problem(), "title"));
            preview.put("slug", slug);
            var languages = preview.putArray("languageIds");
            for (var language : decoded.problem().get("languages")) {
                if (language.get("allowed").asBoolean()) languages.add(text(language, "id"));
            }
            preview.put("sampleCount", decoded.problem().get("samples").size());
            preview.put(
                    "testcaseCount",
                    decoded.testData() == null ? 0 : decoded.testData().info().testcaseCount());
            preview.set("warnings", json.valueToTree(warnings));
            return preview;
        } finally {
            discard(decoded);
        }
    }

    public Imported importPackage(InputStream source, String requestedSlug, String key, String actorUserId) {
        String importKey = AuthoringInput.identifier(key);
        var hash = sha256();
        String id = ids.next().toString();
        var decoded = codec.read(id, new DigestInputStream(source, hash));
        try {
            String slug = slug(decoded.problem(), requestedSlug);
            String fileDigest = HexFormat.of().formatHex(hash.digest());
            return transactions.execute(tx -> {
                // UPSERT 在唯一键上串行认领，避免同一提交重试时先争抢 slug。
                packages.claim(actorUserId, importKey, fileDigest, id, slug);
                var receipt = packages.receipt(actorUserId, importKey);
                if (!fileDigest.equals(receipt.digest()) || !slug.equals(receipt.slug())) {
                    throw new ProblemApiException(HttpStatus.CONFLICT, "IDEMPOTENCY_CONFLICT", "此重试标识已用于其他题包或题目标识。");
                }
                if (!id.equals(receipt.id())) return new Imported(receipt.id(), receipt.slug());
                requireLanguages(decoded.problem());
                long limit = packages.maxAllowedPacket();
                ProblemPackageDatabaseBudget.check(json, limit, decoded.problem(), decoded.authoring(), true);
                try {
                    restore(id, slug, decoded, actorUserId);
                } catch (org.springframework.dao.DataAccessException error) {
                    throw ProblemPackageDatabaseBudget.translate(error, limit);
                }
                return new Imported(id, slug);
            });
        } finally {
            discard(decoded);
        }
    }

    private void restore(String id, String slug, Decoded decoded, String actor) {
        var p = decoded.problem();
        var now = now();
        var row = new ProblemRow(
                id,
                slug,
                Visibility.PRIVATE,
                ProblemStatus.ACTIVE,
                CodeMode.valueOf(text(p, "codeMode")),
                text(p, "title"),
                text(p, "statementMarkdown"),
                text(p, "inputDescriptionMarkdown"),
                text(p, "outputDescriptionMarkdown"),
                text(p, "constraintsMarkdown"),
                text(p, "hintMarkdown"),
                Difficulty.valueOf(text(p, "difficulty")),
                json.writeValueAsString(p.get("tags")),
                null,
                null,
                null,
                now,
                now,
                null,
                0);
        try {
            problems.insertProblem(row, actor);
        } catch (DuplicateKeyException error) {
            throw new ProblemApiException(HttpStatus.CONFLICT, "SLUG_CONFLICT", "题目标识已存在，请为新题另选标识。");
        }
        for (var sample : p.get("samples")) {
            problems.insertSample(
                    ids.next().toString(),
                    id,
                    sample.get("ordinal").asInt(),
                    text(sample, "input"),
                    text(sample, "output"),
                    text(sample, "explanationMarkdown"));
        }
        int order = 0;
        for (var lang : p.get("languages")) {
            if (!lang.get("allowed").asBoolean()) continue;
            String language = text(lang, "id");
            String starter = text(lang, "starterCode");
            problems.insertLanguage(id, language, ++order, starter);
            String template = text(lang, "judgeTemplate");
            if (template != null) problems.updateLanguage(id, language, starter, template, now);
        }
        assets.save(id, p, decoded.authoring());
        if (decoded.testData() != null) {
            try {
                if (problems.updateTestData(id, store.seal(decoded.testData()), null, now) != 1) throw storageError();
            } catch (AssetException error) {
                throw storageError();
            }
        }
        audit.append(id, actor, "PROBLEM_PACKAGE_IMPORTED", Map.of("schemaVersion", 1));
    }

    public ObjectNode materials(String id, CallUser admin, String traceparent) {
        var snapshot = capture(id, admin, traceparent, false);
        return assets.view(
                snapshot.rowVersion(),
                snapshot.materials().problem(),
                snapshot.materials().authoring());
    }

    public ObjectNode saveMaterials(String id, JsonNode body, String actorUserId) {
        AuthoringInput.fields(body, "rowVersion", "references", "authoring", "limitHints");
        if (!body.has("authoring")
                || !body.path("limitHints").isArray()
                || !body.path("references").isArray()) {
            throw invalid("请完整提交标程、生成方案和限额建议。");
        }
        long version = AuthoringInput.integer(body, "rowVersion", 0, Long.MAX_VALUE);
        return transactions.execute(tx -> {
            var row = requireLocked(id);
            if (row.status() != ProblemStatus.ACTIVE) {
                throw new ProblemApiException(HttpStatus.CONFLICT, "RESOURCE_STATE_CONFLICT", "归档题目不可修改。");
            }
            if (row.rowVersion() != version) throw versionConflict();
            var problem = assets.snapshot(row).problem();
            applyReferences(problem, body.get("references"));
            problem.set("limitHints", body.get("limitHints"));
            codec.validateMaterials(problem, body.get("authoring"));
            long limit = packages.maxAllowedPacket();
            ProblemPackageDatabaseBudget.check(json, limit, problem, body.get("authoring"), false);
            try {
                assets.save(id, problem, body.get("authoring"));
            } catch (org.springframework.dao.DataAccessException error) {
                throw ProblemPackageDatabaseBudget.translate(error, limit);
            }
            if (problems.touchProblem(id, now(), version) != 1) throw versionConflict();
            audit.append(id, actorUserId, "PROBLEM_PACKAGE_MATERIALS_UPDATED", Map.of());
            return assets.view(version + 1, problem, body.get("authoring"));
        });
    }

    private void applyReferences(ObjectNode problem, JsonNode references) {
        var sources = new HashMap<String, JsonNode>();
        for (var ref : references) {
            AuthoringInput.fields(ref, "languageId", "referenceSource");
            if (!ref.path("languageId").isString() || !ref.has("referenceSource")) throw invalid("标程条目缺少语言或源码。");
            if (sources.put(text(ref, "languageId"), ref.get("referenceSource")) != null) throw invalid("标程语言不能重复。");
        }
        for (var language : problem.get("languages")) {
            var source = sources.remove(text(language, "id"));
            if (source == null) throw invalid("请完整提交本题各语言的标程。需要清空时请明确使用 null。");
            ((ObjectNode) language).set("referenceSource", source);
        }
        if (!sources.isEmpty()) throw invalid("标程必须属于本题已持有的语言。");
    }

    public ObjectNode buildMaterials(String id) {
        return transactions.execute(tx -> {
            var snapshot = assets.snapshot(requireLocked(id));
            var result = json.createObjectNode();
            result.put("format", "cherry-oj.problem");
            result.put("schemaVersion", 1);
            result.set("problem", snapshot.problem());
            result.set("authoring", snapshot.authoring());
            result.putNull("testData");
            return result;
        });
    }

    private PackageSnapshot capture(String id, CallUser admin, String traceparent, boolean includeTestData) {
        var snapshot = transactions.execute(tx -> {
            var row = requireLocked(id);
            var materials = assets.snapshot(row);
            // 独立保存过建议（包括 []）后，读取原材料无需访问测试目录或判题服务。
            var location = includeTestData || !materials.hasSavedHints() ? row.testDataLocation() : null;
            try {
                var info = location == null ? null : store.describeEditable(id, location);
                var catalog = info != null && !materials.hasSavedHints()
                        ? problems.findLanguageSettings().stream()
                                .map(LanguagePrefixRow::languageId)
                                .toList()
                        : List.<String>of();
                return new PackageSnapshot(row.rowVersion(), materials, location, row.limitSetId(), info, catalog);
            } catch (AssetException error) {
                throw storageError();
            }
        });
        if (!snapshot.catalog().isEmpty()) loadExplicitHints(id, admin, traceparent, snapshot);
        return snapshot;
    }

    public Exported exportPackage(String id, CallUser admin, String traceparent) {
        var snapshot = capture(id, admin, traceparent, true);
        var p = snapshot.materials().problem();
        try {
            // 私有暂存目录中的 .upload 也由既有中断恢复流程回收。先完整校验文件，再向管理员提供下载。
            Path file = Files.createTempFile(transferDirectory, "export-", ".upload");
            boolean ready = false;
            try {
                try (var out = new BufferedOutputStream(Files.newOutputStream(file))) {
                    codec.write(out, p, snapshot.materials().authoring(), id, snapshot.location(), snapshot.info());
                }
                ready = true;
                return new Exported(text(p, "slug"), file);
            } finally {
                if (!ready) Files.deleteIfExists(file);
            }
        } catch (IOException error) {
            throw storageError();
        }
    }

    private void loadExplicitHints(String id, CallUser admin, String traceparent, PackageSnapshot snapshot) {
        var hints = snapshot.materials().problem().putArray("limitHints");
        // 原标定可能属于已经关闭的语言。判题限额端点每次最多接收 32 个语言 ID。
        var catalog = snapshot.catalog();
        for (int from = 0; from < catalog.size(); from += 32) {
            var languages = catalog.subList(from, Math.min(from + 32, catalog.size()));
            LanguageLimitsList response;
            try {
                response = judging.limits(
                        id,
                        languages,
                        snapshot.info().digest(),
                        snapshot.info().maxTestcaseIoBytes(),
                        snapshot.limitSetId(),
                        admin,
                        traceparent);
            } catch (ProblemApiException error) {
                throw limitsUnavailable();
            }
            if (response == null
                    || response.languages() == null
                    || !response.languages().stream()
                            .map(LanguageLimits::languageId)
                            .toList()
                            .equals(languages)) throw limitsUnavailable();
            for (var limit : response.languages()) {
                if (limit.limitSource() == null || "DERIVED".equals(limit.limitSource())) continue;
                if (!"BASE".equals(limit.limitSource()) && !"OVERRIDE".equals(limit.limitSource())
                        || limit.cpuNs() == null
                        || limit.cpuNs() <= 0
                        || limit.memoryBytes() == null
                        || limit.memoryBytes() <= 0
                        || limit.clockNs() != null && limit.clockNs() <= 0) throw limitsUnavailable();
                var hint = hints.addObject();
                hint.put("kind", limit.limitSource());
                hint.put("languageId", limit.languageId());
                hint.put("cpuNs", limit.cpuNs());
                hint.put("memoryBytes", limit.memoryBytes());
                hint.put("clockNs", limit.clockNs());
            }
        }
    }

    private static ProblemApiException limitsUnavailable() {
        return new ProblemApiException(HttpStatus.SERVICE_UNAVAILABLE, "JUDGING_UNAVAILABLE", "暂时无法核对原题的运行限制，请稍后重试。");
    }

    private Map<String, LanguagePrefixRow> requireLanguages(ObjectNode p) {
        var catalog = new HashMap<String, LanguagePrefixRow>();
        problems.findLanguageSettings().forEach(lang -> catalog.put(lang.languageId(), lang));
        for (var language : p.get("languages")) {
            String id = text(language, "id");
            if (!catalog.containsKey(id))
                throw new ProblemApiException(
                        HttpStatus.UNPROCESSABLE_ENTITY, "UNSUPPORTED_LANGUAGE", "目标站缺少语言 " + id + "，请先配置该语言再导入。");
        }
        return catalog;
    }

    private ProblemRow requireLocked(String id) {
        var row = problems.findProblemForUpdate(id);
        if (row == null) throw new ProblemApiException(HttpStatus.NOT_FOUND, "PROBLEM_NOT_FOUND", "题目不存在。");
        return row;
    }

    private String slug(ObjectNode problem, String override) {
        String value = override == null ? text(problem, "slug") : override;
        if (value.length() > 128 || !SLUG.matcher(value).matches()) throw invalid("题目标识须为 1–128 个小写字母、数字或分段连字符。");
        return value;
    }

    private void discard(Decoded decoded) {
        if (decoded.testData() != null) store.discard(decoded.testData());
    }

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC).truncatedTo(ChronoUnit.MICROS);
    }

    private static MessageDigest sha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    private static ProblemApiException storageError() {
        return new ProblemApiException(
                HttpStatus.SERVICE_UNAVAILABLE, "TEST_DATA_STORAGE_UNAVAILABLE", "无法完整读写测试数据，请检查存储后重试。");
    }

    private static ProblemApiException invalid(String message) {
        return new ProblemApiException(HttpStatus.UNPROCESSABLE_ENTITY, "VALIDATION_FAILED", message);
    }

    private static ProblemApiException versionConflict() {
        return new ProblemApiException(HttpStatus.CONFLICT, "ROW_VERSION_CONFLICT", "题目已被修改，请重新载入后再保存材料。");
    }
}
