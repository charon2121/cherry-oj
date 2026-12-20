package com.cherryoj.http;

public final class Utf8 {
    private Utf8() {}

    /** 无需额外分配编码缓冲区。含无效 Unicode 标量时返回 -1，空串的长度为 0。 */
    public static long length(String text) {
        long bytes = 0;
        for (int i = 0; i < text.length(); i++) {
            int cp = text.codePointAt(i);
            if (cp <= 0x7f) bytes++;
            else if (cp <= 0x7ff) bytes += 2;
            else if (cp > 0xffff) {
                i++;
                bytes += 4;
            } else if (Character.isSurrogate((char) cp)) {
                return -1;
            } else bytes += 3;
        }
        return bytes;
    }

    public static boolean fits(String text, long maxBytes) {
        long size = length(text);
        return size >= 0 && size <= maxBytes;
    }
}
