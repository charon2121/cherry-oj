"""运行声明、结果模型、报告渲染与退出码（协议 §4、§9、§10）。"""

from __future__ import annotations

import json
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, TypeVar

DEFAULT_REPEATS = 3
EXIT_PASS, EXIT_FAIL, EXIT_UNSTABLE, EXIT_ENVIRONMENT = 0, 1, 2, 3
MARK = {"pass": "✓", "fail": "✗", "unstable": "~", "skipped": "-", "probe": "?"}

@dataclass(frozen=True)
class Declared:
    backend: str | None = None
    strict_whitespace: bool | None = None
    reveal_expected: bool = False
    languages: tuple[str, ...] | None = None
    entries: tuple[str, ...] = ("judge",)

    def to_report(self) -> dict[str, Any]:
        return {"backend": self.backend, "strictWhitespace": self.strict_whitespace, "revealExpected": self.reveal_expected,
                "languages": list(self.languages) if self.languages is not None else None, "entries": list(self.entries)}

    def unmet(self, tags: tuple[str, ...]) -> str | None:
        for tag in tags:
            kind, _, val = tag.partition(":")
            if kind == "backend" and self.backend != val:
                return f"需要 {tag}，运行者声明的 backend 是 {self.backend!r}"
            if kind == "strictWhitespace" and (self.strict_whitespace is None or self.strict_whitespace != (val == "true")):
                return f"需要 {tag}，运行者声明的 strictWhitespace 是 {self.strict_whitespace!r}"
            if kind == "entry" and val not in self.entries:
                return f"需要 {tag}，本次运行的入口是 {', '.join(self.entries)}"
            if kind == "noLanguage":
                if self.languages is None:
                    return f"需要 {tag}，但运行者没有声明 languages"
                if val in self.languages:
                    return f"需要 {tag}，但节点声明有 {val}"
        return None

def parse_declared(pairs: list[str], entries: tuple[str, ...]) -> Declared:
    vals: dict[str, str] = {}
    for pair in pairs:
        k, sep, v = pair.partition("=")
        if not sep or not k:
            raise ValueError(f"--declare 的值必须是 key=value，收到 {pair!r}")
        vals[k] = v
    if unknown := set(vals) - {"backend", "strictWhitespace", "revealExpected", "languages"}:
        raise ValueError(f"--declare 不认识 {', '.join(sorted(unknown))}")
    def boolean(k: str) -> bool | None:
        if k not in vals:
            return None
        if vals[k] not in ("true", "false"):
            raise ValueError(f"--declare {k} 必须是 true 或 false")
        return vals[k] == "true"
    return Declared(vals.get("backend"), boolean("strictWhitespace"), bool(boolean("revealExpected")),
                    tuple(v for v in vals["languages"].split(",") if v) if "languages" in vals else None, entries)

@dataclass
class Item:
    kind: str
    name: str
    status: str = "pass"
    expected: Any = None
    actual: Any = None
    repeats: int = 1
    reason: str | None = None
    diffs: list[str] = field(default_factory=list)
    testcases: list[dict[str, Any]] = field(default_factory=list)
    entry: str = "judge"
    residue: dict[str, Any] | None = None
    runs: list[dict[str, Any]] = field(default_factory=list)

    def to_report(self) -> dict[str, Any]:
        out: dict[str, Any] = {"name": self.name, "entry": self.entry, "status": self.status,
                               "expected": self.expected, "actual": self.actual, "repeats": self.repeats}
        for k, v in (("residue", self.residue), ("runs", self.runs), ("reason", self.reason),
                     ("diffs", self.diffs), ("testcases", self.testcases)):
            if v is not None and v != [] and v != "":
                out[k] = v
        return out

@dataclass
class AttackResult:
    name: str
    items: list[Item] = field(default_factory=list)
    def to_report(self) -> dict[str, Any]:
        return {"name": self.name, "results": [i.to_report() for i in self.items]}

@dataclass
class ProblemResult:
    name: str
    digest: str
    items: list[Item] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    def to_report(self) -> dict[str, Any]:
        return {"name": self.name, "digest": self.digest,
                **{f"{k}s": [i.to_report() for i in self.items if i.kind == k] for k in ("submission", "request", "trial")}}

_R = TypeVar("_R", ProblemResult, AttackResult)

def now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

