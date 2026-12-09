"""语料、攻击样本与 sandbox 运行说明的读取、校验、比对与指纹（协议 §2、§3、§5、§6）。"""

from __future__ import annotations

import hashlib
import json
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterator

ROOT = Path(__file__).resolve().parents[2]
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / "scripts"))
import testdata_pack  # noqa: E402

ASSERTION_KEYS = ("equals", "startsWith", "contains")
LIMIT_KEYS = ("cpuNs", "memoryBytes", "clockNs")
SANDBOX_LIMIT_KEYS = (*LIMIT_KEYS, "maxProcesses", "stdoutMaxBytes", "stderrMaxBytes")
REQUIRES_PATTERNS = tuple(re.compile(p) for p in (
    r"backend:[a-z0-9-]+", r"strictWhitespace:(true|false)", r"entry:(judge|sandbox)", r"noLanguage:[a-z0-9]+"))
PROBLEM_NAME = re.compile(r"[a-z0-9][a-z0-9-]{0,62}")
ITEM_NAME = re.compile(r"[a-z0-9][a-z0-9_]{0,62}")
SPEC_ID = re.compile(r"[a-z0-9][a-z0-9_]{0,31}")
RUNNER_PID = "${runnerPid}"
VERDICTS = ("AC", "WA", "PE", "CE", "RE", "TLE", "MLE", "OLE", "SE")
TRIAL_VERDICTS = (*VERDICTS, "RAN")
SEVERITY = ("SE", "CE", "RE", "MLE", "OLE", "TLE", "WA", "PE", "RAN", "AC")
SANDBOX_SOURCE_LANGUAGES = {".c": "c", ".cpp": "cpp"}
JUDGE_SOURCE_LANGUAGES = {**SANDBOX_SOURCE_LANGUAGES, ".py": "pypy", ".java": "java"}
COMPARISONS = ("gt", "ge", "lt", "le", "in")
FACT_TYPES: dict[str, type] = {
    "version": int, "exitCode": int, "signal": int, "cpuNs": int, "memoryBytes": int, "clockNs": int,
    "reason": str, "oom": int, "oomKill": int, "memoryMaxEvents": int, "pidsMaxEvents": int,
    "cancelled": bool, "outputExceeded": bool, "stdoutBytes": int, "stderrBytes": int, "outputs": list, "error": str,
}
FACT_FIELDS = frozenset(FACT_TYPES)


class CorpusError(Exception):
    """语料本身不合格（格式、预期自相矛盾、指纹对不上）。"""


def _req(cond: bool, msg: str) -> None:
    if not cond:
        raise CorpusError(msg)

def worst(verdicts: list[str]) -> str:
    return min(verdicts, key=SEVERITY.index)

def read_json(path: Path) -> Any:
    def no_dup(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
        keys = [k for k, _ in pairs]
        if dup := sorted({k for k in keys if keys.count(k) > 1}):
            raise ValueError(f"重复的键：{', '.join(dup)}")
        return dict(pairs)
    try:
        return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=no_dup)
    except (OSError, ValueError) as error:
        raise CorpusError(f"{path}：{error}") from error

def fields(value: Any, where: str, required: tuple[str, ...], optional: tuple[str, ...] = ()) -> dict[str, Any]:
    _req(isinstance(value, dict), f"{where} 必须是对象")
    _req(not (m := [k for k in required if k not in value]), f"{where} 缺少字段：{', '.join(m)}")
    _req(not (u := [k for k in value if k not in required and k not in optional]), f"{where} 有未知字段：{', '.join(u)}")
    return value

def positive_int(value: Any, where: str) -> int:
    _req(not isinstance(value, bool) and isinstance(value, int) and value > 0, f"{where} 必须是正整数")
    return value

def _str(value: Any, where: str, *, nonempty: bool = False) -> str:
    _req(isinstance(value, str) and (not nonempty or bool(value)), f"{where} 必须是{'非空' if nonempty else ''}字符串")
    return value

