#!/usr/bin/env python3
"""在真实 Linux 内核上测试 sandbox 执行器。必须以 root 在一次性的机器上运行。

    sudo python3 apps/sandbox/tests/run_tests.py --binary build/sandbox --probe build/probe
"""

from __future__ import annotations

import argparse
import json
import os
import pwd
import shutil
import subprocess
import sys
import threading
import time
import unittest
from collections.abc import Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from typing import Any

TOOLCHAIN = "test"
LIMITS = dict(cpu_ns=2_000_000_000, clock_ns=5_000_000_000, memory_bytes=256 << 20, max_processes=32, stdout_max_bytes=1 << 20, stderr_max_bytes=64 << 10)
SERVICE_NAME = "cherry-sbx-test"
env = SimpleNamespace()


def encode_spec(
    command: Sequence[str], *, toolchain: str | None = None, env: Sequence[str] = (),
    inputs: Sequence[tuple[str, bool]] = (), outputs: Sequence[str] = (), limits: Mapping[str, int] | None = None,
) -> bytes:
    records = [] if toolchain is None else [f"toolchain={toolchain}"]
    records += [*(f"arg={a}" for a in command), *(f"env={e}" for e in env)]
    records += [*(f"input={int(x)}:{d}" for d, x in inputs), *(f"output={p}" for p in outputs)]
    records += [f"{k}={v}" for k, v in (limits or {}).items()]
    return b"".join(r.encode() + b"\0" for r in records)


def write_private(path: Path, data: bytes | None, uid: int, gid: int, mode: int = 0o600) -> None:
    if data is not None:
        path.write_bytes(data)
    if os.geteuid() == 0:
        os.chown(path, uid, gid)
    path.chmod(mode)


def service_identity(uid: int | None) -> Any:
    if uid is not None:
        return SimpleNamespace(pw_uid=uid, pw_gid=uid)
    if subprocess.run(["id", SERVICE_NAME], capture_output=True).returncode != 0:
        subprocess.run(["useradd", "--system", "--no-create-home", "--shell", "/usr/sbin/nologin", SERVICE_NAME], check=True)
    return pwd.getpwnam(SERVICE_NAME)


def prepare_jobs(jobs: str | None) -> Path:
    if jobs is not None:
        return Path(jobs)
    group = Path("/sys/fs/cgroup/cherry-sandbox-test")
    target = group / "jobs"
    for path in (Path("/sys/fs/cgroup"), group, target):
        path.mkdir(exist_ok=True)
        (path / "cgroup.subtree_control").write_text("+cpu +memory +pids")
    return target


def setup(args: argparse.Namespace) -> None:
    service, root = service_identity(args.service_uid), Path(args.root)
    env.service, env.jobs = service, prepare_jobs(args.jobs)
    env.toolchains, env.boxes, env.binary = root / "toolchains", root / "boxes", Path(args.install)
    env.rootfs = env.toolchains / TOOLCHAIN / "rootfs"
    env.payload_uid, env.init_uid = args.payload_uid, args.init_uid
    for path in (env.toolchains, env.boxes, root / "rootfs"):
        shutil.rmtree(path, ignore_errors=True)
    for d in ("work", "tmp", "proc", "dev", ".oldroot", "usr/bin", "bin", "etc"):
        (env.rootfs / d).mkdir(parents=True, exist_ok=True)
    for name in ("probe", "true"):
        dest = env.rootfs / "usr/bin" / name
        shutil.copy(args.probe, dest)
        dest.chmod(0o755)
    root.chmod(0o755)
    for d in (env.boxes, *(env.boxes / str(b) / sub for b in range(2) for sub in ("", "in", "out"))):
        d.mkdir(mode=0o700, exist_ok=True)
        os.chown(d, service.pw_uid, service.pw_gid)
    # 非 root 工具链与符号链接工具链都必须被执行器拒绝。
    (env.toolchains / "foreign" / "rootfs").mkdir(parents=True)
    os.chown(env.toolchains / "foreign", service.pw_uid, service.pw_gid)
    (env.toolchains / "linked").symlink_to(env.toolchains / TOOLCHAIN)
    config = Path(args.config)
    config.parent.mkdir(parents=True, exist_ok=True)
    config.write_text(
        f"toolchains={env.toolchains}\nboxes={env.boxes}\ncgroup={env.jobs}\nbox_count=2\n"
        f"service_uid={service.pw_uid}\nservice_gid={service.pw_gid}\n"
        f"payload_uid={env.payload_uid}\npayload_gid={env.payload_uid}\n"
        f"init_uid={env.init_uid}\ninit_gid={env.init_uid}\n"
    )
    config.chmod(0o644)
    env.binary.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy(args.binary, env.binary)
    os.chown(env.binary, 0, service.pw_gid)
    env.binary.chmod(0o4750)


