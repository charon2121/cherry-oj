package com.cherryoj.http;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;

class Utf8Tests {
    @Test
    void clippingNeverSplitsACharacter() {
        assertThat(Utf8.prefix("中文", 4)).isEqualTo("中");
        String text = "aé中🌸b";
        assertThat(Utf8.length(text)).isEqualTo(text.getBytes(StandardCharsets.UTF_8).length);
        assertThat(Utf8.prefix(text, 0)).isEmpty();
        assertThat(Utf8.prefix(text, 2)).isEqualTo("a");
        assertThat(Utf8.prefix(text, 9)).isEqualTo("aé中");
        assertThat(Utf8.prefix(text, 10)).isEqualTo("aé中🌸");
        assertThat(Utf8.prefix(text, 11)).isEqualTo(text);
        assertThat(Utf8.prefixCodePoints(text, 4)).isEqualTo("aé中🌸");
        assertThat(Utf8.fitsCodePoints(text, 4)).isFalse();
        assertThat(Utf8.fitsCodePoints(text, 5)).isTrue();
    }

    @Test
    void isolatedSurrogatesAreNeverCountedAsValidText() {
        for (String text : new String[] {"a\ud800b", "a\udc00b"}) {
            assertThat(Utf8.length(text)).isEqualTo(-1);
            assertThat(Utf8.fits(text, 100)).isFalse();
            assertThat(Utf8.prefix(text, 100)).isEqualTo("a");
            assertThat(Utf8.prefixCodePoints(text, 100)).isEqualTo("a");
            assertThat(Utf8.fitsCodePoints(text, 100)).isFalse();
        }
    }
}