def _enum(value: Any, where: str, allowed: tuple[str, ...]) -> str:
    _req(value in allowed, f"{where} 必须是 {'、'.join(allowed)} 之一")
    return value

def _load_meta(directory: Path, filename: str, pattern: re.Pattern[str], label: str,
               required: tuple[str, ...], optional: tuple[str, ...] = ()) -> tuple[Path, dict[str, Any]]:
    _req(bool(pattern.fullmatch(directory.name)), f"{label}名 {directory.name!r} 不符合 {pattern.pattern}")
    path = directory / filename
    obj = fields(read_json(path), str(path), required, optional)
    _req(obj["schemaVersion"] == 1, f"{path} 的 schemaVersion 只支持 1")
    _req(obj["name"] == directory.name, f"{path} 的 name 必须与目录名 {directory.name} 相同")
    return path, obj

def _items(declared: Any, ep: Path, section: str, label: str) -> Iterator[tuple[str, str, Any]]:
    _req(isinstance(declared, dict), f"{ep} 的 {section} 必须是对象")
    for name in sorted(declared):
        _req(bool(ITEM_NAME.fullmatch(name)), f"{label}名 {name!r} 不符合 {ITEM_NAME.pattern}")
        yield name, f"{ep} 的 {section}.{name}", declared[name]


@dataclass(frozen=True)
class Check:
    kind: str
    value: str
    def matches(self, text: str) -> bool:
        return text == self.value if self.kind == "equals" else (text.startswith(self.value) if self.kind == "startsWith" else self.value in text)
    def describe(self) -> str:
        return f"{self.kind} {self.value!r}"

def parse_check(value: Any, where: str) -> Check:
    obj = fields(value, where, (), ASSERTION_KEYS)
    _req(len(obj) == 1, f"{where} 必须恰好给出 {'、'.join(ASSERTION_KEYS)} 之一")
    (kind, text), = obj.items()
    return Check(kind, _str(text, f"{where}.{kind}"))

def _opt_check(obj: dict[str, Any], key: str, where: str) -> Check | None:
    return parse_check(obj[key], f"{where}.{key}") if key in obj else None

def parse_requires(value: Any, where: str) -> tuple[str, ...]:
    _req(isinstance(value, list) and all(isinstance(t, str) for t in value), f"{where} 必须是字符串数组")
    for tag in value:
        _req(any(p.fullmatch(tag) for p in REQUIRES_PATTERNS), f"{where} 里的标签 {tag!r} 不认识")
    return tuple(value)

@dataclass(frozen=True)
class Limits:
    cpu_ns: int
    memory_bytes: int
    clock_ns: int
    def request(self, override: dict[str, int] | None = None) -> dict[str, int]:
        return {"cpuNs": self.cpu_ns, "memoryBytes": self.memory_bytes, "clockNs": self.clock_ns, **(override or {})}

@dataclass(frozen=True)
class Assertion:
    facts: dict[str, Any]
    stdout: Check | None
    stderr: Check | None

@dataclass(frozen=True)
class SandboxRunCase:
    id: str | None
    testcase: str | None
    stdin: str | None
    limits: dict[str, int]
    assertions: tuple[Assertion, ...]
    elapsed_ms_lt: int | None
    concurrent: tuple[str, ...]

@dataclass(frozen=True)
class Submission:
    name: str
    path: Path
    language: str
    source: str
    verdict: str
    testcases: tuple[str, ...]
    message: Check | None
    requires: tuple[str, ...]
    probe: bool
    sandbox: tuple[SandboxRunCase, ...]

@dataclass(frozen=True)
class RequestCase:
    name: str
    source: str | None
    source_text: str | None
    test_data_location: str | None
    language_id: str | None
    limits: dict[str, int]
    tamper: dict[str, str] | None
    verdict: str
    message: Check | None
    body: Check | None
    requires: tuple[str, ...]

