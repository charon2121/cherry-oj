package com.cherryoj.problemservice.storage;

import static com.cherryoj.problemservice.storage.ProblemPackageValidation.invalid;
import static tools.jackson.core.JsonToken.*;

import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.config.TestDataStorageProperties;
import com.cherryoj.problemservice.domain.Sha256;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.DigestInputStream;
import java.security.DigestOutputStream;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.Set;
import org.springframework.http.HttpStatus;
import tools.jackson.core.JsonGenerator;
import tools.jackson.core.JsonParser;
import tools.jackson.core.JsonToken;

/** 大文件内容逐个从 JSON 转入私有目录，清单只保留名称、字节数和摘要。 */
final class ProblemPackageTestData {
    private static final String DATA_PATH = "/testData";
    private final TestDataStorageProperties limits;

    ProblemPackageTestData(TestDataStorageProperties limits) {
        this.limits = limits;
    }

    TestDataMetadata.Document read(JsonParser parser, Path building) throws IOException {
        require(parser, START_OBJECT, DATA_PATH);
        String digest = null;
        TestDataMetadata.Document document = null;
        while (parser.nextToken() == PROPERTY_NAME) {
            String key = parser.currentName();
            parser.nextToken();
            switch (key) {
                case "digest" -> {
                    require(parser, VALUE_STRING, DATA_PATH + "/digest");
                    digest = parser.getString();
                    if (!TestDataMetadata.validDigest(digest)) throw invalid(DATA_PATH + "/digest", "需要小写 SHA-256");
                }
                case "testcases" -> document = cases(parser, building);
                default -> throw invalid(DATA_PATH + "/" + key, "不支持的字段");
            }
        }
        require(parser, END_OBJECT, DATA_PATH);
        if (document == null) throw invalid(DATA_PATH + "/testcases", "缺少测试点清单");
        if (!document.digest().equals(digest)) throw invalid(DATA_PATH + "/digest", "测试点顺序或文件内容与指纹不符");
        return document;
    }

    private TestDataMetadata.Document cases(JsonParser parser, Path building) throws IOException {
        String path = DATA_PATH + "/testcases";
        require(parser, START_ARRAY, path);
        var entries = new ArrayList<TestDataMetadata.TestcaseEntry>();
        var names = new HashSet<String>();
        var total = new PackageByteBudget(path, limits.maxExpandedSize().toBytes());
        int maxCases = Math.min(TestDataMetadata.MAX_CASES, limits.maxFiles() / 2);
        while (parser.nextToken() != END_ARRAY) {
            if (entries.size() >= maxCases) throw invalid(path, "测试点至少 " + (entries.size() + 1) + " 个，上限为 " + maxCases);
            entries.add(testcase(parser, building, names, total, path + "/" + entries.size()));
        }
        if (entries.isEmpty()) throw invalid(path, "至少需要一个测试点");
        return TestDataMetadata.Document.of(entries);
    }

    private TestDataMetadata.TestcaseEntry testcase(
            JsonParser parser, Path building, Set<String> names, PackageByteBudget total, String path)
            throws IOException {
        require(parser, START_OBJECT, path);
        String name = null;
        TestDataMetadata.FileEntry input = null;
        TestDataMetadata.FileEntry output = null;
        while (parser.nextToken() == PROPERTY_NAME) {
            String field = parser.currentName();
            parser.nextToken();
            require(parser, VALUE_STRING, path + "/" + field);
            switch (field) {
                case "name" -> {
                    name = parser.getString();
                    if (!TestDataMetadata.NAME.matcher(name).matches()) throw invalid(path + "/name", "测试点名不合法");
                    if (!names.add(name)) throw invalid(path + "/name", "测试点名重复");
                }
                case "input" -> input = file(parser, building.resolve(".input"), total, path + "/input");
                case "output" -> output = file(parser, building.resolve(".output"), total, path + "/output");
                default -> throw invalid(path + "/" + field, "不支持的字段");
            }
        }
        require(parser, END_OBJECT, path);
        if (name == null || input == null || output == null) throw invalid(path, "测试点必须含 name、input、output");
        // name 字段可以最后出现。固定暂存名永远不会与协议允许的名字重叠。
        Files.move(building.resolve(".input"), building.resolve(name + ".in"));
        Files.move(building.resolve(".output"), building.resolve(name + ".out"));
        return new TestDataMetadata.TestcaseEntry(name, input, output);
    }

