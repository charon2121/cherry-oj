package com.cherryoj.server.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

class TestDataHeadersTests {
    private static final String DIGEST = "a".repeat(64);
    private static final List<String> IDS = IntStream.range(0, 33)
            .mapToObj(i -> "00000000-0000-0000-0000-%012x".formatted(i))
            .toList();

    @Test
    void acceptsNoConfirmationOrOneZipBaselineOrReviewedPair() {
        assertThat(read(null, null, false).base()).isNull();
        assertThat(read(List.of(), List.of(), true).base()).isNull();
        for (var base : List.of("NONE", DIGEST)) {
            assertThat(read(List.of(base), null, true).base()).isEqualTo(base);
        }
        for (var ids : List.of(IDS.subList(0, 1), IDS.subList(0, 32))) {
            for (var zip : List.of(true, false)) {
                assertThat(read(List.of(DIGEST), List.of(String.join(",", ids)), zip)
                                .ids())
                        .isEqualTo(ids);
            }
        }
    }

    @Test
    void rejectsMissingMalformedAndRepeatedValues() {
        var one = IDS.getFirst();
        reject(List.of("NONE"), null, false);
        reject(List.of(DIGEST), List.of(), false);
        reject(List.of(DIGEST.toUpperCase()), null, true);
        reject(List.of(DIGEST, DIGEST), null, true);
        reject(null, List.of(one), true);
        reject(List.of("NONE"), List.of(one), true);
        reject(List.of(DIGEST), List.of(one, one), true);
        for (var value : List.of("", " ", one + ",", one + "," + one, String.join(",", IDS))) {
            reject(List.of(DIGEST), List.of(value), true);
        }
    }

    private static void reject(List<String> base, List<String> reuse, boolean zip) {
        assertThatThrownBy(() -> read(base, reuse, zip)).isInstanceOf(IllegalArgumentException.class);
    }

    private static TestDataHeaders read(List<String> base, List<String> reuse, boolean zip) {
        return TestDataHeaders.read(base, reuse, zip, IllegalArgumentException::new);
    }
}
