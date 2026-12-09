package com.cherryoj.judgingservice.trial;

import static org.junit.jupiter.api.Assertions.*;

import java.time.Duration;
import org.junit.jupiter.api.Test;

class CustomRunPropertiesTests {
    @Test
    void rejectsAbsentZeroNegativeAndUnboundedCaps() {
        for (Duration value : new Duration[] {
            null, Duration.ZERO, Duration.ofNanos(-1), Duration.ofSeconds(180).plusNanos(1)
        }) assertThrows(IllegalArgumentException.class, () -> new CustomRunProperties(value));
        assertEquals(Duration.ofSeconds(180), new CustomRunProperties(Duration.ofSeconds(180)).maxExecutionBudget());
        assertEquals(1, new CustomRunProperties(Duration.ofSeconds(180)).maxConcurrency());
        for (int invalid : new int[] {-1, 0, 65}) {
            assertThrows(
                    IllegalArgumentException.class, () -> new CustomRunProperties(Duration.ofSeconds(60), invalid));
        }
        assertEquals(4, new CustomRunProperties(Duration.ofSeconds(60), 4).maxConcurrency());
    }
}
