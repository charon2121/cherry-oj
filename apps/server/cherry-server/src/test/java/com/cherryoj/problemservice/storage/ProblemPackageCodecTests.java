package com.cherryoj.problemservice.storage;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.cherryoj.contract.AuthoringLimits;
import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.config.ProblemPackageProperties;
import com.cherryoj.problemservice.config.TestDataStorageProperties;
import com.cherryoj.problemservice.domain.Sha256;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.util.unit.DataSize;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

class ProblemPackageCodecTests {
    private static final String ID = "50c2a264-ab88-4895-8701-807b6d044939";
    private static final JsonMapper JSON = JsonMapper.builder().build();

    @TempDir
    Path root;

    FileTestDataStore store;
    ProblemPackageCodec codec;
    TestDataStorageProperties properties;

    @BeforeEach
    void setUp() {
        properties = storage(2 << 20, 4 << 20);
        store = new FileTestDataStore(properties, Clock.systemUTC(), JSON);
        store.initialize();
        codec = new ProblemPackageCodec(store, properties, new ProblemPackageProperties(DataSize.ofMegabytes(8)));
    }

    @Test
    void oversizedPrivateAnswerSurvivesPackageImportWithAnActionablePublicationBlocker() throws Exception {
        var pack = sample();
        String answer = "x".repeat((1 << 20) + 1);
        var cases = JSON.createArrayNode();
        cases.addObject().put("name", "a").put("input", "").put("output", answer);
        var data = pack.putObject("testData");
        data.set("testcases", cases);
        data.put(
                "digest",
                TestDataMetadata.digestOf(List.of(new TestDataMetadata.TestcaseEntry("a", file(""), file(answer)))));
        try (var restored = read(pack)) {
            assertThat(restored.testData().info().executionProblem()).contains("a.out", "1 MiB");
        }
        try (var dirs = Files.list(root.resolve(".store/published"))) {
            assertThat(dirs.toList()).isEmpty();
        }
    }

    @Test
    void roundTripPreservesCaseOrderBytesAndExactIntegers() throws Exception {
        var pack = sample();
        ((ObjectNode) pack.get("problem")).putArray("tags").add("🍒".repeat(17)).add("a,b");
        ((ObjectNode) pack.at("/problem/limitHints/0")).put("cpuNs", Long.MAX_VALUE);
        String input = "x".repeat(4095) + "🍒\r\n\t".repeat(150_000) + " ";
        var cases = JSON.createArrayNode();
        cases.addObject().put("output", "").put("input", input).put("name", "20");
        cases.addObject().put("name", "3").put("output", " \n").put("input", "\ufeff\r\n");
        String digest = TestDataMetadata.digestOf(List.of(
                new TestDataMetadata.TestcaseEntry("20", file(input), file("")),
                new TestDataMetadata.TestcaseEntry("3", file("\ufeff\r\n"), file(" \n"))));
        var data = pack.putObject("testData");
        data.set("testcases", cases);
        data.put("digest", digest);

        var restored = read(pack);
        var staged = restored.testData();
        var directory = store.seal(staged);
        assertThat(Files.readString(Path.of(directory, "20.in"))).isEqualTo(input);
        assertThat(staged.info().testcases())
                .extracting(TestDataMetadata.TestcaseEntry::name)
                .containsExactly("20", "3");
        var export = new ByteArrayOutputStream();
        codec.write(export, restored.problem(), restored.authoring(), ID, directory, staged.info());
        assertThat(JSON.readTree(export.toByteArray())).isEqualTo(pack);
    }