@dataclass(frozen=True)
class TrialTestcase:
    name: str
    input: str
    expected: str | None
    verdict: str
    output: Check | None
    stderr: Check | None

@dataclass(frozen=True)
class TrialCase:
    name: str
    source: str | None
    source_text: str | None
    limits: dict[str, int]
    verdict: str
    testcases: tuple[TrialTestcase, ...]
    requires: tuple[str, ...]

@dataclass(frozen=True)
class Problem:
    name: str
    directory: Path
    title: str
    seed: int
    limits: Limits
    requires: tuple[str, ...]
    digest: str
    testcase_names: tuple[str, ...]
    driver: str | None = None
    submissions: dict[str, Submission] = field(default_factory=dict)
    requests: dict[str, RequestCase] = field(default_factory=dict)
    trials: dict[str, TrialCase] = field(default_factory=dict)
    @property
    def testdata(self) -> Path:
        return self.directory / "testdata"
    def sources(self, text: str) -> dict[str, str]:
        return {"source": text} if self.driver is None else {"source": self.driver, "solutionSource": text}

@dataclass(frozen=True)
class AttackCommon:
    testdata: Path
    digest: str
    testcase_names: tuple[str, ...]
    probe_source: str

@dataclass(frozen=True)
class AttackSample:
    name: str
    directory: Path
    source: str
    language: str
    limits: Limits
    judge: tuple[str, str] | None
    sandbox: tuple[SandboxRunCase, ...]
    repeat_judge: int
    repeat_sandbox: int | None
    requires: tuple[str, ...]
    notes: str

@dataclass(frozen=True)
class Corpus:
    root: Path
    problems: dict[str, Problem]
    lock: dict[str, Any]
    attack_samples: tuple[AttackSample, ...]
    attack_common: AttackCommon | None = None
    def digests(self) -> dict[str, str]:
        return {n: p.digest for n, p in self.problems.items()}


def _parse_assertion(raw: Any, where: str) -> Assertion:
    obj = fields(raw, where, (), ("facts", "stdout", "stderr"))
    _req(bool(obj), f"{where} 至少要有 facts、stdout、stderr 之一")
    facts = obj.get("facts", {})
    _req(isinstance(facts, dict), f"{where}.facts 必须是对象")
    _req(not (u := sorted(set(facts) - FACT_FIELDS)), f"{where}.facts 有不认识的事实字段：{', '.join(u)}")
    for k, v in facts.items():
        at = f"{where}.facts.{k}"
        if isinstance(v, dict):
            _req(bool(v) and set(v) <= set(COMPARISONS), f"{at} 必须由 {'、'.join(COMPARISONS)} 中的一个或几个组成")
            for kind, op in v.items():
                _req((isinstance(op, list) and bool(op)) if kind == "in" else (not isinstance(op, bool) and isinstance(op, (int, float))),
                     f"{at}.{kind} {'必须是非空数组' if kind == 'in' else '必须是数字'}")
        else:
            _req(not isinstance(v, list), f"{at} 不能是数组（要比较成员请用 in）")
    return Assertion(dict(facts), _opt_check(obj, "stdout", where), _opt_check(obj, "stderr", where))

