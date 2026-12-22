"""把出题协议中的执行上限传给编辑器、冻结服务和执行器，不按当前语言数推断任务容量。"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from execution_contracts import same as same_limit

ROOT = Path(__file__).resolve().parents[1]
JAVA = "apps/server/http-support/src/main/java/com/cherryoj/contract"


def authoring_limits(defs: dict[str, Any]) -> dict[str, int]:
    def same(*values: int) -> int:
        return same_limit("出题计划、冻结输入与执行结果", *values)

    plan = defs["BuildPlan"]["properties"]
    runner = defs["RunnerBuildInput"]["properties"]
    result = defs["RunnerResult"]["properties"]
    answers = defs["AnswerCases"]
    limits = defs["Limits"]["properties"]
    # 文件容量由现行协议文字约定。描述变更时停下核对，不把任意文案解析成数值。
    files = {
        "JobBytes": ("RunnerBuildInput", "input.json，上限 8 MiB", 8 << 20),
        "ResultBytes": ("RunnerResult", "result.json，上限 64 KiB", 64 << 10),
        "ReportBytes": ("RunnerResult", "report.txt 上限 1 MiB", 1 << 20),
        "ArchiveBytes": ("RunnerResult", "testdata.zip，上限 9 MiB", 9 << 20),
    }
    for spec, text, _ in files.values():
        if text not in defs[spec]["description"]:
            raise ValueError(f"请核对出题文件容量 {spec}: {text}")
    # 出题协议同时约束 UTF-8 字节数。JSON Schema 的 maxLength 本身不能校验字节数。
    return {
        **{key: value for key, (_, _, value) in files.items()},
        "SourceBytes": same(defs["Source"]["maxLength"]),
        "TrialBytes": same(
            answers["items"]["properties"]["input"]["maxLength"],
            defs["RunnerCase"]["properties"]["sampleInput"]["maxLength"],
            *(defs[case]["properties"][field]["maxLength"]
              for case in ("Case", "RunnerCase") for field in ("generatorInput", "expectedOutput")),
        ),
        "BuildCases": same(
            plan["cases"]["maxItems"], runner["cases"]["maxItems"],
            answers["maxItems"], result["testcaseCount"]["maximum"],
        ),
        "BuildLanguages": same(*(step["languages"]["maxItems"] for step in (plan, runner, result))),
        "WrongSolutions": same(
            *(defs[key]["properties"]["wrongSolutions"]["maxItems"]
              for key in ("LanguagePlan", "RunnerLanguage")),
        ),
        "CpuNs": same(limits["cpuNs"]["maximum"]),
        "ClockNs": same(limits["clockNs"]["maximum"]),
        "MemoryBytes": same(limits["memoryBytes"]["maximum"]),
    }


def check_package_tools(package: dict[str, Any], limits: dict[str, int]) -> None:
    # 题包可保存多于一次 BUILD 的语言和测试点，只比较同一份出题材料的限制。
    tools = package["Authoring"]["properties"]
    source = {"$ref": "#/$defs/ToolSource"}
    if any(source not in tools[name]["anyOf"] for name in ("generatorSource", "validatorSource", "oracleSource")) \
            or package["WrongSolution"]["properties"]["source"] != source:
        raise ValueError("题包出题工具及错误解必须沿用 ToolSource")
    for name, spec in (("SourceBytes", package["ToolSource"]),
                       ("TrialBytes", package["GenerationCase"]["properties"]["generatorInput"])):
        same_limit(name, limits[name], spec["maxLength"], spec["x-max-utf8-bytes"])
    wrong = package["AuthoringLanguage"]["properties"]["wrongSolutions"]
    same_limit("WrongSolutions", limits["WrongSolutions"], wrong["maxItems"])
    for field in ("cpuNs", "clockNs", "memoryBytes"):
        same_limit(field, limits[field[0].upper() + field[1:]], package["BuildLimits"]["properties"][field]["maximum"])


def authoring_files(notice: str) -> dict[str, str]:
    schema = json.loads((ROOT / "contracts/problem-authoring.schema.json").read_text(encoding="utf-8"))
    limits = authoring_limits(schema["$defs"])
    package = json.loads((ROOT / "contracts/problem-package.schema.json").read_text(encoding="utf-8"))
    check_package_tools(package["$defs"], limits)
    width = max(map(len, limits))
    go, java, ts = [], [], []
    for name, value in limits.items():
        go_name = name.replace("Cpu", "CPU")
        go.append(f"\tmax{go_name:<{width}} = {value:_}")
        field = re.sub(r"[A-Z]", r"_\g<0>", name).upper()
        kind, suffix = ("long", "L") if value > 2**31 - 1 else ("int", "")
        java.append(f"    public static final {kind} MAX{field} = {value:_}{suffix};")
        ts.append(f"  {name[0].lower() + name[1:]}: {value:_},")
    header = f"// {notice}\n"
    return {
        "apps/judge-engine/cmd/problem-build/authoring_limits.go":
            header + "\npackage main\n\nconst (\n" + "\n".join(go) + "\n)\n",
        f"{JAVA}/AuthoringLimits.java": (
            header + "package com.cherryoj.contract;\n\n"
            "public final class AuthoringLimits {\n    private AuthoringLimits() {}\n\n"
            + "\n".join(java) + "\n}\n"
        ),
        "apps/web/src/generated/authoring-limits.ts":
            header + "export const authoringLimits = {\n" + "\n".join(ts) + "\n} as const;\n",
    }