class Box:
    """以 root 准备 box 内容（文件归服务身份），再以服务身份调用执行器。"""

    def __init__(self, service: Any, index: int = 0) -> None:
        self.service, self.index, self.dir = service, index, env.boxes / str(index)

    def prepare(self, args: Sequence[str], inputs: Sequence[tuple[str, bytes, bool]] = (), stdin: bytes = b"",
                outputs: Sequence[str] = (), env: Sequence[str] = (), toolchain: str | None = TOOLCHAIN, **limits: int) -> None:
        for sub in ("in", "out"):
            for entry in (self.dir / sub).iterdir():
                shutil.rmtree(entry) if entry.is_dir() else entry.unlink()
        for i, (_, data, _) in enumerate(inputs):
            self.write(f"in/{i}", data)
        spec = encode_spec(args, toolchain=toolchain, env=env, inputs=[(p, x) for p, _, x in inputs], outputs=outputs, limits={**LIMITS, **limits})
        self.write("spec", spec)
        self.write("stdin", stdin)

    def write(self, name: str, data: bytes) -> None:
        write_private(self.dir / name, data, self.service.pw_uid, self.service.pw_gid)

    def start(self) -> Any:
        read, write = os.pipe()
        proc: Any = subprocess.Popen(
            [str(env.binary), "--box", str(self.index)], stdin=read, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            user=self.service.pw_uid, group=self.service.pw_gid, extra_groups=[],
        )
        os.close(read)
        proc.cancel = lambda: os.close(write)
        proc.finish = lambda: self.finish(proc, write)
        return proc

    @staticmethod
    def finish(proc: subprocess.Popen[bytes], write: int) -> tuple[int, str, str]:
        out, err = proc.communicate(timeout=60)
        try:
            os.close(write)
        except OSError:
            pass
        return proc.returncode, out.decode(), err.decode()

    def run(self, *args: Any, cancel_after: float | None = None, **kwargs: Any) -> tuple[int, str, str]:
        self.prepare(*args, **kwargs)
        proc = self.start()
        if cancel_after is not None:
            threading.Timer(cancel_after, proc.cancel).start()
        return proc.finish()

    def facts(self, *args: Any, **kwargs: Any) -> dict[str, Any]:
        code, out, err = self.run(*args, **kwargs)
        if code != 0:
            raise AssertionError(f"exit {code}: {err}")
        return json.loads(out)

    def read(self, name: str) -> bytes:
        return (self.dir / "out" / name).read_bytes()