def parse_sandbox_run_cases(value: Any, where: str, testcases: tuple[str, ...] | None) -> tuple[SandboxRunCase, ...]:
    _req(isinstance(value, list) and bool(value), f"{where} 必须是非空数组")
    specs: list[SandboxRunCase] = []
    for idx, raw in enumerate(value):
        at = f"{where}[{idx}]"
        obj = fields(raw, at, (), ("id", "testcase", "stdin", "limits", "facts", "stdout", "stderr", "elapsedMsLt", "concurrent", "anyOf"))
        sid, tc, stdin = obj.get("id"), obj.get("testcase"), obj.get("stdin")
        _req(sid is None or (isinstance(sid, str) and bool(SPEC_ID.fullmatch(sid))), f"{at}.id 必须匹配 {SPEC_ID.pattern}")
        _req(not (tc is not None and stdin is not None), f"{at} 的 testcase 与 stdin 互斥")
        _req(tc is None or (testcases is not None and tc in testcases), f"{at}.testcase {tc!r} 不是所属题目的测试点")
        if stdin is not None:
            _str(stdin, f"{at}.stdin")
        limits = {k: positive_int(v, f"{at}.limits.{k}") for k, v in fields(obj.get("limits", {}), f"{at}.limits", (), SANDBOX_LIMIT_KEYS).items()}
        has_assert = bool({"facts", "stdout", "stderr"} & set(obj))
        if "anyOf" in obj:
            _req(not has_assert, f"{at} 的 anyOf 与 facts / stdout / stderr 互斥")
            _req(isinstance(ao := obj["anyOf"], list) and len(ao) >= 2, f"{at}.anyOf 必须是至少两项的数组")
            assertions = tuple(_parse_assertion(it, f"{at}.anyOf[{i}]") for i, it in enumerate(ao))
        else:
            _req(has_assert, f"{at} 至少要有 facts、stdout、stderr 或 anyOf 之一")
            assertions = (_parse_assertion({k: obj[k] for k in ("facts", "stdout", "stderr") if k in obj}, at),)
        elapsed = positive_int(obj["elapsedMsLt"], f"{at}.elapsedMsLt") if "elapsedMsLt" in obj else None
        conc = obj.get("concurrent", [])
        _req(isinstance(conc, list) and all(isinstance(c, str) for c in conc), f"{at}.concurrent 必须是 id 数组")
        specs.append(SandboxRunCase(sid, tc, stdin, limits, assertions, elapsed, tuple(conc)))
    ids = [s.id for s in specs if s.id]
    _req(len(ids) == len(set(ids)), f"{where} 里的 id 有重复")
    by_id = {s.id: s for s in specs if s.id}
    for s in specs:
        for other in s.concurrent:
            _req(s.id is not None, f"{where}：带 concurrent 的运行说明必须有 id")
            _req(other != s.id and other in by_id, f"{where}：{s.id} 的 concurrent 引用了不存在或自身的 id {other!r}")
            _req(s.id in by_id[other].concurrent, f"{where}：concurrent 关系必须对称（{s.id} → {other} 缺少反向）")
    return tuple(specs)

def groups(specs: tuple[SandboxRunCase, ...]) -> list[list[SandboxRunCase]]:
    by_id, seen, result = {s.id: s for s in specs if s.id}, set(), []
    for spec in specs:
        if id(spec) not in seen:
            members, pending = [], [spec]
            while pending:
                if id(cur := pending.pop()) not in seen:
                    seen.add(id(cur))
                    members.append(cur)
                    pending.extend(by_id[o] for o in cur.concurrent)
            result.append(sorted(members, key=specs.index))
    return result

def _matches(actual: Any, expected: Any) -> bool:
    if isinstance(expected, dict):
        return all(any(_matches(actual, it) for it in op) if k == "in" else (
            not isinstance(actual, bool) and isinstance(actual, (int, float))
            and {"gt": actual > op, "ge": actual >= op, "lt": actual < op, "le": actual <= op}[k])
            for k, op in expected.items())
    return type(actual) is type(expected) and actual == expected

def _assertion_diffs(a: Assertion, facts: dict[str, Any], stdout: str, stderr: str) -> list[str]:
    desc = lambda e: " 且 ".join(f"{k} {v}" for k, v in e.items()) if isinstance(e, dict) else repr(e)
    diffs = [f"事实 {k}：预期 {desc(v)}，执行器没有给出" if k not in facts else f"事实 {k}：预期 {desc(v)}，实际 {facts[k]!r}"
             for k, v in a.facts.items() if k not in facts or not _matches(facts[k], v)]
    return diffs + [f"{lbl} 应 {chk.describe()}，实际 {txt[:120]!r}"
                    for lbl, chk, txt in (("stdout", a.stdout, stdout), ("stderr", a.stderr, stderr)) if chk and not chk.matches(txt)]