    @Test
    void refusesAlteredSnapshotAndCleansEveryFailedImport() throws Exception {
        var damaged = sample();
        ((ObjectNode) damaged.get("testData")).put("digest", "0".repeat(64));
        assertThatThrownBy(() -> read(damaged))
                .isInstanceOf(ProblemApiException.class)
                .hasMessageContaining("/testData/digest");
        var pack = sample();
        // 即使测试数据排在首字段，随后的材料错误也必须清理已准备的目录。
        var reordered = JSON.createObjectNode();
        reordered.set("testData", pack.get("testData"));
        reordered.setAll(pack);
        ((ObjectNode) reordered.at("/problem/samples/0")).put("ordinal", 2);
        assertThatThrownBy(() -> read(reordered))
                .isInstanceOf(ProblemApiException.class)
                .hasMessageContaining("/problem/samples/0/ordinal");
        try (var dirs = Files.list(root.resolve(".store/published"))) {
            assertThat(dirs.toList()).isEmpty();
        }

        var restored = read(sample());
        String directory = store.seal(restored.testData());
        Files.writeString(Path.of(directory, "sample.out"), "8\n");
        assertThatThrownBy(() -> codec.write(
                        new ByteArrayOutputStream(),
                        restored.problem(),
                        restored.authoring(),
                        ID,
                        directory,
                        restored.testData().info()))
                .isInstanceOf(ProblemApiException.class)
                .hasMessageContaining("sample.out");
    }

    @Test
    void importedToolsAndGeneratorInputsCountUtf8BytesIndependentlyOfStoredAnswers() throws Exception {
        var pack = sample().putNull("testData");
        String source = "🍒".repeat(AuthoringLimits.MAX_SOURCE_BYTES / 4);
        String trial = "🍒".repeat(AuthoringLimits.MAX_TRIAL_BYTES / 4);
        var authoring = (ObjectNode) pack.get("authoring");
        var testcase = (ObjectNode) authoring.at("/cases/1");
        var wrong = (ObjectNode) authoring.at("/languages/0/wrongSolutions/0");
        authoring.put("generatorSource", source);
        wrong.put("source", source);
        testcase.put("generatorInput", trial).put("expectedOutput", trial + "x");
        try (var decoded = read(pack)) {
            assertThat(decoded.authoring()).isEqualTo(authoring);
        }
        testcase.put("generatorInput", trial + "x");
        assertThatThrownBy(() -> read(pack))
                .isInstanceOf(ProblemApiException.class)
                .hasMessageContaining("generatorInput");
        testcase.put("generatorInput", trial);
        wrong.put("source", source + "x");
        assertThatThrownBy(() -> read(pack))
                .isInstanceOf(ProblemApiException.class)
                .hasMessageContaining("wrongSolutions/0/source");
        wrong.put("source", source);
        authoring.put("generatorSource", source + "x");
        assertThatThrownBy(() -> read(pack))
                .isInstanceOf(ProblemApiException.class)
                .hasMessageContaining("generatorSource");
    }

    @Test
    void importedCoreReferencesCountUtf8BytesBeforeThePrefix() throws Exception {
        var pack = sample();
        pack.putNull("testData").putNull("authoring");
        ((ObjectNode) pack.get("problem")).put("codeMode", "CORE");
        var lang = (ObjectNode) pack.at("/problem/languages/0");
        String exact = "🍒".repeat(1 << 16);
        lang.put("referenceSource", exact);
        assertThat(read(pack).problem().at("/languages/0/referenceSource").stringValue())
                .isEqualTo(exact);
        lang.put("referenceSource", exact + "a");
        assertThatThrownBy(() -> read(pack))
                .isInstanceOf(ProblemApiException.class)
                .hasMessageContaining("referenceSource");
    }

    @Test
    void rejectsRemovedEmptySampleFlagEvenWhenFalse() throws Exception {
        var pack = sample();
        pack.putNull("testData");
        var sample = (ObjectNode) pack.at("/problem/samples/0");
        sample.put("input", "").put("output", "");
        for (boolean flag : List.of(false, true)) {
            sample.put("intentionallyEmpty", flag);
            assertThatThrownBy(() -> read(pack))
                    .isInstanceOf(ProblemApiException.class)
                    .hasMessageContaining("/problem/samples/0/intentionallyEmpty");
        }
    }

