package com.cherryoj.problem.application;

import static com.cherryoj.problem.application.AuthoringInput.*;

import com.cherryoj.contract.AuthoringLimits;
import com.cherryoj.contract.States;
import com.cherryoj.contract.States.VerificationKind;
import com.cherryoj.contract.judging.VerificationTrial;
import com.cherryoj.problem.storage.TestDataMetadata;
import com.cherryoj.text.Utf8;
import java.util.*;
import tools.jackson.databind.JsonNode;

/** 两个入口共享同一校验；网页只能运行已保存版本，助手的当次程序不覆盖管理员的程序。 */
record VerificationRequest(
        VerificationKind kind,
        Integer version,
        String source,
        String candidateJobId,
        List<String> names,
        List<VerificationTrial> examples,
        String testDataDigest,
        boolean bot) {

    static VerificationRequest parse(JsonNode body, boolean bot) {
        if (bot) fields(body, "problemId", "kind", "version", "source", "names", "candidateJobId", "cases");
        else fields(body, "clientRequestId", "kind", "version", "testDataDigest", "names", "candidateJobId");
        if (body.size() != (bot ? 7 : 6)) throw invalid("验证请求缺少字段。");
        var kind = parseEnum(VerificationKind.class, requiredText(body, "kind", 8), "请选择验证方式。");
        Integer version = body.path("version").isNull() ? null : (int) integer(body, "version", 1, Integer.MAX_VALUE);
        String source = !bot || body.path("source").isNull() ? null : source(body);
        if ((version == null) == (source == null)) throw invalid("请选择已保存的程序版本或提供本次完整的 C++ 源码。");
        String digest = null;
        if (!bot) {
            digest = requiredText(body, "testDataDigest", 64);
            if (!TestDataMetadata.validDigest(digest)) throw invalid("数据指纹格式无效。");
        }
        String candidate = body.path("candidateJobId").isNull() ? null : uuid(body, "candidateJobId");
        var names = new LinkedHashSet<String>();
        var selected = body.path("names");
        if (!selected.isArray() || selected.size() > TestDataMetadata.MAX_CASES) throw invalid("测试点数量无效。");
        for (var item : selected) {
            String name = item.stringValue("");
            if (!TestDataMetadata.NAME.matcher(name).matches() || !names.add(name)) throw invalid("测试点名称无效或重复。");
        }
        var examples = new ArrayList<VerificationTrial>();
        if (bot && !body.path("cases").isNull()) {
            var cases = body.path("cases");
            if (candidate != null
                    || !names.isEmpty()
                    || !cases.isArray()
                    || cases.isEmpty()
                    || cases.size() > States.DRIVER_CASE_LIMIT) throw invalid("自编对照须单独验证，每批 1–8 组。");
            for (var item : cases) {
                fields(item, "input", "expected");
                var input = item.path("input").stringValue(null);
                var expected = item.path("expected").stringValue(null);
                if (input == null
                        || expected == null
                        || !Utf8.fits(input, States.DRIVER_CASE_BYTES)
                        || !Utf8.fits(expected, States.DRIVER_CASE_BYTES)) throw invalid("自编对照每侧最多 16 KiB。");
                examples.add(new VerificationTrial(String.valueOf(examples.size() + 1), input, expected));
            }
        }
        return new VerificationRequest(
                kind, version, source, candidate, List.copyOf(names), List.copyOf(examples), digest, bot);
    }

    static String uuid(JsonNode body, String key) {
        String value = requiredText(body, key, 36);
        if (!value.matches(States.UUID_PATTERN)) throw invalid("编号格式无效。");
        return value;
    }

    static String source(JsonNode body) {
        String source = requiredText(body, "source", AuthoringLimits.MAX_SOURCE_BYTES);
        if (source.indexOf(0) >= 0) throw invalid("程序不能包含空字符。");
        return source;
    }
}
