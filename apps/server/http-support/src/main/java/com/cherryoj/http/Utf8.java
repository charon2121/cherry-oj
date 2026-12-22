package com.cherryoj.http;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

public final class Utf8 {
    private Utf8() {}

    /** 提交冻结、判题校验和标定审计对同一份源码必须生成同一个小写十六进制摘要。 */
    public static String sha256(String text) {
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** 无需额外分配编码缓冲区。含无效 Unicode 标量时返回 -1，空串的长度为 0。 */
    public static long length(String text) {
        long bytes = 0;
        for (int i = 0; i < text.length(); ) {
            int cp = text.codePointAt(i);
            int size = width(cp);
            if (size < 0) return -1;
            bytes += size;
            i += Character.charCount(cp);
        }
        return bytes;
    }

    /** 取不超过指定字节数的最长有效前缀，不切断码点。 */
    public static String prefix(String text, int maxBytes) {
        int end = 0;
        while (end < text.length()) {
            int cp = text.codePointAt(end);
            int size = width(cp);
            if (size < 0 || size > maxBytes) break;
            maxBytes -= size;
            end += Character.charCount(cp);
        }
        return text.substring(0, end);
    }

    /** JSON Schema 的 maxLength 按 Unicode 码点计。遇到未配对的代理项就停止。 */
    public static String prefixCodePoints(String text, int maxCodePoints) {
        return text.substring(0, codePointEnd(text, maxCodePoints));
    }

    public static boolean fitsCodePoints(String text, int maxCodePoints) {
        return codePointEnd(text, maxCodePoints) == text.length();
    }

    private static int codePointEnd(String text, int maxCodePoints) {
        int end = 0;
        while (end < text.length() && maxCodePoints-- > 0) {
            int cp = text.codePointAt(end);
            if (width(cp) < 0) break;
            end += Character.charCount(cp);
        }
        return end;
    }

    private static int width(int cp) {
        if (cp <= 0x7f) return 1;
        if (cp <= 0x7ff) return 2;
        if (cp > 0xffff) return 4;
        return Character.isSurrogate((char) cp) ? -1 : 3;
    }

    public static boolean fits(String text, long maxBytes) {
        long size = length(text);
        return size >= 0 && size <= maxBytes;
    }
}
