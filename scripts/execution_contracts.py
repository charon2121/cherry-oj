"""从提交、快照、标定和自测契约生成执行链路共用的字节与码点限额。"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]


def same(name: str, *values: int) -> int:
    if not values or any(type(v) is not int or v <= 0 or v != values[0] for v in values):
        raise ValueError(f"{name} 容量不一致 {values}")
    return values[0]


def problem_text_limits(web: dict[str, Any]) -> dict[str, int]:
    schemas = web["components"]["schemas"]

    def keyword_length(path: str) -> int:
        query, = (p["schema"] for p in web["paths"][path]["get"]["parameters"] if p.get("name") == "q")
        return query["maxLength"]

    return {
        "TitleCodePoints": same(
            "title", *(schemas[key]["properties"]["title"]["maxLength"] for key in (
                "CreateProblemRequest", "UpdateProblemRequest", "AdminProblem", "AdminProblemSummary",
                "ProblemSummary", "ProblemDetail",
            )),
        ),
        "KeywordCodePoints": same("q", *(keyword_length(path) for path in (
            "/api/problems", "/api/admin/problems", "/api/submissions",
        ))),
        "CursorLength": same(
            "cursor", web["components"]["parameters"]["Cursor"]["schema"]["maxLength"],
            schemas["CursorPagination"]["properties"]["nextCursor"]["maxLength"],
        ),
        "SampleCodePoints": same(
            "sample", *(schemas["ProblemSample"]["properties"][field]["maxLength"]
                        for field in ("input", "output", "explanationMarkdown")),
        ),
        "StarterCodePoints": same(
            "starterCode", *(schemas[key]["properties"]["starterCode"]["maxLength"] for key in (
                "PublicProblemLanguage", "UpdateProblemRequest", "AdminProblemLanguage", "ProblemLanguageInput",
            )),
        ),
        "MarkdownBytes": same(
            "markdown", *(schemas["UpdateProblemRequest"]["properties"][key]["maxLength"] for key in (
                "statementMarkdown", "inputDescriptionMarkdown", "outputDescriptionMarkdown",
                "constraintsMarkdown", "hintMarkdown",
            )),
        ),
    }


def execution_limits(web: dict[str, Any], trial: dict[str, Any], snapshot: dict[str, Any],
                     calibration: dict[str, Any], events: dict[str, Any]) -> dict[str, int]:
    def size(field: dict[str, Any]) -> int:
        return same("UTF-8", field["x-max-utf8-bytes"], field["maxLength"])

    request = web["CustomRunRequest"]["properties"]
    reference = web["CalibrateProblemRequest"]["properties"]["referenceSource"]
    # 自测与历史原文沿用协议文字中的字节上限，maxLength 本身不能校验 UTF-8 字节数。
    source = same(
        "source", size(web["CreateSubmissionRequest"]["properties"]["source"]),
        web["SubmissionSourceData"]["properties"]["source"]["maxLength"],
        request["source"]["maxLength"], reference["x-core-max-utf8-bytes"],
    )
    prefix = same(
        "solutionPrefix", size(snapshot["solutionPrefix"]),
        *(size(web[key]["properties"]["solutionPrefix"])
          for key in ("AdminLanguageSetting", "UpdateLanguageSettingRequest", "AdminProblemLanguage")),
    )
    return {
        # 正式提交的消息按 Unicode 码点计，自测的诊断仍按 UTF-8 字节计。
        "MessageCodePoints": same(
            "message", web["SubmissionData"]["properties"]["message"]["maxLength"],
            *(events[event]["properties"]["message"]["maxLength"] for event in ("JudgeFailed", "SafeJudgeResult")),
        ),
        "SourceBytes": source,
        "PrefixBytes": prefix,
        "DriverBytes": same(
            "judgeTemplate", size(snapshot["judgeTemplate"]), size(reference), size(calibration["referenceSource"]),
            trial["properties"]["source"]["maxLength"],
            *(size(web[key]["properties"]["judgeTemplate"])
              for key in ("ProblemLanguageInput", "UpdateProblemRequest", "AdminProblemLanguage")),
        ),
        "SolutionBytes": same("solutionSource", source + prefix, size(calibration["referenceSolutionSource"])),
        "InputBytes": same("inputText", request["inputText"]["maxLength"],
                           trial["properties"]["inputText"]["maxLength"]),
        "OutputBytes": same("text", web["CustomRunOutput"]["properties"]["text"]["maxLength"]),
        "DiagnosticBytes": same(
            "compileDiagnostic", web["CustomRunData"]["properties"]["compileDiagnostic"]["maxLength"],
            trial["definitions"]["Response"]["properties"]["compileDiagnostic"]["maxLength"],
        ),
    }


def check_package_limits(package: dict[str, Any], limits: dict[str, int], text: dict[str, int]) -> None:
    # 题包里的原始驱动和标程沿用标定容量；出题工具及错误解的独立上限不参与比较。
    defs = package["$defs"]
    language = defs["Language"]["properties"]
    if package["if"]["properties"]["problem"]["properties"]["codeMode"]["const"] != "ACM":
        raise ValueError("请核对题包中 CORE 标程的条件约束")
    core = package["else"]["properties"]["problem"]["properties"]["languages"]["items"]["properties"]
    for name in ("referenceSource", "judgeTemplate"):
        if {"$ref": "#/$defs/ProblemSource"} not in language[name]["anyOf"]:
            raise ValueError(f"请核对题包中 {name} 的源码约束")
    for key, field in (
        ("DriverBytes", defs["ProblemSource"]),
        ("SourceBytes", core["referenceSource"]),
        ("PrefixBytes", defs["AuthoringLanguage"]["properties"]["solutionPrefix"]),
    ):
        same(key, limits[key], field["x-max-utf8-bytes"], field["maxLength"])
    same("title", text["TitleCodePoints"], defs["Problem"]["properties"]["title"]["maxLength"])
    same("sample", text["SampleCodePoints"], defs["SampleText"]["maxLength"])
    same("markdown", text["MarkdownBytes"], defs["Markdown"]["x-max-utf8-bytes"], defs["Markdown"]["maxLength"])
    same("starterCode", text["StarterCodePoints"], language["starterCode"]["maxLength"])


def execution_files(notice: str) -> dict[str, str]:
    def load(name: str) -> dict[str, Any]:
        return json.loads((ROOT / "contracts" / name).read_text(encoding="utf-8"))

    web = load("web-api.openapi.json")
    limits = execution_limits(
        web["components"]["schemas"],
        load("custom-run-internal.schema.json"),
        load("problem-judge-snapshot.schema.json")["properties"],
        load("calibration.schema.json")["definitions"]["CalibrationRequest"]["properties"],
        load("judge-events.schema.json")["definitions"],
    )
    parameters = web["paths"]["/api/submissions"]["get"]["parameters"]
    page_size, = (p["schema"]["maximum"] for p in parameters if p.get("name") == "size")
    if type(page_size) is not int or page_size < 1:
        raise ValueError("提交历史每页上限无效")
    limits["HistoryPageSize"] = page_size
    text = problem_text_limits(web)
    check_package_limits(load("problem-package.schema.json"), limits, text)
    return {
        **render_limits(notice, "ExecutionLimits", "execution-limits", limits),
        **render_limits(notice, "ProblemTextLimits", "problem-text-limits", text),
    }


def render_limits(notice: str, name: str, filename: str, limits: dict[str, int]) -> dict[str, str]:
    java, ts = [], []
    for key, value in limits.items():
        field = re.sub(r"[A-Z]", r"_\g<0>", key).upper()
        java.append(f"    public static final int MAX{field} = {value:_};")
        ts.append(f"  {key[0].lower() + key[1:]}: {value:_},")
    header = f"// {notice}\n"
    return {
        f"apps/server/http-support/src/main/java/com/cherryoj/contract/{name}.java": (
            header + "package com.cherryoj.contract;\n\n"
            f"public final class {name} {{\n    private {name}() {{}}\n\n"
            + "\n".join(java) + "\n}\n"
        ),
        f"apps/web/src/generated/{filename}.ts":
            header + f"export const {name[0].lower() + name[1:]} = {{\n" + "\n".join(ts) + "\n} as const;\n",
    }
