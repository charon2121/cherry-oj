package com.cherryoj.judgingservice.trial;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.http.ClosedRequest;
import com.cherryoj.http.OmittableString;
import com.cherryoj.judgingservice.api.JudgingDtos;
import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.constraints.*;
import java.util.UUID;
import tools.jackson.core.JsonParser;
import tools.jackson.core.JsonToken;
import tools.jackson.databind.DeserializationContext;
import tools.jackson.databind.ValueDeserializer;
import tools.jackson.databind.annotation.JsonDeserialize;

public final class CustomRunDtos {
    private CustomRunDtos() {}

    /**
     * 契约见 contracts/custom-run-internal.schema.json。CORE 时 source 是驱动文件，solutionSource 是用户文件（前缀 + 用户代码），
     * 两个 CORE 字段同时出现或同时缺席；用户代码自身的 256 KiB 上限由 submission-service 在入口检查。
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Request(
            @NotNull UUID problemId,

            @Pattern(regexp = JudgingDtos.LANGUAGE_PATTERN) @NotNull
            String languageId,

            @NotBlank @Size(max = ExecutionLimits.MAX_DRIVER_BYTES)
            String source,

            @JsonDeserialize(using = OmittableString.class) @Size(min = 1, max = ExecutionLimits.MAX_SOLUTION_BYTES)
            String solutionSource,

            @JsonDeserialize(using = PrefixLines.class) @Min(0)
            Integer solutionPrefixLineCount,

            @NotNull @Size(max = ExecutionLimits.MAX_INPUT_BYTES)
            String inputText,

            @Positive long deadlineEpochMs)
            implements ClosedRequest {
        @Override
        public String toString() {
            return "TrialRequest[private]";
        }
    }

    /** ACM 可省略前缀行数，显式 null 不能当作缺省或零行。 */
    static final class PrefixLines extends ValueDeserializer<Integer> {
        @Override
        public Integer deserialize(JsonParser parser, DeserializationContext context) {
            if (parser.currentToken() != JsonToken.VALUE_NUMBER_INT)
                return context.reportInputMismatch(Integer.class, "Expected an integer");
            return parser.getIntValue();
        }

        @Override
        public Object getAbsentValue(DeserializationContext context) {
            return null;
        }

        @Override
        public Object getNullValue(DeserializationContext context) {
            return context.reportInputMismatch(Integer.class, "Expected an integer, not null");
        }
    }

    public record Output(String text, long capturedBytes, boolean truncated) {
        @Override
        public String toString() {
            return "Output[private]";
        }
    }

    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    public record Result(
            String status,
            Long cpuNs,
            Long memoryBytes,
            Output stdout,
            Output stderr,
            String compileDiagnostic,
            EffectiveLimits effectiveLimits) {
        @Override
        public String toString() {
            return "TrialResult[status=" + status + "]";
        }
    }

    public record EffectiveLimits(long cpuNs, long memoryBytes, long clockNs) {}
}
