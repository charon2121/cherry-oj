"""按 Web 契约生成题目模块的写入类型。"""

from __future__ import annotations

import json
from typing import Any

Schema = dict[str, Any]
REQUESTS = ("CreateProblemRequest", "UpdateProblemRequest", "RowVersionRequest",
            "ProblemLanguageInput", "ReplaceProblemLanguagesRequest", "AdminProblemSample")
ENUMS = {"ProblemDifficulty": "Difficulty", "ProblemCodeMode": "CodeMode"}
TEXT_LIMITS = {"title": "TITLE", "starterCode": "STARTER", "input": "SAMPLE",
               "output": "SAMPLE", "explanationMarkdown": "SAMPLE"}


def component(web: Schema, key: str, field: Schema, required: bool) -> str:
    ref = field.get("$ref", "").removeprefix("#/components/schemas/")
    if ref:
        field = web
        for part in ref.split("/"):
            field = field[part]

    if field["type"] == "integer":
        maximum = f' @Max({field["maximum"]})' if "maximum" in field else ""
        java = "long" if key == "rowVersion" else "int"
        return f'@JsonProperty(required = true) @Min({field["minimum"]}){maximum} {java} {key}'
    if ref in ENUMS:
        enum = f"States.{ENUMS[ref]}"
        return f"@NotNull {enum} {key}"
    if field["type"] == "array":
        minimum = f'min = {field["minItems"]}, ' if "minItems" in field else ""
        item = field["items"]["$ref"].split("/")[-1]
        elements = {
            "ProblemTag": f'@NotBlank @CodePointLength(max = {web["ProblemTag"]["maxLength"]}) String',
            "AdminProblemSample": "@NotNull @Valid SampleInput",
            "ProblemLanguageInput": "@NotNull @Valid ProblemLanguageInput",
        }
        maximum = "MAX_LANGUAGES" if key == "allowedLanguages" else field["maxItems"]
        return f"@NotNull @Size({minimum}max = {maximum}) List<{elements[item]}> {key}"

    if field["type"] not in ("string", ["string", "null"]):
        raise ValueError(f"请核对题目字段 {key} 的类型")
    if not required:
        # 可省略的驱动和必须传 null 的语言配置不能使用相同的 JSON 策略。
        prefix = "@JsonInclude(JsonInclude.Include.NON_NULL)\n            @JsonDeserialize(using = OmittableString.class)\n            "
    elif field["type"] == ["string", "null"]:
        prefix = "@JsonProperty(required = true) "
    else:
        prefix = "@NotBlank " if field.get("minLength") or "pattern" in field else "@NotNull "
    if key in ("languageId", "id"):
        if field["pattern"] != web["LanguageId"]["pattern"]:
            raise ValueError("题目语言编号与 LanguageId 不一致")
        constraint = "@Pattern(regexp = States.LANGUAGE_ID_PATTERN)"
    elif ref == "ProblemSlug":
        constraint = f'@Pattern(regexp = {json.dumps(field["pattern"])}) @Size(max = {field["maxLength"]})'
    elif key in TEXT_LIMITS:
        constraint = f"@CodePointLength(max = ProblemTextLimits.MAX_{TEXT_LIMITS[key]}_CODE_POINTS)"
    elif key == "judgeTemplate":
        constraint = f'@Utf8Size(min = {field["minLength"]}, max = ExecutionLimits.MAX_DRIVER_BYTES)'
    elif key.endswith("Markdown"):
        constraint = "@Utf8Size(max = ProblemTextLimits.MAX_MARKDOWN_BYTES)"
    else:
        raise ValueError(f"题目字段 {key} 没有校验规则")
    return f"{prefix}{constraint}\n            String {key}"


def record(web: Schema, name: str) -> str:
    schema = web[name]
    fields = schema["properties"]
    required = set(schema["required"])
    optional = {"judgeTemplate"} if name == "UpdateProblemRequest" else set()
    if schema["additionalProperties"] or required != fields.keys() - optional or not optional <= fields.keys():
        raise ValueError(f"请核对 {name} 的必填字段")
    if name == "UpdateProblemRequest":
        # 保持 Java 构造参数顺序，版本号放在可选驱动之后。
        fields = {**{k: v for k, v in fields.items() if k != "rowVersion"}, "rowVersion": fields["rowVersion"]}
    title = "SampleInput" if name == "AdminProblemSample" else name
    parts = [component(web, k, v, k in required) for k, v in fields.items()]
    # 与 Palantir 的 record 参数换行规则对齐。
    body = []
    for i, part in enumerate(parts):
        if i and ("\n" in part or "\n" in parts[i - 1]):
            body.append("\n")
        body.append("            " + part + (",\n" if i + 1 < len(parts) else ""))
    tail = " " if len(parts) == 1 else "\n            "
    return f"    public record {title}(\n" + "".join(body) + f"){tail}implements ClosedRequest {{}}"


def problem_files(web: Schema, notice: str) -> dict[str, str]:
    version = web["RowVersionRequest"]
    if web["PublishProblemRequest"] != version or any(
            web[name]["properties"]["rowVersion"] != version["properties"]["rowVersion"]
            for name in ("ReplaceProblemLanguagesRequest", "UpdateProblemRequest")):
        raise ValueError("请核对题目写入的 rowVersion 约束")
    allowed = web["ReplaceProblemLanguagesRequest"]["properties"]["allowedLanguages"]
    for name in ("AdminProblem", "ProblemDetail"):
        projection = web[name]["properties"]["allowedLanguages"]
        if (allowed["minItems"] != 1 or projection["minItems"] != 1
                or allowed["maxItems"] != projection["maxItems"]):
            raise ValueError(f"题目写入与 {name} 的语言数量约束不一致")
    records = "\n\n".join(record(web, name) for name in REQUESTS)
    path = "apps/server/problem-module/src/main/java/com/cherryoj/problemservice/api/ProblemRequests.java"
    return {path: f"""// {notice}
package com.cherryoj.problemservice.api;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.ProblemTextLimits;
import com.cherryoj.contract.States;
import com.cherryoj.http.ClosedRequest;
import com.cherryoj.http.OmittableString;
import com.cherryoj.http.Utf8Size;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.hibernate.validator.constraints.CodePointLength;
import tools.jackson.databind.annotation.JsonDeserialize;

public final class ProblemRequests {{
    private ProblemRequests() {{}}

    public static final int MAX_LANGUAGES = {allowed["maxItems"]};

{records}
}}
"""}
