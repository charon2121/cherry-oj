package com.cherryoj.problemservice.application;

import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.storage.TestDataStore.AssetException;
import org.springframework.http.HttpStatus;

/** 测试数据存储错误在管理接口上的状态、错误码与提示。 */
final class TestDataProblems {
    private TestDataProblems() {}

    static ProblemApiException from(AssetException error) {
        String detail = detail(error);
        return switch (error.kind()) {
            case PAYLOAD_TOO_LARGE ->
                new ProblemApiException(HttpStatus.CONTENT_TOO_LARGE, "PAYLOAD_TOO_LARGE", detail);
            case INVALID_ARCHIVE ->
                new ProblemApiException(HttpStatus.UNPROCESSABLE_CONTENT, "INVALID_TEST_DATA_ARCHIVE", detail);
            case INVALID_EDIT -> new ProblemApiException(HttpStatus.UNPROCESSABLE_CONTENT, "VALIDATION_FAILED", detail);
            case NOT_FOUND -> new ProblemApiException(HttpStatus.NOT_FOUND, "TEST_DATA_NOT_FOUND", detail);
            case FILE_NOT_FOUND -> new ProblemApiException(HttpStatus.NOT_FOUND, "TEST_DATA_FILE_NOT_FOUND", detail);
            case CONTENT_CHANGED -> new ProblemApiException(HttpStatus.CONFLICT, "TEST_DATA_CHANGED", detail);
            case STORAGE_UNAVAILABLE ->
                new ProblemApiException(HttpStatus.SERVICE_UNAVAILABLE, "TEST_DATA_STORAGE_UNAVAILABLE", detail);
        };
    }

    private static String detail(AssetException error) {
        String entry = error.entry();
        String limit = error.limit();
        return switch (error.reason()) {
            case DUPLICATE_CASES -> "测试点名称「" + entry + "」重复，请更换名称。";
            case DUPLICATE_SOURCES -> "同一旧测试点只能引用一次。";
            case SOURCE_CASE_NOT_FOUND -> "原测试点「" + entry + "」不存在。";
            case INPUT_MISMATCH -> "测试点「" + entry + "」的输入不一致，无法仅更新输出。";
            case EDIT_PAIR_REQUIRED -> "新测试点「" + entry + "」需要同时提供输入和输出。";
            case EDIT_NOT_UTF8 -> "「" + entry + "」不能编码为 UTF-8 文本。";
            case EDIT_TOO_MANY_FILES -> "测试数据的文件数量超过上限。";
            case INVALID_ZIP -> "无法读取该 ZIP，请确认文件没有损坏后重试。";
            case UNSAFE_ENTRY_PATH -> "ZIP 里有不安全的路径（绝对路径、上级目录 ..、反斜杠或超长名字），请重新打包。";
            case DUPLICATE_ENTRY -> "「" + entry + "」在 ZIP 里出现了不止一次，请只保留一份。";
            case ENTRY_NOT_REGULAR_FILE ->
                "「" + entry + "」不是可读取的普通文件。请检查是否包含符号链接、特殊文件、加密条目或不支持的压缩格式。请用系统自带的压缩功能或 zip 命令重新打包。";
            case UNEXPECTED_ENTRY ->
                "「" + entry + "」不是测试数据文件。只接受「名字.in」「名字.out」，名字由英文字母、数字、点、下划线或连字符组成，" + "放在根目录或一个外层文件夹里。";
            case MIXED_ROOTS -> "测试数据要么都在根目录，要么都在同一个外层文件夹里；「" + entry + "」和其他文件不在同一处。";
            case NO_TESTCASES -> "ZIP 里没有找到 .in/.out 文件。";
            case CASE_PAIR_REQUIRED -> "缺少「" + entry + "」：每个测试点都必须同时有同名的 .in 和 .out 文件。";
            case FILE_NOT_UTF8 -> "「" + entry + "」不是 UTF-8 文本，请转换编码后重新打包。";
            case TOO_MANY_FILES -> "ZIP 里的文件超过 " + limit + " 个的上限。";
            case TOO_MANY_CASES -> "测试点超过 " + limit + " 个的上限。";
            case ARCHIVE_TOO_LARGE -> "ZIP 超过 " + limit + " 的上传上限。";
            case ENTRY_TOO_LARGE -> "「" + entry + "」解压后超过单个文件 " + limit + " 的上限。";
            case EXPANDED_SIZE_EXCEEDED -> "解压后的总大小超过 " + limit + " 的上限。";
            case COMPRESSION_RATIO_EXCEEDED ->
                "「" + entry + "」的压缩比超过 " + limit + " 倍的上限：内容重复度太高，会被当作压缩炸弹拦下。请让这组数据不那么重复后重试。";
            case EDIT_ENTRY_TOO_LARGE -> "「" + entry + "」超过单个在线编辑文件 " + limit + " 的上限。";
            case EDIT_SIZE_EXCEEDED -> "测试数据总大小超过 " + limit + " 的上限。";
            case EDIT_CASE_NAME_INVALID, CASE_COUNT_INVALID -> "测试点清单无效。";
            case ARCHIVE_CHANGED -> "测试数据 ZIP 格式无效。";
            case NOT_FOUND -> "题目的测试数据读取不到，请重新上传。";
            case FILE_NOT_FOUND -> "当前测试数据中没有这个文件。";
            case CHANGED -> "测试数据文件「" + entry + "」与清单不一致，请核对并重新保存。";
            case STORAGE_READ_FAILED,
                    STORAGE_WRITE_FAILED,
                    GENERATION_INVALID,
                    GENERATION_UNAVAILABLE,
                    METADATA_INVALID,
                    METADATA_TOO_LARGE,
                    LOCATION_INVALID,
                    PROBLEM_ID_INVALID,
                    SEAL_FAILED -> "测试数据暂时不可用。";
        };
    }
}
