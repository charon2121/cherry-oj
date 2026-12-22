package com.cherryoj.http;

import static com.cherryoj.contract.ExecutionLimits.MAX_DRIVER_BYTES;
import static com.cherryoj.contract.ExecutionLimits.MAX_HISTORY_PAGE_SIZE;
import static com.cherryoj.contract.ExecutionLimits.MAX_INPUT_BYTES;
import static com.cherryoj.contract.ExecutionLimits.MAX_MESSAGE_CODE_POINTS;
import static com.cherryoj.contract.ExecutionLimits.MAX_PREFIX_BYTES;
import static com.cherryoj.contract.ExecutionLimits.MAX_SOLUTION_BYTES;
import static com.cherryoj.contract.ExecutionLimits.MAX_SOURCE_BYTES;
import static com.cherryoj.contract.ProblemTextLimits.MAX_TITLE_CODE_POINTS;

/** 单个控制字节的 JSON 转义最多占六字节。还要给题名、标识符、限制推导依据等留出空间。
 * 仅限制传输字节数，解码后仍须逐字段校验。 */
public final class ExecutionJsonLimits {
    private ExecutionJsonLimits() {}

    private static final int METADATA_BYTES = 128 * 1024;
    // 题名、诊断的每个补充平面字符均可能被转义成一对代理项，共 12 字节。每行另留结果字段的空间。
    public static final int HISTORY_PAGE_BYTES =
            METADATA_BYTES + MAX_HISTORY_PAGE_SIZE * (12 * (MAX_MESSAGE_CODE_POINTS + MAX_TITLE_CODE_POINTS) + 1024);
    public static final int PUBLIC_RUN_BYTES = METADATA_BYTES + 6 * (MAX_SOURCE_BYTES + MAX_INPUT_BYTES);
    public static final int SNAPSHOT_BYTES = METADATA_BYTES + 6 * (MAX_DRIVER_BYTES + MAX_PREFIX_BYTES);
    public static final int JUDGE_INPUT_BYTES = METADATA_BYTES + 6 * (MAX_DRIVER_BYTES + MAX_SOLUTION_BYTES);
    public static final int INTERNAL_RUN_BYTES = JUDGE_INPUT_BYTES + 6 * MAX_INPUT_BYTES;
}
