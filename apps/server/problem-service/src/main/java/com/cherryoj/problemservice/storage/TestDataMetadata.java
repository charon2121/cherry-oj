package com.cherryoj.problemservice.storage;

import com.cherryoj.contract.States;
import com.cherryoj.problemservice.domain.Sha256;
import java.math.BigInteger;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.regex.Pattern;

/** testdata.json 的结构与规则，与 docs/protocols/testdata.md 一一对应。 */
public final class TestDataMetadata {

    public static final String FILE_NAME = "testdata.json";
    public static final int SCHEMA_VERSION = 1;
    public static final int MAX_CASES = 1000;

    /** 测试点名字会拼进路径和 URL；加上 .in / .out 后不超过 128 个字符。 */
    private static final String CASE_NAME = "[A-Za-z0-9][A-Za-z0-9._-]{0,123}";

    public static final Pattern NAME = Pattern.compile("^" + CASE_NAME + "$");
    static final Pattern CASE_FILE = Pattern.compile("^(" + CASE_NAME + ")\\.(in|out)$");

    private static final Pattern SHA256 = Pattern.compile(States.TEST_DATA_DIGEST);

    private TestDataMetadata() {}

    public static boolean validDigest(String digest) {
        return digest != null && SHA256.matcher(digest).matches();
    }

    public record FileEntry(long sizeBytes, String sha256) {}

    public record TestcaseEntry(String name, FileEntry input, FileEntry output) {}

    public record Document(
            int schemaVersion, int testcaseCount, long totalBytes, String digest, List<TestcaseEntry> testcases) {

        /** 按给定顺序（即判题顺序）生成文档：总字节数与 digest 都由测试点算出。 */
        public static Document of(List<TestcaseEntry> testcases) {
            long total = testcases.stream()
                    .mapToLong(c -> c.input().sizeBytes() + c.output().sizeBytes())
                    .sum();
            return new Document(SCHEMA_VERSION, testcases.size(), total, digestOf(testcases), List.copyOf(testcases));
        }

        /** 文件不合规时返回原因，合规返回 null。读取方用它拒绝被改坏或不认识的元数据。 */
        public String problem() {
            if (schemaVersion != SCHEMA_VERSION) {
                return "schemaVersion is " + schemaVersion + ", only " + SCHEMA_VERSION + " is supported";
            }
            if (testcases == null
                    || testcaseCount < 1
                    || testcaseCount > MAX_CASES
                    || testcases.size() != testcaseCount) {
                return "testcaseCount must be between 1 and " + MAX_CASES + " and match testcases";
            }
            long total = 0;
            var names = new HashSet<String>();
            for (TestcaseEntry entry : testcases) {
                if (entry == null
                        || entry.name() == null
                        || !NAME.matcher(entry.name()).matches()
                        || !names.add(entry.name())
                        || !valid(entry.input())
                        || !valid(entry.output())) {
                    return "a case has an invalid name or file entry";
                }
                if (Long.MAX_VALUE - total - entry.input().sizeBytes()
                        < entry.output().sizeBytes()) {
                    return "totalBytes exceeds the supported range";
                }
                total += entry.input().sizeBytes() + entry.output().sizeBytes();
            }
            if (total != totalBytes) {
                return "totalBytes is " + totalBytes + " but the files add up to " + total;
            }
            if (!digestOf(testcases).equals(digest)) {
                return "digest does not match the testcases";
            }
            return null;
        }

        private static boolean valid(FileEntry file) {
            return file != null && file.sizeBytes() >= 0 && validDigest(file.sha256());
        }
    }

    /**
     * 对每个测试点按顺序生成两行 {@code "<sha256>  <name>.in\n"}、{@code "<sha256>  <name>.out\n"}，拼接后取 SHA-256。
     * 可以用 {@code sha256sum} 的输出格式复现；顺序是内容指纹的一部分。
     */
    public static String digestOf(List<TestcaseEntry> testcases) {
        StringBuilder lines = new StringBuilder();
        for (TestcaseEntry entry : testcases) {
            lines.append(entry.input().sha256())
                    .append("  ")
                    .append(entry.name())
                    .append(".in\n");
            lines.append(entry.output().sha256())
                    .append("  ")
                    .append(entry.name())
                    .append(".out\n");
        }
        return Sha256.hex(lines.toString());
    }

    /** 写入方的默认顺序：能解析成整数的名字按数值升序，其余按字符串序排在后面。 */
    public static Comparator<String> defaultOrder() {
        return (a, b) -> {
            boolean aNumber = a.chars().allMatch(c -> c >= '0' && c <= '9');
            boolean bNumber = b.chars().allMatch(c -> c >= '0' && c <= '9');
            if (aNumber && bNumber) {
                int byValue = new BigInteger(a).compareTo(new BigInteger(b));
                return byValue != 0 ? byValue : a.compareTo(b);
            }
            if (aNumber != bNumber) {
                return aNumber ? -1 : 1;
            }
            return a.compareTo(b);
        };
    }
}
