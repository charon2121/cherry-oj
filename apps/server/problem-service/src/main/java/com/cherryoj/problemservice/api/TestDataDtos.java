package com.cherryoj.problemservice.api;

import com.cherryoj.contract.States;
import com.cherryoj.problemservice.storage.TestDataMetadata;
import com.cherryoj.problemservice.storage.TestDataStore.EditedCase;
import com.cherryoj.problemservice.storage.TestDataStore.Info;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.springframework.http.HttpStatus;
import tools.jackson.databind.JsonNode;

public final class TestDataDtos {

    private TestDataDtos() {}

    static final String FILE_NAME_PATTERN = "^[A-Za-z0-9][A-Za-z0-9._-]{0,123}\\.(?:in|out)$";
    static final String DIGEST_PATTERN = States.TEST_DATA_DIGEST;

    public record EditTestDataRequest(String baseDigest, List<EditedCase> testcases) {
        static EditTestDataRequest parse(JsonNode body) {
            fields(body, Set.of("baseDigest", "testcases"));
            var baseDigest = body.get("baseDigest");
            var cases = body.get("testcases");
            if (baseDigest == null
                    || (!baseDigest.isNull()
                            && (!baseDigest.isString() || !baseDigest.asString().matches(DIGEST_PATTERN)))) {
                throw invalid("baseDigest 必须是测试数据指纹或 null。");
            }
            if (cases == null || !cases.isArray() || cases.isEmpty() || cases.size() > TestDataMetadata.MAX_CASES) {
                throw invalid("需要 1–1000 组测试点。");
            }
            var entries = new ArrayList<EditedCase>();
            for (JsonNode testcase : cases) {
                fields(testcase, Set.of("name", "sourceName", "input", "output"));
                String name = optionalText(testcase, "name");
                String sourceName = optionalText(testcase, "sourceName");
                if (name == null
                        || !TestDataMetadata.NAME.matcher(name).matches()
                        || (sourceName != null
                                && !TestDataMetadata.NAME.matcher(sourceName).matches())) {
                    throw invalid("测试点名称须以英文字母或数字开头，只能包含英文字母、数字、点、下划线和连字符，最多 124 字符。");
                }
                entries.add(new EditedCase(
                        name, sourceName, optionalText(testcase, "input"), optionalText(testcase, "output")));
            }
            return new EditTestDataRequest(baseDigest.isNull() ? null : baseDigest.asString(), List.copyOf(entries));
        }

        private static String optionalText(JsonNode parent, String field) {
            var value = parent.get(field);
            if (value == null) return null;
            if (!value.isString()) throw invalid(field + " 必须是文本。");
            return value.asString();
        }

        private static void fields(JsonNode object, Set<String> allowed) {
            if (!object.isObject() || !allowed.containsAll(object.propertyNames())) {
                throw invalid("测试数据请求包含无效字段。");
            }
        }

        private static ProblemApiException invalid(String message) {
            return new ProblemApiException(HttpStatus.UNPROCESSABLE_CONTENT, "VALIDATION_FAILED", message);
        }
    }

    public record ManifestFile(String name, long sizeBytes, String sha256) {}

    public record Manifest(int testcaseCount, long totalBytes, List<ManifestFile> files) {}

    /**
     * 题目当前的测试数据。digest、测试点数和文件清单都来自地址下的 testdata.json，不对外暴露地址本身
     * （那是服务器上的路径）。
     */
    public record TestData(
            String digest, int testcaseCount, long totalBytes, LocalDateTime updatedAt, Manifest manifest) {
        public static TestData from(Info info, LocalDateTime updatedAt) {
            List<ManifestFile> files = new ArrayList<>();
            for (var testcase : info.testcases()) {
                files.add(new ManifestFile(
                        testcase.name() + ".in",
                        testcase.input().sizeBytes(),
                        testcase.input().sha256()));
                files.add(new ManifestFile(
                        testcase.name() + ".out",
                        testcase.output().sizeBytes(),
                        testcase.output().sha256()));
            }
            return new TestData(
                    info.digest(),
                    info.testcaseCount(),
                    info.totalBytes(),
                    updatedAt,
                    new Manifest(info.testcaseCount(), info.totalBytes(), List.copyOf(files)));
        }
    }

    /** problem-service 到 judging-service 的内部读取模型，契约见 contracts/problem-test-data.schema.json。 */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record ProblemTestData(
            String location,
            String digest,
            int testcaseCount,
            long totalBytes,
            long maxTestcaseIoBytes,
            String limitSetId) {}
}
