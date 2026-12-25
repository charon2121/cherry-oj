package com.cherryoj.problemservice.storage;

import static com.cherryoj.problemservice.storage.ProblemPackageValidation.invalid;
import static tools.jackson.core.JsonToken.*;

import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.config.ProblemPackageProperties;
import com.cherryoj.problemservice.config.TestDataStorageProperties;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.core.JsonParser;
import tools.jackson.core.StreamReadConstraints;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.core.json.JsonFactory;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/** v1 单题文件的边界。只读取管理员交付的材料，不运行其中的源码。 */
@Component
public final class ProblemPackageCodec {
    public record Decoded(ObjectNode problem, JsonNode authoring, TestDataStore.Prepared testData)
            implements AutoCloseable {
        @Override
        public void close() {
            if (testData != null) testData.close();
        }
    }

    private final FileTestDataStore store;
    private final ProblemPackageValidation validation;
    private final ProblemPackageTestData data;
    private final JsonMapper json;
    private final long maxBytes;

    public ProblemPackageCodec(
            FileTestDataStore store, TestDataStorageProperties storage, ProblemPackageProperties limits) {
        this.store = store;
        data = new ProblemPackageTestData(storage);
        validation = new ProblemPackageValidation(storage.maxEntrySize().toBytes());
        maxBytes = limits.maxSize().toBytes();
        var constraints = StreamReadConstraints.builder()
                .maxNestingDepth(20)
                .maxStringLength((int) Math.min(Integer.MAX_VALUE, maxBytes))
                .build();
        json = JsonMapper.builder(JsonFactory.builder()
                        .streamReadConstraints(constraints)
                        .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
                        .build())
                .disable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                .build();
    }

    public Decoded read(String newProblemId, InputStream source) {
        var envelope = json.createObjectNode();
        TestDataStore.Prepared prepared = null;
        boolean complete = false;
        String path = "/";
        try (var parser = open(source)) {
            parser.nextToken();
            ProblemPackageTestData.require(parser, START_OBJECT, path);
            while (parser.nextToken() == PROPERTY_NAME) {
                String key = parser.currentName();
                path = "/" + key;
                parser.nextToken();
                switch (key) {
                    case "format", "schemaVersion", "problem", "authoring" -> envelope.set(key, json.readTree(parser));
                    case "testData" -> {
                        if (parser.currentToken() != VALUE_NULL) {
                            prepared = store.prepareDirectory(newProblemId, dir -> data.read(parser, dir));
                            var manifest = envelope.putObject(key);
                            manifest.put("digest", prepared.info().digest());
                            var cases = manifest.putArray("testcases");
                            // 内容已逐字节解码并验指纹，字符串占位让 Schema 检查清单结构，无需重新加载文件。
                            for (var item : prepared.info().testcases()) {
                                cases.addObject()
                                        .put("name", item.name())
                                        .put("input", "")
                                        .put("output", "");
                            }
                        } else {
                            envelope.putNull(key);
                        }
                    }
                    default -> throw invalid(path, "不支持的字段");
                }
            }
            ProblemPackageTestData.require(parser, END_OBJECT, "/");
            if (parser.nextToken() != null) throw invalid("/", "根对象之后仍有内容");
            validation.validate(envelope);
            complete = true;
            return new Decoded((ObjectNode) envelope.get("problem"), envelope.get("authoring"), prepared);
        } catch (JacksonException error) {
            throw malformed(error, path);
        } catch (TestDataStore.AssetException error) {
            throw unavailable();
        } finally {
            if (!complete && prepared != null) prepared.close();
        }
    }

    /** 已持久化的完整生成方案沿用题包字符串预算，避免普通 JSON 读取器截断大期望输出。 */
    public JsonNode storedAuthoring(String source) {
        try {
            return json.reader()
                    .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                    .readTree(source);
        } catch (JacksonException error) {
            throw unavailable();
        }
    }

    public JsonNode readMaterials(InputStream source) {
        try (var parser = open(source)) {
            parser.nextToken();
            ProblemPackageTestData.require(parser, START_OBJECT, "/");
            JsonNode materials = json.readTree(parser);
            if (parser.nextToken() != null) throw invalid("/", "根对象之后仍有内容");
            ProblemPackageValidation.checkScalarValues(materials, "");
            return materials;
        } catch (JacksonException error) {
            throw malformed(error, "/");
        }
    }

    private JsonParser open(InputStream source) {
        var budget = new PackageByteBudget("题包 JSON", maxBytes);
        return json.createParser(new InputStreamReader(budget.limit(source), StandardCharsets.UTF_8.newDecoder()));
    }

    private static ProblemApiException malformed(JacksonException error, String path) {
        for (Throwable cause = error; cause != null; cause = cause.getCause()) {
            if (cause instanceof ProblemApiException limit) throw limit;
        }
        var location = error.getLocation();
        if (error.processor() instanceof JsonParser parser) {
            path = parser.streamReadContext().pathAsPointer().toString();
        }
        return invalid(
                path,
                "需要无 BOM 的 UTF-8 JSON，字段不能重复"
                        + (location == null
                                ? ""
                                : "（行 " + location.getLineNr() + "，列 " + location.getColumnNr() + "）"));
    }

    public void validateMaterials(ObjectNode problem, JsonNode authoring) {
        validation.validate(materials(problem, authoring));
    }

    public ObjectNode materials(ObjectNode problem, JsonNode authoring) {
        return header(problem, authoring).putNull("testData");
    }

    public void write(
            OutputStream target,
            ObjectNode problem,
            JsonNode authoring,
            String problemId,
            String testDataLocation,
            TestDataStore.Info info) {
        validateMaterials(problem, authoring);
        var budget = new PackageByteBudget("题包 JSON", maxBytes);
        try (var generator = json.createGenerator(
                new OutputStreamWriter(budget.limit(target), StandardCharsets.UTF_8.newEncoder()))) {
            generator.writeStartObject();
            for (var field : header(problem, authoring).properties()) {
                generator.writeName(field.getKey());
                generator.writeTree(field.getValue());
            }
            generator.writeName("testData");
            data.write(generator, store, problemId, testDataLocation, info);
            generator.writeEndObject();
        } catch (IOException | JacksonException | TestDataStore.AssetException error) {
            for (Throwable cause = error; cause != null; cause = cause.getCause()) {
                if (cause instanceof ProblemApiException limit) throw limit;
            }
            throw unavailable();
        }
    }

    private ObjectNode header(ObjectNode problem, JsonNode authoring) {
        var header = json.createObjectNode();
        header.put("format", "cherry-oj.problem");
        header.put("schemaVersion", 1);
        header.set("problem", problem);
        header.set("authoring", authoring);
        return header;
    }

    private static ProblemApiException unavailable() {
        return new ProblemApiException(
                HttpStatus.SERVICE_UNAVAILABLE, "PROBLEM_PACKAGE_ASSET_UNAVAILABLE", "当前无法完整读写题包资产，请检查存储后重试。");
    }
}
