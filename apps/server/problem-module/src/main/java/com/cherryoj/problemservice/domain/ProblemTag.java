package com.cherryoj.problemservice.domain;

import java.util.regex.Pattern;

/** 对齐题包的 ECMAScript 空白字符集，保留逗号及标签内部的所有原文。 */
public final class ProblemTag {
    private static final Pattern PADDING = Pattern.compile("^[\\p{Z}\\t-\\r\\ufeff]+|[\\p{Z}\\t-\\r\\ufeff]+$");

    private ProblemTag() {}

    public static String normalize(String raw) {
        if (raw == null || raw.codePointCount(0, raw.length()) > 32) return null;
        String value = PADDING.matcher(raw).replaceAll("");
        return value.isEmpty() || value.codePoints().anyMatch(c -> Character.getType(c) == Character.SURROGATE)
                ? null
                : value;
    }
}
