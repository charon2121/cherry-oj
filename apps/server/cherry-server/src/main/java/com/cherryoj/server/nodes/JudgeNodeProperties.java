package com.cherryoj.server.nodes;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

@ConfigurationProperties("cherry.judging.node")
record JudgeNodeProperties(
        @DefaultValue("") String controlToken,
        @DefaultValue("35s") Duration leaseDuration) {
    JudgeNodeProperties {
        if (leaseDuration == null
                || leaseDuration.compareTo(Duration.ofSeconds(1)) < 0
                || leaseDuration.compareTo(Duration.ofMinutes(5)) > 0) {
            throw new IllegalArgumentException("node lease duration must be between 1s and 5m");
        }
        if (controlToken == null || controlToken.isBlank()) {
            throw new IllegalArgumentException("judge node control token is required");
        }
    }

    @Override
    public String toString() {
        return "JudgeNodeProperties[leaseDuration=" + leaseDuration + "]";
    }
}
