package com.cherryoj.http;

import com.cherryoj.contract.States;
import java.util.List;
import java.util.function.Supplier;

/** 只校验 HTTP 头组合及格式。当前可见性和基线仍由题目服务锁内核对。 */
public record TestDataHeaders(String base, List<String> ids) {
    public static final String BASE = "X-Test-Data-Base";
    public static final String REUSE = "X-Reuse-Limits";

    public static TestDataHeaders read(
            List<String> bases, List<String> reuse, boolean zip, Supplier<? extends RuntimeException> invalid) {
        if (bases == null || bases.isEmpty()) {
            if (reuse != null && !reuse.isEmpty()) throw invalid.get();
            return new TestDataHeaders(null, List.of());
        }
        if (bases.size() != 1) throw invalid.get();
        String base = bases.getFirst();
        if (reuse == null || reuse.isEmpty()) {
            if (!zip || !base.matches(States.ZIP_BASE)) throw invalid.get();
            return new TestDataHeaders(base, List.of());
        }
        if (!base.matches(States.TEST_DATA_DIGEST) || reuse.size() != 1) throw invalid.get();
        String value = reuse.getFirst();
        if (value.length() > States.REUSE_MAX_LENGTH || !value.matches(States.REUSE_LIMITS)) throw invalid.get();
        var ids = List.of(value.split(","));
        if (ids.stream().distinct().count() != ids.size()) throw invalid.get();
        return new TestDataHeaders(base, ids);
    }
}
