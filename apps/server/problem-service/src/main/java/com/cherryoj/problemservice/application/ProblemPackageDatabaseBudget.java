package com.cherryoj.problemservice.application;

import com.cherryoj.problemservice.api.ProblemApiException;
import java.io.OutputStream;
import java.sql.SQLException;
import org.springframework.http.HttpStatus;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** 只比较一条数据库记录需要的字段。测试文件独立落盘，不占用 MySQL 的数据包。 */
final class ProblemPackageDatabaseBudget {
    private ProblemPackageDatabaseBudget() {}

    static void check(ObjectMapper json, long limit, JsonNode problem, JsonNode authoring, boolean creating) {
        if (creating) {
            requireFits(
                    "/problem",
                    strings(
                                    problem,
                                    "slug",
                                    "title",
                                    "statementMarkdown",
                                    "inputDescriptionMarkdown",
                                    "outputDescriptionMarkdown",
                                    "constraintsMarkdown",
                                    "hintMarkdown")
                            + encoded(json, problem.get("tags")),
                    limit);
            for (var sample : problem.get("samples")) {
                requireFits(
                        "/problem/samples/" + (sample.get("ordinal").asInt() - 1),
                        strings(sample, "input", "output", "explanationMarkdown"),
                        limit);
            }
        }
        requireFits(
                "/authoring + /problem/limitHints",
                encoded(json, authoring) + encoded(json, problem.get("limitHints")),
                limit);
        for (var lang : problem.get("languages")) {
            long reference = strings(lang, "referenceSource");
            long code = strings(lang, "starterCode", "judgeTemplate");
            String path = "语言 " + lang.get("id").asString();
            if (!lang.get("allowed").asBoolean()) requireFits(path, reference + code, limit);
            else {
                requireFits(path, reference, limit);
                if (creating) requireFits(path, code, limit);
            }
        }
    }

    private static void requireFits(String field, long bytes, long limit) {
        if (bytes > limit)
            throw new ProblemApiException(
                    HttpStatus.PAYLOAD_TOO_LARGE,
                    "PAYLOAD_TOO_LARGE",
                    field + " 的存储内容共 " + bytes + " 字节，超过本站数据库单个数据包上限 " + limit
                            + " 字节。请提高 MySQL max_allowed_packet 或缩小这部分材料。");
    }

    // 除字段字节外，驱动实际发送的 SQL 还可能包含引号、转义与语句本身。在接近边界时保留可恢复的诊断。
    static RuntimeException translate(RuntimeException error, long limit) {
        for (Throwable cause = error; cause != null; cause = cause.getCause()) {
            if (cause.getClass().getSimpleName().equals("PacketTooBigException")
                    || cause instanceof SQLException sql
                            && (sql.getErrorCode() == 1153 || sql.getErrorCode() == 3150)) {
                return new ProblemApiException(
                        HttpStatus.PAYLOAD_TOO_LARGE,
                        "PAYLOAD_TOO_LARGE",
                        "包含 SQL 编码的材料超过本站数据库单个数据包上限 " + limit + " 字节。请提高 MySQL max_allowed_packet 或缩小材料。");
            }
        }
        return error;
    }

    private static long strings(JsonNode row, String... names) {
        long total = 0;
        for (String name : names) {
            var field = row.get(name);
            if (field.isString())
                total += field.asString()
                        .codePoints()
                        .mapToLong(cp -> cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4)
                        .sum();
        }
        return total;
    }

    private static long encoded(ObjectMapper json, JsonNode value) {
        if (value.isNull()) return 0;
        var size = new OutputStream() {
            long bytes;

            @Override
            public void write(int ignored) {
                bytes++;
            }

            @Override
            public void write(byte[] buffer, int offset, int length) {
                bytes += length;
            }
        };
        json.writeValue(size, value);
        return size.bytes;
    }
}