def counts(results: list[ProblemResult] | list[AttackResult], samples: int | None = None) -> dict[str, int]:
    t = Counter(i.status for r in results for i in r.items)
    base = {"ran": t["pass"] + t["fail"] + t["unstable"], "passed": t["pass"],
            "failed": t["fail"], "unstable": t["unstable"], "skipped": t["skipped"]}
    return {"samples": samples, **base} if samples is not None else {**base, "probes": t["probe"]}

def exit_code(results: list[ProblemResult], attack: list[AttackResult] | None = None) -> int:
    t = Counter(i.status for r in [*results, *(attack or [])] for i in r.items)
    return EXIT_FAIL if t["fail"] else (EXIT_UNSTABLE if t["unstable"] else EXIT_PASS)

def merge(results: list[_R]) -> list[_R]:
    merged: dict[str, _R] = {}
    for res in results:
        if res.name in merged:
            merged[res.name].items += res.items
            if isinstance(res, ProblemResult) and isinstance(merged[res.name], ProblemResult):
                merged[res.name].warnings += res.warnings
        else:
            merged[res.name] = res
    return list(merged.values())

def build_report(started: str, finished: str, env: dict[str, Any], results: list[ProblemResult],
                 attack_samples: int, attack: list[AttackResult] | None = None) -> dict[str, Any]:
    attack = attack or []
    return {"schemaVersion": 1, "startedAt": started, "finishedAt": finished, "environment": env,
            "summary": {"judge": counts(results), "attack": counts(attack, attack_samples)},
            "judge": [r.to_report() for r in results], "attack": [r.to_report() for r in attack],
            "warnings": [w for r in results for w in r.warnings]}

def environment(endpoint: str, judge_version: str | None, declared: Declared, git_sha: str | None, corpus_digest: str) -> dict[str, Any]:
    return {"endpoint": endpoint, "judgeVersion": judge_version, "declared": declared.to_report(),
            "kernel": None, "gitSha": git_sha, "corpusDigest": corpus_digest, "rootfsManifestSha256": None}

def brief(value: Any, limit: int = 70) -> str:
    if value is None:
        return "-"
    text = json.dumps(value, ensure_ascii=False) if isinstance(value, (dict, list)) else str(value)
    return text if len(text) <= limit else text[:limit] + "…"

def render_text(report: dict[str, Any]) -> str:
    env = report["environment"]
    judge = f"judge {env['endpoint']}（{env['judgeVersion']}）" if env["judgeVersion"] else "未使用 judge 入口"
    lines = [f"环境：{judge}，语料指纹 {env['corpusDigest'][:12]}…", f"声明：{env['declared']}", ""]
    failures, skipped = [], []
    entries = ([(f"{p['name']}/{it['name']}", it) for p in report["judge"] for k in ("submissions", "requests", "trials") for it in p[k]]
               + [(f"attack/{s['name']}", it) for s in report["attack"] for it in s["results"]])
    for label, it in entries:
        rep = f"  （重复 {it['repeats']} 遍）" if it["repeats"] > 1 else ""
        lines.append(f"  {MARK[it['status']]} {label:<52} [{it['entry']}] 预期 {brief(it['expected'])}  实际 {brief(it['actual'])}{rep}")
        tag = f"{label} [{it['entry']}]"
        if it["status"] == "skipped":
            skipped.append((tag, it.get("reason")))
        elif it["status"] in ("fail", "unstable"):
            failures.append((tag, it["status"], it.get("diffs", [])))
    if skipped:
        lines += ["", "跳过：", *(f"  - {lbl}：{rsn}" for lbl, rsn in skipped)]
    if failures:
        lines += ["", "未通过：", *(x for lbl, st, ds in failures for x in (f"  {lbl}（{st}）", *(f"      {d}" for d in ds)))]
    j, a = report["summary"]["judge"], report["summary"]["attack"]
    lines += ["", f"判题部分：运行 {j['ran']}，通过 {j['passed']}，失败 {j['failed']}，不稳定 {j['unstable']}，跳过 {j['skipped']}，探测 {j['probes']}",
              "攻击样本：0，未覆盖沙箱安全" if a["samples"] == 0 else
              f"攻击样本：{a['samples']}，运行 {a['ran']}，通过 {a['passed']}，失败 {a['failed']}，不稳定 {a['unstable']}，跳过 {a['skipped']}",
              *(f"警告：{w}" for w in report["warnings"])]
    return "\n".join(lines)
