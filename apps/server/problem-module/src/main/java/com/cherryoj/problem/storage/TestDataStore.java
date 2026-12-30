package com.cherryoj.problem.storage;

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
    long MAX_ANSWER_BYTES = 1L << 20;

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
                if (item.output().sizeBytes() > MAX_ANSWER_BYTES) return "标准答案「" + item.name() + ".out」超过标准输出上限 1 MiB。";
            }
            return null;
        }
    }

    /** 交付前由调用方持有，退出作用域只清理暂存目录。已交付目录由回收流程核对引用后处理。 */
    interface Prepared extends AutoCloseable {
        String problemId();

        String generation();

        Info info();

        @Override
        void close();
    }

    record EditedCase(String name, String sourceName, String input, String output) {}

    record OpenFile(InputStream content, long sizeBytes) implements AutoCloseable {
        @Override
        public void close() throws java.io.IOException {
            content.close();
        }
    }

    record StoredDirectory(String problemId, String generation) {}

    record RecoveryResult(int temporaryFilesDeleted, int temporaryDirectoriesDeleted) {}

    /** 原因决定分类，避免存储层把同一故障报成不同的 HTTP 错误。 */
    enum Reason {
        ARCHIVE_TOO_LARGE(Kind.PAYLOAD_TOO_LARGE),
        ENTRY_TOO_LARGE(Kind.PAYLOAD_TOO_LARGE),
        EXPANDED_SIZE_EXCEEDED(Kind.PAYLOAD_TOO_LARGE),
        COMPRESSION_RATIO_EXCEEDED(Kind.PAYLOAD_TOO_LARGE),
        EDIT_ENTRY_TOO_LARGE(Kind.PAYLOAD_TOO_LARGE),
        EDIT_SIZE_EXCEEDED(Kind.PAYLOAD_TOO_LARGE),

        INVALID_ZIP(Kind.INVALID_ARCHIVE),
        UNSAFE_ENTRY_PATH(Kind.INVALID_ARCHIVE),
        DUPLICATE_ENTRY(Kind.INVALID_ARCHIVE),
        ENTRY_NOT_REGULAR_FILE(Kind.INVALID_ARCHIVE),
        UNEXPECTED_ENTRY(Kind.INVALID_ARCHIVE),
        MIXED_ROOTS(Kind.INVALID_ARCHIVE),
        NO_TESTCASES(Kind.INVALID_ARCHIVE),
        CASE_PAIR_REQUIRED(Kind.INVALID_ARCHIVE),
        FILE_NOT_UTF8(Kind.INVALID_ARCHIVE),
        TOO_MANY_FILES(Kind.INVALID_ARCHIVE),
        TOO_MANY_CASES(Kind.INVALID_ARCHIVE),
        ARCHIVE_CHANGED(Kind.INVALID_ARCHIVE),

        EDIT_TOO_MANY_FILES(Kind.INVALID_EDIT),
        DUPLICATE_CASES(Kind.INVALID_EDIT),
        DUPLICATE_SOURCES(Kind.INVALID_EDIT),
        SOURCE_CASE_NOT_FOUND(Kind.INVALID_EDIT),
        INPUT_MISMATCH(Kind.INVALID_EDIT),
        EDIT_PAIR_REQUIRED(Kind.INVALID_EDIT),
        EDIT_NOT_UTF8(Kind.INVALID_EDIT),
        EDIT_CASE_NAME_INVALID(Kind.INVALID_EDIT),
        CASE_COUNT_INVALID(Kind.INVALID_EDIT),

        STORAGE_READ_FAILED(Kind.STORAGE_UNAVAILABLE),
        STORAGE_WRITE_FAILED(Kind.STORAGE_UNAVAILABLE),
        GENERATION_INVALID(Kind.STORAGE_UNAVAILABLE),
        GENERATION_UNAVAILABLE(Kind.STORAGE_UNAVAILABLE),
        METADATA_INVALID(Kind.STORAGE_UNAVAILABLE),
        METADATA_TOO_LARGE(Kind.STORAGE_UNAVAILABLE),
        LOCATION_INVALID(Kind.STORAGE_UNAVAILABLE),
        PROBLEM_ID_INVALID(Kind.STORAGE_UNAVAILABLE),
        SEAL_FAILED(Kind.STORAGE_UNAVAILABLE),

        CHANGED(Kind.CONTENT_CHANGED),
        NOT_FOUND(Kind.NOT_FOUND),
        FILE_NOT_FOUND(Kind.FILE_NOT_FOUND);

        private final Kind kind;

        Reason(Kind kind) {
            this.kind = kind;
        }

        private String logCode() {
            // 上传和编辑各有独立提示，诊断日志沿用同一个文件数超限代码。
            return "TEST_DATA_" + (this == EDIT_TOO_MANY_FILES ? TOO_MANY_FILES : this).name();
        }
    }

    /** entry 和 limit 是可选的展示参数，不传入底层异常文本或服务器路径。 */
    final class AssetException extends Exception {
        private final Reason reason;
        private final String entry;
        private final String limit;

        public AssetException(Reason reason) {
            this(reason, null, null);
        }

        public AssetException(Reason reason, String entry) {
            this(reason, entry, null);
        }

        public AssetException(Reason reason, String entry, String limit) {
            super(reason.logCode());
            this.reason = reason;
            this.entry = entry;
            this.limit = limit;
        }

        public AssetException(Reason reason, Throwable cause) {
            super(reason.logCode(), cause);
            this.reason = reason;
            this.entry = null;
            this.limit = null;
        }

        public Reason reason() {
            return reason;
        }

        public Kind kind() {
            return reason.kind;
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