def evaluate(spec: SandboxRunCase, facts: dict[str, Any], stdout: str, stderr: str, elapsed_ms: float) -> list[str]:
    if len(spec.assertions) > 1:
        attempts = [_assertion_diffs(a, facts, stdout, stderr) for a in spec.assertions]
        diffs = [] if any(not a for a in attempts) else ["没有满足 anyOf 的任何一项：" + "；".join(f"[{'，'.join(a)}]" for a in attempts)]
    else:
        diffs = _assertion_diffs(spec.assertions[0], facts, stdout, stderr)
    if spec.elapsed_ms_lt is not None and not elapsed_ms < spec.elapsed_ms_lt:
        diffs.append(f"耗时应小于 {spec.elapsed_ms_lt} 毫秒，实际 {elapsed_ms:.0f} 毫秒")
    return diffs

def expected_summary(spec: SandboxRunCase) -> dict[str, Any]:
    return {"anyOf": [dict(a.facts) for a in spec.assertions]} if len(spec.assertions) > 1 else dict(spec.assertions[0].facts)

def actual_summary(spec: SandboxRunCase, facts: dict[str, Any]) -> dict[str, Any]:
    return {k: facts[k] for k in sorted({k for a in spec.assertions for k in a.facts}) if k in facts}

def corpus_digest(digests: dict[str, str]) -> str:
    return hashlib.sha256("".join(f"{digests[n]}  {n}\n" for n in sorted(digests)).encode()).hexdigest()

def lock_document(digests: dict[str, str]) -> dict[str, Any]:
    return {"schemaVersion": 1, "problems": dict(sorted(digests.items())), "corpusDigest": corpus_digest(digests)}

def verify_lock(corpus: Corpus) -> list[str]:
    locked, actual = corpus.lock["problems"], corpus.digests()
    diffs = [f"锁定文件里有题 {n}，语料里没有" if n not in actual else f"语料里的题 {n} 没有锁定" if n not in locked
             else f"题 {n} 的指纹变了：锁定 {locked[n][:12]}…，实际 {actual[n][:12]}…"
             for n in sorted(set(locked) | set(actual)) if n not in actual or n not in locked or locked[n] != actual[n]]
    return diffs + (["corpus.lock 里的 corpusDigest 与它自己列出的题目对不上"] if corpus.lock["corpusDigest"] != corpus_digest(locked) else [])

def testdata_info(directory: Path) -> tuple[str, tuple[str, ...]]:
    _req((path := directory / "testdata.json").is_file(), f"{directory} 里没有 testdata.json")
    declared = read_json(path)
    try:
        actual = testdata_pack.build(directory)
    except (OSError, ValueError) as error:
        raise CorpusError(f"{directory}：{error}") from error
    _req(declared == actual, f"{path} 与目录里的数据文件不一致（数据被改过，或 testdata.json 过期）")
    return declared["digest"], tuple(e["name"] for e in declared["testcases"])

def _limits(value: Any, where: str) -> Limits:
    obj = fields(value, where, LIMIT_KEYS)
    return Limits(*(positive_int(obj[k], f"{where}.{k}") for k in LIMIT_KEYS))

def _limits_override(value: Any, where: str) -> dict[str, int]:
    return {k: positive_int(v, f"{where}.{k}") for k, v in fields(value, where, (), LIMIT_KEYS).items()}

def _source_ref(item: dict[str, Any], subs: dict[str, Submission], where: str) -> tuple[str | None, str | None]:
    src, txt = item.get("source"), item.get("sourceText")
    _req((src is None) != (txt is None), f"{where} 必须恰好给出 source 与 sourceText 之一")
    _req(src is None or src in subs, f"{where}.source {src!r} 不是本题的提交")
    if txt is not None:
        _str(txt, f"{where}.sourceText")
    return src, txt