    @Test
    void rejectsUnknownKeysDuplicateKeysBadEncodingsAndInvalidNumbers() throws Exception {
        var pack = sample();
        var json = JSON.writeValueAsString(pack);
        for (String malformed : List.of(
                "\ufeff" + json,
                json + "{}",
                json.replace("\"format\":", "\"format\":1,\"format\":"),
                json.replace("\"testcases\":", "\"unknown\":false,\"testcases\":"),
                json.replace("\"oracle\":true", "\"oracle\":true,\"oracle\":true"),
                json.replace("\"slug\":", "\"unexpected\":2,\"slug\":"),
                json.replaceFirst("1000000000", "9223372036854775808"),
                json.replaceFirst("1000000000", "1.0"),
                json.replace("两数之和", "\\ud800"),
                json.replace("2 3\\n", "\\udc00"))) {
            assertThatThrownBy(
                            () -> codec.read(ID, new ByteArrayInputStream(malformed.getBytes(StandardCharsets.UTF_8))))
                    .isInstanceOf(ProblemApiException.class);
        }
        byte[] invalid = json.getBytes(StandardCharsets.UTF_8);
        invalid[50] = (byte) 0xff;
        assertThatThrownBy(() -> codec.read(ID, new ByteArrayInputStream(invalid)))
                .isInstanceOf(ProblemApiException.class);
    }

    @Test
    void distinguishesUnavailablePlansFromCorruptMaterials() throws Exception {
        var pack = sample();
        pack.putNull("testData");
        ((ObjectNode) pack.at("/authoring/cases/0")).put("sampleOrdinal", 99);
        ((ObjectNode) pack.at("/authoring")).putNull("generatorSource");
        var restored = read(pack);
        assertThat(restored.testData()).isNull();
        assertThat(restored.authoring()).isEqualTo(pack.get("authoring"));
        ((ObjectNode) pack.at("/authoring/languages/0")).put("languageId", "unlisted");
        assertThatThrownBy(() -> read(pack))
                .isInstanceOf(ProblemApiException.class)
                .hasMessageContaining("/languageId");
        pack.putNull("authoring");
        assertThat(read(pack).authoring().isNull()).isTrue();
    }

    @Test
    void enforcesFileGroupAndSerializedJsonBudgetsSeparately() throws Exception {
        byte[] bytes = JSON.writeValueAsBytes(sample());
        for (var small : List.of(storage(3, 100), storage(10, 10))) {
            var limited = new ProblemPackageCodec(store, small, new ProblemPackageProperties(DataSize.ofMegabytes(1)));
            assertThatThrownBy(() -> limited.read(ID, new ByteArrayInputStream(bytes)))
                    .isInstanceOf(ProblemApiException.class)
                    .hasMessageContaining("字节");
        }
        var limited = new ProblemPackageCodec(
                store, properties, new ProblemPackageProperties(DataSize.ofBytes(bytes.length - 1)));
        assertThatThrownBy(() -> limited.read(ID, new ByteArrayInputStream(bytes)))
                .isInstanceOf(ProblemApiException.class)
                .hasMessageContaining("字节");

        var restored = read(sample());
        var location = store.seal(restored.testData());
        assertThatThrownBy(() -> limited.write(
                        new ByteArrayOutputStream(),
                        restored.problem(),
                        restored.authoring(),
                        ID,
                        location,
                        restored.testData().info()))
                .isInstanceOf(ProblemApiException.class)
                .hasMessageContaining("字节");
    }

    private TestDataStorageProperties storage(long file, long total) {
        return new TestDataStorageProperties(
                root,
                DataSize.ofMegabytes(1),
                DataSize.ofBytes(total),
                DataSize.ofBytes(file),
                2000,
                100,
                Duration.ofHours(1));
    }

    private ProblemPackageCodec.Decoded read(ObjectNode pack) {
        return codec.read(ID, new ByteArrayInputStream(JSON.writeValueAsBytes(pack)));
    }

    private static TestDataMetadata.FileEntry file(String text) {
        var bytes = text.getBytes(StandardCharsets.UTF_8);
        return new TestDataMetadata.FileEntry(bytes.length, Sha256.hex(bytes));
    }

    private static ObjectNode sample() throws Exception {
        String protocol = Files.readString(Path.of("../../../docs/protocols/problem-package.md"));
        int start = protocol.indexOf("```json\n") + 8;
        return (ObjectNode) JSON.readTree(protocol.substring(start, protocol.indexOf("\n```", start)));
    }
}