class ExecutorTest(unittest.TestCase):
    def setUp(self) -> None:
        self.service = env.service
        self.box = Box(self.service)

    def tearDown(self) -> None:
        self.assertEqual(sorted(p.name for p in env.jobs.iterdir() if p.is_dir()), [])

    def test_command_resolves_from_workspace(self) -> None:
        probe = (env.rootfs / "usr/bin/probe").read_bytes()
        self.assertEqual(self.box.facts(["tool", "exit", "3"], inputs=[("tool", probe, True)])["exitCode"], 3)

    def test_zero_inherited_core_hard_limit_is_refused_before_starting_task(self) -> None:
        self.box.prepare(["probe", "exit", "0"])
        cmd = "import os,resource,sys; resource.setrlimit(resource.RLIMIT_CORE,(0,0)); os.execv(sys.argv[1],sys.argv[1:])"
        res = subprocess.run([sys.executable, "-c", cmd, str(env.binary), "--box", "0"], input=b"", capture_output=True,
                             user=self.service.pw_uid, group=self.service.pw_gid, extra_groups=[], timeout=10)
        self.assertEqual((res.returncode, res.stdout), (1, b""), res.stderr)
        self.assertIn(b"RLIMIT_CORE hard limit must be at least 1", res.stderr)

    def test_probe_isolation_and_signal_invariants(self) -> None:
        for mode in ("core-limit", "core-limit-fork", "core-limit-exec", "unix-probe", "ipv4", "ipv6", "filesystem"):
            with self.subTest(mode=mode):
                f = self.box.facts(["probe", mode])
                self.assertEqual((f["exitCode"], f["signal"], f["error"]), (0, 0, ""))
        f = self.box.facts(["probe", "copy-fallback"], outputs=["copy-out"])
        self.assertEqual((f["exitCode"], f["signal"], f["error"], self.box.read("artifact-0")), (0, 0, "", b"copy"))
        for mode, sig, outputs in (("abort", 6, ["core"]), ("segv", 11, ["core"]), ("mount", 31, ["core"]), ("socketpair", 31, []), ("connect", 31, [])):
            with self.subTest(mode=mode):
                f = self.box.facts(["probe", mode], outputs=outputs)
                self.assertEqual((f["exitCode"], f["signal"], f["reason"], f["error"]), (-1, sig, "", ""))
                if outputs:
                    self.assertEqual(f["outputs"], [])

    def test_artifacts_are_bounded_regular_files(self) -> None:
        f = self.box.facts(["probe", "write"], outputs=["out.txt", "sub/deep.txt", "missing"])
        self.assertEqual((f["error"], [(o["path"], o["sizeBytes"]) for o in f["outputs"]]), ("", [("out.txt", 9), ("sub/deep.txt", 5)]))
        self.assertEqual((self.box.read("artifact-0"), self.box.read("artifact-1")), (b"artifact\n", b"deep\n"))
        f = self.box.facts(["probe", "write"], outputs=["out.txt", "sub"])
        self.assertEqual((f["reason"], f["outputs"]), ("platform", []))

    def test_missing_command_and_cancel(self) -> None:
        f = self.box.facts(["no-such-command"])
        self.assertEqual(f["reason"], "platform")
        self.assertIn("init failed", f["error"])
        code, out, _ = self.box.run(["probe", "sleep"], cancel_after=0.5)
        f = json.loads(out)
        self.assertEqual((code, f["reason"], f["cancelled"]), (0, "cancelled", True))

    def test_invalid_requests_are_refused(self) -> None:
        for args, kw in (
            (["/usr/bin/probe"], {}), (["probe"], {"inputs": [("../x", b"", False)]}), (["probe"], {"cpu_ns": 0}),
            (["probe"], {"toolchain": None}), (["probe"], {"toolchain": "missing"}), (["probe"], {"toolchain": "../test"}),
            (["probe"], {"toolchain": "foreign"}), (["probe"], {"toolchain": "linked"}),
        ):
            code, _, err = self.box.run(args, **kw)
            self.assertEqual(code, 1, err)

    def test_busy_box_and_stale_group(self) -> None:
        self.box.prepare(["probe", "sleep"], clock_ns=2_000_000_000)
        first = self.box.start()
        time.sleep(0.3)
        code, _, err = self.box.start().finish()
        self.assertEqual(code, 1)
        self.assertIn("busy", err)
        first.finish()
        stale = env.jobs / "box-1"
        stale.mkdir()
        sleeper = subprocess.Popen(["sleep", "100"])
        (stale / "cgroup.procs").write_text(str(sleeper.pid))
        self.assertEqual(Box(self.service, 1).facts(["probe", "exit", "0"])["exitCode"], 0)
        self.assertIsNotNone(sleeper.wait(timeout=10))

    def test_parallel_and_repeated_runs(self) -> None:
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda i: Box(self.service, i).facts(["probe", "cpu"], cpu_ns=300_000_000), range(2)))
        self.assertEqual([r["reason"] for r in results], ["cpu", "cpu"])
        for _ in range(200):
            self.assertEqual(self.box.facts(["probe", "exit", "0"])["exitCode"], 0)

    def test_stdin_and_named_inputs_have_independent_budgets(self) -> None:
        limit = 64 << 20
        # 不按页对齐，确保两侧都用满时不会因各文件占用的页数向上取整而失败。
        inputs = [("one", b"x", False), ("two", bytes(limit - 1), False)]
        facts = self.box.facts(["probe", "exit", "0"], inputs=inputs, stdin=bytes(limit))
        self.assertEqual((facts["exitCode"], facts["error"]), (0, ""))
        code, _, _ = self.box.run(["probe", "exit", "0"], stdin=bytes(limit + 1))
        self.assertEqual(code, 1)

    def test_unaligned_memory_limit_and_large_input_do_not_pollute_cgroup(self) -> None:
        # 非 4096 页对齐内存限额经向上页对齐后应正常执行，不再因内核读回不等而报 EINVAL。
        f = self.box.facts(["probe", "exit", "0"], memory_bytes=(64 << 20) + 123)
        self.assertEqual((f["exitCode"], f["error"]), (0, ""))
        # 12 MiB 输入与 stdin 应在 supervisor cgroup 内写入，不得挤爆 8 MiB 用户内存限额。
        f = self.box.facts(
            ["probe", "exit", "0"],
            inputs=[("big.bin", b"A" * (6 << 20), False)],
            stdin=b"B" * (6 << 20),
            memory_bytes=8 << 20,
        )
        self.assertEqual((f["exitCode"], f["oom"], f["oomKill"], f["error"]), (0, 0, 0, ""))
        self.assertLess(f["memoryBytes"], 8 << 20)


def main() -> None:
    parser = argparse.ArgumentParser()
    for flag, kwargs in (
        ("--binary", dict(required=True)), ("--probe", dict(required=True)),
        ("--root", dict(default="/var/lib/cherry-sandbox-test")),
        ("--config", dict(default="/opt/cherry-oj/etc/executor.conf", help="必须与构建时编译进二进制的路径一致")),
        ("--install", dict(default="/usr/local/libexec/cherry-sandbox-test/sandbox")),
        ("--jobs", dict(help="已委派且启用了 cpu/memory/pids 的 jobs 子树")),
        ("--service-uid", dict(type=int, help="服务身份（uid 与 gid 相同）；缺省时创建系统用户")),
        ("--payload-uid", dict(type=int, default=61100)), ("--init-uid", dict(type=int, default=61200)),
    ):
        parser.add_argument(flag, **kwargs)
    args, rest = parser.parse_known_args()
    if os.geteuid() != 0:
        sys.exit("must run as root on a disposable machine")
    setup(args)
    unittest.main(argv=[sys.argv[0], "-v", *rest])


if __name__ == "__main__":
    main()