def load_corpus(root: Path, require_lock: bool = True) -> Corpus:
    root = root.resolve()
    _req((root / "judge").is_dir(), f"{root} 不是语料根：没有 judge/ 目录")
    problems = {d.name: load_problem(d) for d in sorted((root / "judge").iterdir()) if d.is_dir()}
    _req(bool(problems), f"{root / 'judge'} 里没有题目")
    common, samples = load_attack(root)
    if require_lock or (lp := root / "corpus.lock").exists():
        lock = fields(read_json(lp := root / "corpus.lock"), str(lp), ("schemaVersion", "problems", "corpusDigest"))
        _req(lock["schemaVersion"] == 1, f"{lp} 的 schemaVersion 只支持 1")
    else:
        lock = lock_document({})
    return Corpus(root, problems, lock, samples, common)

def load_problem(directory: Path) -> Problem:
    mp, meta = _load_meta(directory, "problem.json", PROBLEM_NAME, "题",
                          ("schemaVersion", "name", "title", "seed", "limits", "requires"), ("driver",))
    title = _str(meta["title"], f"{mp} 的 title", nonempty=True)
    _req(not isinstance(meta["seed"], bool) and isinstance(meta["seed"], int), f"{mp} 的 seed 必须是整数")
    digest, tc_names = testdata_info(directory / "testdata")
    driver = driver_lang = None
    if "driver" in meta:
        fn = meta["driver"]
        _req(isinstance(fn, str) and Path(fn).name == fn and bool(ITEM_NAME.fullmatch(Path(fn).stem)),
             f"{mp} 的 driver 必须是本题目录下的文件名，主文件名符合 {ITEM_NAME.pattern}")
        driver_lang = JUDGE_SOURCE_LANGUAGES.get((dp := directory / fn).suffix)
        _req(driver_lang is not None, f"{mp} 的 driver 扩展名必须是 {', '.join(JUDGE_SOURCE_LANGUAGES)}")
        _req(dp.is_file(), f"{mp} 的 driver 指向的 {fn} 不存在")
        driver = dp.read_text(encoding="utf-8")
    exp = fields(read_json(ep := directory / "expect.json"), str(ep), ("schemaVersion", "submissions", "requests"), ("trials",))
    _req(exp["schemaVersion"] == 1, f"{ep} 的 schemaVersion 只支持 1")
    subs = _load_submissions(directory, tc_names, driver, driver_lang, exp["submissions"], ep)
    return Problem(directory.name, directory, title, meta["seed"], _limits(meta["limits"], f"{mp} 的 limits"),
                   parse_requires(meta["requires"], f"{mp} 的 requires"), digest, tc_names, driver, subs,
                   _load_requests(tc_names, subs, exp["requests"], ep), _load_trials(subs, exp.get("trials", {}), ep))

