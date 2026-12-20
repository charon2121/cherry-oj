package com.cherryoj.problemservice.storage;

import java.io.InputStream;
import java.util.List;
import java.util.function.Predicate;

/**
 * 题目的测试数据目录，布局见 docs/protocols/testdata.md。
 *
 * {@link #prepare} 校验 ZIP 并写入暂存目录，{@link #seal} 交付完整的独立目录。
 * 当前地址由数据库选定。交付和回收同一道题的数据时，调用方持有相同的题目行锁。
 */
public interface TestDataStore {

    Prepared prepare(String problemId, InputStream zip) throws AssetException;

    /** 使用经过审核的判题顺序，清单必须与 ZIP 的测试点集合完全相符。 */
    Prepared prepareArchive(String problemId, InputStream zip, List<String> order) throws AssetException;

    /** 生成新的独立暂存目录，保留原有顺序，再依次追加已核对的候选测试点。 */
    Prepared prepareAppend(String location, Info original, Prepared candidate) throws AssetException;

    /** 逐个匹配同名、输入相同的测试点，仅替换输出。没有原数据或有任何不匹配的候选都拒绝整套更新。 */
    Prepared prepareOutputUpdate(String location, Info original, Prepared candidate) throws AssetException;

    /** 核对题号和发布目录的归属，读取 testdata.json。 */
    Info describe(String problemId, String location) throws AssetException;

    /** 流式核对清单列出的所有输入与输出，不将整份数据载入内存。 */
    void verifyFiles(String problemId, String location, Info info) throws AssetException;

    Prepared prepareEdits(String problemId, String location, Info original, List<EditedCase> testcases)
            throws AssetException;

    OpenFile openFile(String problemId, String location, Info info, String fileName) throws AssetException;

    /** 仅读取本次审核已验证的暂存文件，不发布目录。 */
    String readCandidateFile(Prepared candidate, String fileName, int maxBytes) throws AssetException;

    /** 写好目录后返回其绝对地址，供调用方写入数据库。 */
    String seal(Prepared prepared) throws AssetException;

    /** 丢弃暂存目录。已交付目录由回收流程在确认数据库引用后处理。 */
    void discard(Prepared prepared);

    List<StoredDirectory> storedDirectories();

    /** 标记未引用目录，或回收已过保留期的目录。 */
    void reclaim(StoredDirectory directory, Predicate<String> isReferenced);

    /** 清理中断的上传留下的临时文件。 */
    RecoveryResult recover();

    record Info(
            String digest,
            int testcaseCount,
            long totalBytes,
            long maxTestcaseIoBytes,
            List<TestDataMetadata.TestcaseEntry> testcases) {
        /** 存储容量与执行容量独立，私有题可先保存材料再修正。 */
        public String executionProblem() {
            for (var item : testcases) {
                if (item.input().sizeBytes() > (64L << 20)) return "测试数据「" + item.name() + ".in」超过标准输入上限 64 MiB。";
                if (item.output().sizeBytes() > (1L << 20)) return "标准答案「" + item.name() + ".out」超过标准输出上限 1 MiB。";
            }
            return null;
        }
    }

    record Prepared(String problemId, String generation, Info info) {}

    record EditedCase(String name, String sourceName, String input, String output) {}

    record OpenFile(InputStream content, long sizeBytes) implements AutoCloseable {
        @Override
        public void close() throws java.io.IOException {
            content.close();
        }
    }

    record StoredDirectory(String problemId, String generation) {}

    record RecoveryResult(int temporaryFilesDeleted, int temporaryDirectoriesDeleted) {}

    /**
     * message 是原因代码（如 TEST_DATA_COMPRESSION_RATIO_EXCEEDED）；entry 是出问题的 ZIP 条目名，limit 是触发的上限
     * （已格式化，如"64 MiB"），都可能为 null。面向管理员的文字由 TestDataService 按代码拼出。
     */
    final class AssetException extends Exception {
        private final Kind kind;
        private final String entry;
        private final String limit;

        public AssetException(Kind kind, String message) {
            this(kind, message, null, null);
        }

        public AssetException(Kind kind, String message, String entry, String limit) {
            super(message);
            this.kind = kind;
            this.entry = entry;
            this.limit = limit;
        }

        public AssetException(Kind kind, String message, Throwable cause) {
            super(message, cause);
            this.kind = kind;
            this.entry = null;
            this.limit = null;
        }

        public Kind kind() {
            return kind;
        }

        public String entry() {
            return entry;
        }

        public String limit() {
            return limit;
        }
    }

    enum Kind {
        PAYLOAD_TOO_LARGE,
        INVALID_ARCHIVE,
        INVALID_EDIT,
        CONTENT_CHANGED,
        STORAGE_UNAVAILABLE,
        NOT_FOUND,
        FILE_NOT_FOUND
    }
}
