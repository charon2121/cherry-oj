"""按 Web 契约生成两端独立的限制请求。判题内部请求具有额外的冻结字段，不共用这些类型。"""

from __future__ import annotations

import json
from typing import Any


def limit_files(web: dict[str, Any], kinds: list[str], notice: str) -> dict[str, str]:
    manual, benchmark = web["SetProblemLimitsRequest"], web["CalibrateProblemRequest"]
    fields, measured = manual["properties"], benchmark["properties"]
    shared = {"languageId", "kind", "cpuNs", "memoryBytes", "clockNs"}
    if (set(fields) != shared | {"testDataDigest", "expectedCalibrationId"}
            or set(measured) != shared | {"referenceSource"}):
        raise ValueError("限制请求字段变化，请同步更新生成器的读取规则")
    if (set(manual["required"]) != set(fields) or set(benchmark["required"]) != set(measured) - {"kind"}
            or manual["additionalProperties"] or benchmark["additionalProperties"]):
        raise ValueError("请核对运行限制与标定请求的必填字段")
    expected = fields["expectedCalibrationId"]
    if expected["type"] != ["string", "null"] or expected["format"] != "uuid":
        raise ValueError("请核对手动设置的并发前提 expectedCalibrationId")
    for key in ("cpuNs", "memoryBytes", "clockNs"):
        value_type = ["integer", "null"] if key == "clockNs" else "integer"
        if (fields[key] != measured[key] or fields[key]["type"] != value_type
                or set(fields[key]) - {"type", "minimum", "description"}):
            raise ValueError(f"运行限制与标定请求的 {key} 约束不同")
    default = measured["kind"]["default"]
    if (default not in kinds or fields["kind"]["$ref"] != measured["kind"]["$ref"]
            or fields["kind"]["$ref"] != "#/components/schemas/CalibrationKind"
            or fields["languageId"]["$ref"] != "#/components/schemas/LanguageId"
            or web["LanguageId"]["pattern"] != measured["languageId"]["pattern"]):
        raise ValueError("请核对运行限制与标定请求的语言、类型和默认值")

    limits = f"""            @Min({fields["cpuNs"]["minimum"]}) long cpuNs,
            @Min({fields["memoryBytes"]["minimum"]}) long memoryBytes,
            @Min({fields["clockNs"]["minimum"]}) Long clockNs,"""
    body = f"""
import com.cherryoj.contract.States;
import com.cherryoj.http.Utf8Size;
import com.fasterxml.jackson.annotation.JsonCreator;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import tools.jackson.databind.JsonNode;

public final class LimitRequests {{
    private LimitRequests() {{}}

    private static final String DEFAULT_KIND = {json.dumps(default)};
    private static final String DIGEST = {json.dumps(fields["testDataDigest"]["pattern"])};
    private static final String UUID = "^[0-9a-f]{{8}}-[0-9a-f]{{4}}-[0-9a-f]{{4}}-[0-9a-f]{{4}}-[0-9a-f]{{12}}$";

    public record SetProblemLimitsRequest(
            @NotBlank @Pattern(regexp = States.LANGUAGE_ID_PATTERN)
            String languageId,

            @NotBlank @Pattern(regexp = States.CalibrationKind.PATTERN)
            String kind,

{limits}
            @NotBlank @Pattern(regexp = DIGEST) String testDataDigest,
            @Pattern(regexp = UUID) String expectedCalibrationId) {{

        // 两个可空字段均须显式提交，尤其不能把漏传的并发前提解释为“尚无限制”。
        @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
        static SetProblemLimitsRequest fromJson(JsonNode body) {{
            if (!body.isObject() || body.size() != {len(fields)}) throw new IllegalArgumentException("Invalid limit fields");
            var expected = body.required("expectedCalibrationId");
            return new SetProblemLimitsRequest(
                    text(body.required("languageId")),
                    text(body.required("kind")),
                    integer(body.required("cpuNs")),
                    integer(body.required("memoryBytes")),
                    nullableInteger(body.required("clockNs")),
                    text(body.required("testDataDigest")),
                    expected.isNull() ? null : text(expected));
        }}
    }}

    public record CalibrateProblemRequest(
            @NotBlank @Pattern(regexp = States.LANGUAGE_ID_PATTERN)
            String languageId,

{limits}
            @NotBlank @Utf8Size(max = {measured["referenceSource"]["x-max-utf8-bytes"]:_}) String referenceSource,

            @Pattern(regexp = States.CalibrationKind.PATTERN)
            String kind) {{

        @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
        static CalibrateProblemRequest fromJson(JsonNode body) {{
            var kind = body.get("kind");
            if (!body.isObject() || body.size() != (kind == null ? {len(measured) - 1} : {len(measured)}))
                throw new IllegalArgumentException("Invalid calibration fields");
            // 只有省略时才补默认值，显式 null 和非字符串交给字段校验报错。
            String value = kind == null ? DEFAULT_KIND : kind.isString() ? kind.asString() : "";
            return new CalibrateProblemRequest(
                    text(body.required("languageId")),
                    integer(body.required("cpuNs")),
                    integer(body.required("memoryBytes")),
                    nullableInteger(body.required("clockNs")),
                    text(body.required("referenceSource")),
                    value);
        }}

        public CalibrateProblemRequest {{
            if (kind == null) kind = DEFAULT_KIND;
        }}

        public CalibrateProblemRequest(
                String languageId, long cpuNs, long memoryBytes, Long clockNs, String referenceSource) {{
            this(languageId, cpuNs, memoryBytes, clockNs, referenceSource, DEFAULT_KIND);
        }}
    }}

    private static String text(JsonNode value) {{
        if (!value.isString()) throw new IllegalArgumentException("Expected a string");
        return value.asString();
    }}

    private static long integer(JsonNode value) {{
        if (!value.isIntegralNumber() || !value.canConvertToLong())
            throw new IllegalArgumentException("Expected an integer");
        return value.longValue();
    }}

    private static Long nullableInteger(JsonNode value) {{
        return value.isNull() ? null : integer(value);
    }}
}}
"""
    return {
        f"apps/server/{service}-service/src/main/java/com/cherryoj/{service}service/{package}/LimitRequests.java":
            f"// {notice}\npackage com.cherryoj.{service}service.{package};\n{body}"
        for service, package in (("gateway", "problem"), ("problem", "api"))
    }
