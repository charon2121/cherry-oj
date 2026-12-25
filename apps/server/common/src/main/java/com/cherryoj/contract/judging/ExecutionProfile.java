package com.cherryoj.contract.judging;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import java.time.Duration;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.annotation.JsonDeserialize;
import tools.jackson.databind.util.StdConverter;

/** 判题模块解析的资源限制与执行预算，字段见 contracts/execution-profile.schema.json。 */
public record ExecutionProfile(
        String problemId,
        String languageId,
        String languageCalibrationId,
        JudgeLimits effectiveLimits,
        String limitSource,
        // 只透传契约校验后的原文，避免映射到基本类型时把遗漏字段补成 0 或 false。
        @JsonProperty(required = true) JsonNode limitDerivation,

        @JsonProperty(required = true) @JsonDeserialize(converter = BudgetReader.class)
        long executionBudgetNs,

        @JsonDeserialize(converter = TestDataDigestReader.class)
        String testDataDigest)
        implements LimitEvidence {
    public static final long MAX_EXECUTION_BUDGET_NS = Duration.ofMinutes(3).toNanos();

    // 拒绝字符串和小数，避免 Jackson 在校验上限前把预算截短。
    static final class BudgetReader extends StdConverter<JsonNode, Long> {
        @Override
        public Long convert(JsonNode value) {
            if (!value.isIntegralNumber() || !value.canConvertToLong())
                throw new IllegalArgumentException("Invalid executionBudgetNs");
            return value.longValue();
        }
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record JudgeLimits(long cpuNs, long memoryBytes, Long clockNs) {
        public boolean positive() {
            return cpuNs > 0 && memoryBytes > 0 && (clockNs == null || clockNs > 0);
        }
    }
}