def _load_submissions(directory: Path, tc_names: tuple[str, ...], driver: str | None, driver_lang: str | None,
                      declared: Any, ep: Path) -> dict[str, Submission]:
    _req(isinstance(declared, dict), f"{ep} 的 submissions 必须是对象")
    files: dict[str, Path] = {}
    for p in sorted((directory / "submissions").glob("*")):
        if p.is_file():
            _req(p.suffix in JUDGE_SOURCE_LANGUAGES, f"{p} 的扩展名不是支持的语言（{', '.join(JUDGE_SOURCE_LANGUAGES)}）")
            _req(p.stem not in files, f"{p} 与 {files.get(p.stem)} 的提交名重复")
            files[p.stem] = p
    _req(set(files) == set(declared), f"{ep}：submissions 与 submissions/ 下的文件必须一一对应"
         f"（只在文件里：{sorted(set(files) - set(declared))}；只在预期里：{sorted(set(declared) - set(files))}）")
    result: dict[str, Submission] = {}
    for name, where, raw in _items(declared, ep, "submissions", "提交"):
        item = fields(raw, where, ("verdict", "testcases"), ("message", "sandbox", "requires", "probe"))
        verdict, tcs = _enum(item["verdict"], f"{where}.verdict", VERDICTS), item["testcases"]
        _req(isinstance(tcs, list) and all(v in VERDICTS for v in tcs), f"{where}.testcases 必须是 verdict 数组")
        if verdict == "CE":
            _req(not tcs, f"{where}：CE 没有逐测试点结果，testcases 必须为空数组")
        else:
            _req(len(tcs) == len(tc_names), f"{where}.testcases 有 {len(tcs)} 项，题目有 {len(tc_names)} 个测试点")
            _req(worst(tcs) == verdict, f"{where}：整体 {verdict} 与逐点结论按严重度取最坏者（{worst(tcs)}）不一致")
        _req(isinstance(item.get("probe", False), bool), f"{where}.probe 必须是布尔值")
        path, lang = files[name], JUDGE_SOURCE_LANGUAGES[files[name].suffix]
        _req(driver_lang is None or lang == driver_lang, f"{path} 的语言必须与 CORE 驱动文件一致（{driver_lang}）")
        if "sandbox" in item:
            _req(driver is None, f"{where}：CORE 题的提交只是用户文件，sandbox 入口单独编译它没有意义，不能写 sandbox")
            _req(path.suffix in SANDBOX_SOURCE_LANGUAGES, f"{where}：sandbox 入口仅支持 C/C++，不能写 sandbox")
        result[name] = Submission(
            name, path, lang, path.read_text(encoding="utf-8"), verdict, tuple(tcs), _opt_check(item, "message", where),
            parse_requires(item.get("requires", []), f"{where}.requires"), item.get("probe", False),
            parse_sandbox_run_cases(item["sandbox"], f"{where}.sandbox", tc_names) if "sandbox" in item else ())
    return result

def _load_requests(tc_names: tuple[str, ...], subs: dict[str, Submission], declared: Any, ep: Path) -> dict[str, RequestCase]:
    valid = {f"{n}{s}" for n in tc_names for s in (".in", ".out")}
    result: dict[str, RequestCase] = {}
    for name, where, raw in _items(declared, ep, "requests", "请求级用例"):
        item = fields(raw, where, ("verdict",), ("source", "sourceText", "testDataLocation", "languageId", "limits", "tamper", "message", "body", "requires"))
        verdict, (source, text), tamper = _enum(item["verdict"], f"{where}.verdict", VERDICTS), _source_ref(item, subs, where), None
        if "tamper" in item:
            t = fields(item["tamper"], f"{where}.tamper", ("file", "appendText"))
            _req(t["file"] in valid, f"{where}.tamper.file {t['file']!r} 不是本题测试数据里的文件")
            _str(t["appendText"], f"{where}.tamper.appendText", nonempty=True)
            tamper = dict(t)
        for k in ("testDataLocation", "languageId"):
            if k in item:
                _str(item[k], f"{where}.{k}")
        result[name] = RequestCase(name, source, text, item.get("testDataLocation"), item.get("languageId"),
                                   _limits_override(item.get("limits", {}), f"{where}.limits"), tamper, verdict,
                                   _opt_check(item, "message", where), _opt_check(item, "body", where),
                                   parse_requires(item.get("requires", []), f"{where}.requires"))
    return result

