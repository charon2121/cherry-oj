package com.cherryoj.judgingservice.trial;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.ConstructorBinding;
import org.springframework.boot.context.properties.bind.DefaultValue;

/** 各层期限见 docs/protocols/custom-run.md，降低准入上限不要求调整外层等待窗口。 */
@ConfigurationProperties("cherry.custom-run")
public record CustomRunProperties(
        Duration maxExecutionBudget, @DefaultValue("1") int maxConcurrency) {
    public static final Duration DEADLINE = Duration.ofSeconds(195);
    public static final Duration MAX_EXECUTION_BUDGET = Duration.ofSeconds(180);
    public static final int MAX_CONCURRENCY_LIMIT = 64;

    @ConstructorBinding
    public CustomRunProperties {
        if (maxExecutionBudget == null
                || maxExecutionBudget.isNegative()
                || maxExecutionBudget.isZero()
                || maxExecutionBudget.compareTo(MAX_EXECUTION_BUDGET) > 0)
            throw new IllegalArgumentException("custom-run.max-execution-budget must be > 0 and <= 180s");
        if (maxConcurrency < 1 || maxConcurrency > MAX_CONCURRENCY_LIMIT)
            throw new IllegalArgumentException("custom-run.max-concurrency must be between 1 and 64");
    }

    public CustomRunProperties(Duration maxExecutionBudget) {
        this(maxExecutionBudget, 1);
    }
}