    private TestDataMetadata.FileEntry file(JsonParser parser, Path target, PackageByteBudget total, String path)
            throws IOException {
        var digest = Sha256.newDigest();
        var budget = new PackageByteBudget(path, limits.maxEntrySize().toBytes());
        try (var file = Files.newOutputStream(target, StandardOpenOption.CREATE_NEW);
                var writer = new OutputStreamWriter(
                        budget.limit(total.limit(new DigestOutputStream(file, digest))),
                        StandardCharsets.UTF_8.newEncoder())) {
            parser.getString(writer);
        } catch (CharacterCodingException error) {
            throw invalid(path, "含未配对的 Unicode 代理码点");
        }
        return new TestDataMetadata.FileEntry(budget.count(), HexFormat.of().formatHex(digest.digest()));
    }

    void write(JsonGenerator generator, TestDataStore store, String problemId, String location, TestDataStore.Info info)
            throws TestDataStore.AssetException, IOException {
        if (location == null && info == null) {
            generator.writeNull();
            return;
        }
        if (location == null
                || info == null
                || info.testcases().isEmpty()
                || info.testcases().size() > TestDataMetadata.MAX_CASES
                || info.testcases().size() * 2 > limits.maxFiles()
                || !TestDataMetadata.digestOf(info.testcases()).equals(info.digest())) {
            throw unreadable("清单");
        }
        generator.writeStartObject();
        generator.writeStringProperty("digest", info.digest());
        generator.writeArrayPropertyStart("testcases");
        var total = new PackageByteBudget(DATA_PATH, limits.maxExpandedSize().toBytes());
        var names = new HashSet<String>();
        for (var testcase : info.testcases()) {
            if (!TestDataMetadata.NAME.matcher(testcase.name()).matches() || !names.add(testcase.name())) {
                throw unreadable("清单");
            }
            generator.writeStartObject();
            generator.writeStringProperty("name", testcase.name());
            generator.writeName("input");
            writeFile(generator, store, problemId, location, info, testcase.name() + ".in", testcase.input(), total);
            generator.writeName("output");
            writeFile(generator, store, problemId, location, info, testcase.name() + ".out", testcase.output(), total);
            generator.writeEndObject();
        }
        generator.writeEndArray();
        generator.writeEndObject();
    }

    private void writeFile(
            JsonGenerator generator,
            TestDataStore store,
            String problemId,
            String location,
            TestDataStore.Info info,
            String name,
            TestDataMetadata.FileEntry entry,
            PackageByteBudget total)
            throws TestDataStore.AssetException, IOException {
        var digest = Sha256.newDigest();
        var budget = new PackageByteBudget(name, limits.maxEntrySize().toBytes());
        try (var file = store.openFile(problemId, location, info, name);
                var content = budget.limit(total.limit(new DigestInputStream(file.content(), digest)));
                var reader = new InputStreamReader(content, StandardCharsets.UTF_8.newDecoder())) {
            generator.writeString(reader, -1);
        }
        if (budget.count() != entry.sizeBytes()
                || !HexFormat.of().formatHex(digest.digest()).equals(entry.sha256())) {
            throw unreadable(name);
        }
    }

    private static ProblemApiException unreadable(String entry) {
        return new ProblemApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "PROBLEM_PACKAGE_ASSET_UNAVAILABLE",
                "测试数据" + entry + "与保存的清单不一致，无法完整导出。");
    }

    static void require(JsonParser parser, JsonToken token, String path) {
        if (parser.currentToken() != token) throw invalid(path, "JSON 类型或结构错误");
    }
}