def _load_trials(subs: dict[str, Submission], declared: Any, ep: Path) -> dict[str, TrialCase]:
    result: dict[str, TrialCase] = {}
    for name, where, raw in _items(declared, ep, "trials", "试运行用例"):
        item = fields(raw, where, ("verdict", "testcases"), ("source", "sourceText", "limits", "requires"))
        verdict, (source, text) = _enum(item["verdict"], f"{where}.verdict", TRIAL_VERDICTS), _source_ref(item, subs, where)
        _req(isinstance(raw_cases := item["testcases"], list) and bool(raw_cases), f"{where}.testcases 必须是非空数组")
        cases: list[TrialTestcase] = []
        for idx, rc in enumerate(raw_cases):
            at = f"{where}.testcases[{idx}]"
            c = fields(rc, at, ("name", "input", "verdict"), ("expected", "output", "stderr"))
            for k in ("name", "input", *(("expected",) if "expected" in c else ())):
                _str(c[k], f"{at}.{k}")
            cases.append(TrialTestcase(c["name"], c["input"], c.get("expected"), _enum(c["verdict"], f"{at}.verdict", TRIAL_VERDICTS),
                                       _opt_check(c, "output", at), _opt_check(c, "stderr", at)))
        _req(worst([c.verdict for c in cases]) == verdict, f"{where}：整体 {verdict} 与逐点结论按严重度取最坏者不一致")
        result[name] = TrialCase(name, source, text, _limits_override(item.get("limits", {}), f"{where}.limits"),
                                 verdict, tuple(cases), parse_requires(item.get("requires", []), f"{where}.requires"))
    return result

def load_attack(root: Path) -> tuple[AttackCommon | None, tuple[AttackSample, ...]]:
    dirs = sorted(p for p in (root / "attack").iterdir() if p.is_dir()) if (root / "attack").is_dir() else []
    if not dirs and not (root / "attack-common").exists():
        return None, ()
    _req((probe := (cdir := root / "attack-common") / "probe.cpp").is_file(), f"{cdir} 里没有 probe.cpp")
    digest, names = testdata_info(cdir / "testdata")
    return AttackCommon(cdir / "testdata", digest, names, probe.read_text(encoding="utf-8")), tuple(_load_sample(d, root) for d in dirs)

def _load_sample(directory: Path, root: Path) -> AttackSample:
    path, m = _load_meta(directory, "manifest.json", ITEM_NAME, "攻击样本",
                         ("schemaVersion", "name", "language", "limits", "requires"), ("source", "judge", "sandbox", "repeat", "notes"))
    _req(m["language"] in SANDBOX_SOURCE_LANGUAGES.values(), f"{path} 的 language 必须是 {', '.join(SANDBOX_SOURCE_LANGUAGES.values())}")
    sp = (directory / (src_name := m.get("source", "sample.cpp"))).resolve()
    _req(root.resolve() in sp.parents and sp.is_file(), f"{path} 的源码 {src_name!r} 不存在，或不在语料根之内")
    _req(sp.suffix in SANDBOX_SOURCE_LANGUAGES, f"{sp} 的扩展名不是支持的语言")
    judge = None
    if "judge" in m:
        raw = fields(m["judge"], f"{path} 的 judge", (), ("verdict", "verdictNot"))
        _req(len(raw) == 1, f"{path} 的 judge 必须恰好给出 verdict 与 verdictNot 之一")
        (kind, val), = raw.items()
        judge = (kind, _enum(val, f"{path} 的 judge.{kind}", VERDICTS))
    sb = parse_sandbox_run_cases(m["sandbox"], f"{path} 的 sandbox", None) if "sandbox" in m else ()
    _req(judge is not None or bool(sb), f"{path}：judge 与 sandbox 至少要有一个")
    rep = fields(m.get("repeat", {}), f"{path} 的 repeat", (), ("judge", "sandbox"))
    return AttackSample(directory.name, directory, sp.read_text(encoding="utf-8"), m["language"], _limits(m["limits"], f"{path} 的 limits"),
                        judge, sb, positive_int(rep["judge"], f"{path} 的 repeat.judge") if "judge" in rep else 1,
                        positive_int(rep["sandbox"], f"{path} 的 repeat.sandbox") if "sandbox" in rep else None,
                        parse_requires(m["requires"], f"{path} 的 requires"), str(m.get("notes", "")))
