#!/usr/bin/env python3
"""在工作区自己的 Docker 项目中初始化、启停并验证 Cherry OJ。"""

from __future__ import annotations

import argparse
import fcntl
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path
from uuid import UUID

from dev_build import compile_apps, sources
from runtime_config import LOCAL_NODE, RuntimeConfig, load_config

ROOT = Path(__file__).resolve().parents[1]
HOME = ROOT / ".local/dev"
SETTINGS = HOME / "settings.json"
MONOLITH_SECRETS = ("MONOLITH_NODE_TOKEN", "MONOLITH_DB_PASSWORD", "MONOLITH_STREAM_PASSWORD",
                    "MONOLITH_RABBIT_PASSWORD")
AUTHORING_ENV = ("CHERRY_SERVER_AUTHORING_OPENAI_MODEL", "CHERRY_SERVER_AUTHORING_OPENAI_API_KEY")
SNAPSHOT_FILES = ("judge", "problem-build", "server.jar", "nginx.conf", "web/index.html",
                  "toolchains/cpp/manifest.json")


def settings(port: int, image: str | None) -> dict[str, str]:
    if not 1024 <= port <= 65535:
        raise ValueError("Web 端口须在 1024 到 65535 之间")
    name = "cherry-dev-" + secrets.token_hex(5)
    common = {
        "COMPOSE_PROJECT_NAME": name, "DEV_PORT": str(port), "DEV_ORIGIN": f"http://{name}.localhost:{port}",
        "DEV_USER": f"{os.getuid()}:{os.getgid()}", "DB_ROOT_PASSWORD": secrets.token_urlsafe(32),
        "DEV_JUDGE_IMAGE": image or f"cherry-oj-judge:{name}",
        "CHERRY_TEST_DATA_ROOT": "/assets",
        "JUDGE_NODE_ID": name, **LOCAL_NODE,
    }
    return {**common, "DEV_BACKEND": "monolith", **{name: secrets.token_urlsafe(32) for name in MONOLITH_SECRETS}}


def build(image: str, prebuilt: bool) -> None:
    server, web = ROOT / "apps/server", ROOT / "apps/web"
    subprocess.run(["./mvnw", "-B", "-ntp", "clean", "package", "-DskipTests"],
                   cwd=server, check=True, umask=0o022)
    subprocess.run(["npm", "ci"], cwd=web, check=True, umask=0o022)
    subprocess.run(["npm", "run", "build"], cwd=web, check=True, umask=0o022)
    if not prebuilt:
        subprocess.run(["docker", "build", "--target", "judge", "-t", image, "apps/judge-engine"],
                       cwd=ROOT, check=True)


def require_free_port(port: int) -> None:
    with socket.socket() as listener:
        # 刚停止的 Web 代理可能仍有 TIME_WAIT 连接。只挡住真正占用端口的监听者。
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            listener.bind(("127.0.0.1", port))
        except OSError as error:
            raise RuntimeError(f"无法监听本机端口 {port}（{error}），请先释放端口或在首次启动时指定 --port") from error


def write_cases(path: Path) -> None:
    cases = ((1, 4), (0, 0), (-4, -1), (-2, 2), (7, 7), (1, 100_000), (-100_000, 100_001))
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        # 故意使用 zipfile 的默认 Unix 权限位，无显式 S_IFREG。
        for index, (left, right) in enumerate(cases, 1):
            archive.writestr(f"{index}.in", f"{left} {right}\n")
            archive.writestr(f"{index}.out", f"{sum(range(left, right + 1))}\n")


def check(origin: str, peer: tuple[str, str] | None = None) -> None:
    with tempfile.TemporaryDirectory() as temp:
        archive = Path(temp) / "interval-sum.zip"
        write_cases(archive)
        if peer:
            (archive.parent / "peer-password").write_text(peer[1])
        subprocess.run(["npm", "run", "test:e2e", "--", "--config", "e2e/live.config.ts", "live-stack.spec.ts"],
                       cwd=ROOT / "apps/web", check=True,
                       env={**os.environ, "CHERRY_LIVE_ORIGIN": origin, "CHERRY_LIVE_ZIP": str(archive),
                            "CHERRY_LIVE_PEER": peer[0] if peer else ""})


class Development:
    database = "cherry_server"
    overlay = "compose.monolith.yaml"

    def __init__(self, config: dict[str, str], *, root: Path | None = None) -> None:
        name = config["COMPOSE_PROJECT_NAME"]
        if (not re.fullmatch("cherry-dev-[0-9a-f]{10}", name) or config["JUDGE_NODE_ID"] != name
                or not re.fullmatch(r"[1-9][0-9]{3,4}", config["DEV_PORT"])
                or not 1024 <= int(config["DEV_PORT"]) <= 65535
                or config["DEV_ORIGIN"] != f"http://{name}.localhost:{config['DEV_PORT']}"):
            raise ValueError("工作区名称、节点或本机地址不一致，请核对 .local/dev/settings.json")
        self.config = config
        self.authoring: dict[str, str] = {}
        self.overrides: dict[str, str] = {}
        self.root = root or ROOT
        self.home = root / ".local/dev" if root else HOME
        # 不读取根目录部署 .env，不继承宿主机其他项目的卷名、端口或凭据。
        self.docker_env = {k: v for k, v in os.environ.items()
                           if k in ("PATH", "HOME", "TMPDIR", "LANG") or k.startswith("DOCKER_")}
        # 已切换过来的工作区可能仍保存原有凭据。只向容器传入当前使用的参数。
        keys = ("COMPOSE_PROJECT_NAME", "DEV_PORT", "DEV_ORIGIN", "DEV_USER", "DEV_JUDGE_IMAGE",
                "CHERRY_TEST_DATA_ROOT", "JUDGE_NODE_ID", "JUDGE_HEARTBEAT_INTERVAL", "JUDGE_NODE_LANGUAGES",
                "DB_ROOT_PASSWORD", *MONOLITH_SECRETS)
        self.env = self.docker_env | {k: config[k] for k in keys}

    def configure(self, runtime: RuntimeConfig) -> None:
        # 只在工作区校验通过后合并运行参数。配置文件无权指定项目、身份、卷和凭据。
        self.overrides = runtime.spring() | runtime.compose()
        self.env.update(self.overrides)

    def change_port(self, port: str) -> None:
        # 上次切换可能在 Web 已监听、最终就绪检查尚未成功时中断。只复用本项目自己的绑定。
        if (not self.compose("ps", "--status", "running", "-q", "web", capture=True).strip()
                or self.compose("port", "web", "80", capture=True).strip() != f"127.0.0.1:{port}"):
            require_free_port(int(port))
        origin = f"http://{self.config['COMPOSE_PROJECT_NAME']}.localhost:{port}"
        self.config.update(DEV_PORT=port, DEV_ORIGIN=origin)
        self.env.update(DEV_PORT=port, DEV_ORIGIN=origin)

    def runtime_stamp(self) -> str:
        return json.dumps(self.overrides | {"DEV_PORT": self.config["DEV_PORT"]}, sort_keys=True)

    def compose(self, *args: str, data: str | None = None, capture: bool = False) -> str:
        cmd = ["docker", "compose", "--env-file", os.devnull, "-p", self.config["COMPOSE_PROJECT_NAME"],
               "-f", "compose.yaml", "-f", self.overlay, *args]
        # judge 与 server 共用网络，启动 judge 时 Compose 也会重新核对 server 的环境。
        env = self.env | self.authoring if args[0] == "up" and {"server", "judge"} & set(args) else self.env
        return subprocess.run(cmd, cwd=self.root, env=env, check=True, text=True, input=data,
                              stdout=subprocess.PIPE if capture else None, timeout=300).stdout or ""

    def sql(self, statement: str) -> str:
        return self.compose("exec", "-T", "mysql", "sh", "-c",
                            'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot -BN',
                            data=statement, capture=True).strip()

    def bootstrap(self) -> None:
        if not self.sql(f"SHOW TABLES IN {self.database} LIKE 'user_account'") or self.sql(
                f"SELECT COUNT(*) FROM {self.database}.user_account WHERE role='ADMIN'") == "0":
            password_file = self.home / "admin-password"
            if not password_file.exists():
                password_file.write_text("Aa7-" + secrets.token_urlsafe(24) + "\n")
            self.compose("run", "--rm", "-T", "--no-deps", "server", "--cherry.auth.mode=bootstrap",
                         "--cherry.auth.bootstrap-username=admin",
                         "--management.endpoint.health.validate-group-membership=false",
                         data=password_file.read_text())

    def wait_ready(self) -> None:
        # 容器健康后，第一次经过代理、单体的请求仍可能遇到冷启动。
        local = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        deadline = time.monotonic() + 90
        node = self.config["JUDGE_NODE_ID"]
        reason = "判题节点未注册"
        while time.monotonic() < deadline:
            leased = self.sql(f"SELECT COUNT(*) FROM {self.database}.judge_node "
                              f"WHERE node_id='{node}' AND lease_expires_at>UTC_TIMESTAMP(6)")
            if leased != "1":
                reason = "判题节点未注册，请检查判题节点与后端日志"
                time.sleep(1)
                continue
            try:
                with local.open(f"http://127.0.0.1:{self.config['DEV_PORT']}/api/problems", timeout=10) as r:
                    if isinstance(json.load(r)["data"]["items"], list):
                        return
                    raise RuntimeError("题库响应缺少列表")
            except urllib.error.HTTPError as error:
                error.close()
                if error.code not in (502, 503, 504):
                    raise
                reason = f"题库请求返回 HTTP {error.code}"
            except (TimeoutError, ConnectionError, urllib.error.URLError) as error:
                reason = f"无法从本机读取题库，{error}"
            time.sleep(1)
        raise RuntimeError(f"等待开发环境超时，{reason}")

    def initialize(self) -> None:
        snapshot(self)
        self.prepare_storage()
        self.bootstrap()

    def prepare_storage(self) -> None:
        self.compose("up", "-d", "--wait", "mysql", "rabbit", "sessions")
        self.compose("run", "--rm", "--no-deps", "-T", "--user", "0", "--entrypoint", "sh",
                     "server", "-ec", 'chown "$1" /assets /var/lib/cherry-agent /var/lib/cherry-files'
                     ' && chmod 755 /assets && chmod 700 /var/lib/cherry-agent /var/lib/cherry-files',
                     "permissions", self.config["DEV_USER"])
        # 旧工作区升级时建立各自的独立卷。此后缺卷必须先恢复，不能用空卷覆盖原文件。
        (self.home / "agent-keys-initialized").touch()
        (self.home / "private-files-initialized").touch()
        self.sql(f"""CREATE DATABASE IF NOT EXISTS cherry_server;
            CREATE USER IF NOT EXISTS 'cherry_server'@'%' IDENTIFIED BY '{self.config["MONOLITH_DB_PASSWORD"]}';
            GRANT ALL ON cherry_server.* TO 'cherry_server'@'%';
            CREATE USER IF NOT EXISTS 'cherry_stream'@'%' IDENTIFIED BY '{self.config["MONOLITH_STREAM_PASSWORD"]}';
            GRANT REPLICATION SLAVE, REPLICATION CLIENT ON *.* TO 'cherry_stream'@'%';""")

    def require_storage(self) -> None:
        # 空库与旧题目文件混用会让清理任务误判文件已无引用。已初始化的环境不能自动补空卷。
        private = {name for name in ("agent-keys", "private-files") if (self.home / f"{name}-initialized").exists()}
        if not (private or (self.home / "admin-password").exists() or (self.home / "monolith/.source").exists()):
            return
        project = self.config["COMPOSE_PROJECT_NAME"]
        volumes = subprocess.check_output(
            ["docker", "volume", "ls", "-q", "--filter", f"label=com.docker.compose.project={project}"],
            env=self.docker_env, text=True, timeout=20)
        required = {"mysql-data", "target-assets"} | private
        missing = {f"{project}_{name}" for name in required} - set(volumes.split())
        if missing:
            raise RuntimeError("原环境缺少数据卷 " + "、".join(sorted(missing)) + "，请核对 Docker 上下文或恢复原卷")

    def start(self) -> None:
        verify_snapshot(self.home / "monolith")
        stamp = self.home / "monolith/.runtime"
        stamp.unlink(missing_ok=True)
        self.compose("up", "-d", "--wait", "mysql", "rabbit", "sessions")
        self.compose("up", "-d", "--no-build", "--wait", "server")
        self.compose("up", "-d", "--no-build", "--wait", "judge", "web")
        self.ready()

    def ready(self) -> None:
        self.wait_ready()
        self.wait_subscriptions()
        print("单体开发环境已就绪", self.config["DEV_ORIGIN"], flush=True)

    def wait_subscriptions(self) -> None:
        # HTTP 就绪时消费者可能还未建立订阅。只在启动时核对 broker，不扫描业务表。
        contract = json.loads((ROOT / "contracts/task-message.schema.json").read_text())
        required = set(contract["x-transport"]["routingKeys"].values())
        deadline = time.monotonic() + 45
        while True:
            listing = self.compose("exec", "-T", "rabbit", "rabbitmqctl", "-q", "list_queues",
                                   "name", "consumers", capture=True)
            active = {parts[0] for line in listing.splitlines()
                      if len(parts := line.split()) == 2 and parts[1].isdigit() and int(parts[1]) > 0}
            missing = required - active
            if not missing:
                return
            if time.monotonic() >= deadline:
                raise RuntimeError("任务队列缺少消费者，" + "、".join(sorted(missing)))
            time.sleep(1)


def judge_image(stack: Development) -> tuple[bytes, str]:
    image = stack.config["DEV_JUDGE_IMAGE"]
    manifest = subprocess.check_output(["docker", "image", "inspect", "--format",
                                        '{"id":"{{.Id}}","arch":"{{.Architecture}}","os":"{{.Os}}"}', image],
                                       env=stack.docker_env, timeout=20)
    platform = json.loads(manifest)
    arch = platform["arch"]
    if arch not in ("arm64", "amd64") or platform["os"] != "linux":
        raise RuntimeError("判题镜像需使用 Linux arm64 或 amd64")
    return manifest, arch


def verify_snapshot(stage: Path) -> None:
    for item in SNAPSHOT_FILES:
        if not (stage / item).is_file():
            raise RuntimeError(f"缺少 {item}，请重新运行 ./start.command")


def install_snapshot(stage: Path, current: Path) -> None:
    previous = stage.parent / "previous"
    if current.exists():
        current.rename(previous)
    try:
        stage.rename(current)
    except OSError:
        if previous.exists():
            previous.rename(current)
        raise


def docker_snapshot(stack: Development, running: set[str]) -> str | None:
    """复用匹配的快照，或在完整构建后切换。返回需在启动成功后登记的源码摘要。"""
    current = stack.home / "monolith"
    stamp = current / ".source"
    image = stack.config["DEV_JUDGE_IMAGE"]
    managed = image == "cherry-oj-judge:" + stack.config["COMPOSE_PROJECT_NAME"]
    installed = subprocess.check_output(["docker", "image", "ls", "-q", "--no-trunc", image],
                                        env=stack.docker_env, timeout=20).strip()
    if not managed and not installed:
        raise RuntimeError(f"找不到此工作区指定的判题镜像 {image}，请先恢复该镜像")
    if (installed and stamp.is_file() and all((current / name).is_file() for name in SNAPSHOT_FILES)
            and stamp.read_text() == sources(stack.root)
            and (current / "toolchains/cpp/manifest.json").read_bytes() == judge_image(stack)[0]):
        return None

    print("正在用 Docker 构建当前代码，首次需要下载依赖…", flush=True)
    with tempfile.TemporaryDirectory(dir=stack.home) as temp:
        context, stage = Path(temp) / "src", Path(temp) / "next"
        digest = sources(stack.root, context)
        if managed:
            subprocess.run(["docker", "build", "--target", "judge", "-t", image, "apps/judge-engine"],
                           cwd=context, env=stack.docker_env, check=True, timeout=1800)
        manifest, arch = judge_image(stack)
        compile_apps(context, stage, arch, stack.docker_env)
        toolchain = stage / "toolchains/cpp"
        toolchain.mkdir(parents=True)
        (toolchain / "manifest.json").write_bytes(manifest)
        verify_snapshot(stage)
        # judge 和 Nginx 在容器内使用与宿主不同的非 root 用户。
        for binary in ("judge", "problem-build"):
            (stage / binary).chmod(0o755)
        (stage / "web").chmod(0o755)
        for path in (stage / "web").rglob("*"):
            path.chmod(0o755 if path.is_dir() else 0o644)
        if running & {"web", "judge", "server"}:
            print("构建成功，正在更新应用，保留数据库和文件卷…", flush=True)
            stack.compose("stop", "web", "judge", "server")
        install_snapshot(stage, current)
        return digest


def up(stack: Development) -> None:
    running = set(stack.compose("ps", "--status", "running", "--services", capture=True).split())
    if "web" not in running:
        require_free_port(int(stack.config["DEV_PORT"]))
    digest = docker_snapshot(stack, running)
    stamp = stack.home / "monolith/.runtime"
    unchanged = stamp.is_file() and stamp.read_text() == stack.runtime_stamp()
    if digest is not None:
        print("正在检查数据库、数据目录和管理员…", flush=True)
        stack.prepare_storage()
        stack.bootstrap()
    elif unchanged and not stack.authoring and {"web", "judge", "server", "mysql", "rabbit", "sessions"} <= running:
        print("当前版本已在运行，正在核对服务状态…", flush=True)
        stack.ready()
        return
    else:
        print("复用本机已构建的版本，正在启动服务…", flush=True)
    stack.start()
    stamp.write_text(stack.runtime_stamp())
    if digest is not None:
        (stack.home / "monolith/.source").write_text(digest)


def snapshot(stack: Development, release: Path | None = None) -> None:
    """在同一目录暂存完整制品，编译或配置失败时保留原快照。"""
    jar = release / "cherry-server.jar" if release else ROOT / "apps/server/cherry-server/target/cherry-server-0.0.1-SNAPSHOT.jar"
    dist = release / "web" if release else ROOT / "apps/web/dist"
    if not jar.is_file() or not (dist / "index.html").is_file():
        raise RuntimeError("缺少单体或 Web 制品，请去掉 --built 重新初始化")
    nginx = (ROOT / "scripts/dev-nginx.conf").read_text()
    manifest, arch = judge_image(stack)
    with tempfile.TemporaryDirectory(dir=stack.home) as temp:
        stage = Path(temp) / "next"
        toolchain = stage / "toolchains/cpp"
        toolchain.mkdir(parents=True)
        (toolchain / "manifest.json").write_bytes(manifest)
        (stage / "nginx.conf").write_text(nginx)
        shutil.copyfile(jar, stage / "server.jar")
        shutil.copytree(dist, stage / "web")
        for binary in ("judge", "problem-build"):
            if release and binary == "problem-build":
                shutil.copyfile(release / binary, stage / binary)
                (stage / binary).chmod(0o755)
                continue
            subprocess.run(["go", "build", "-trimpath", "-o", str(stage / binary), f"./cmd/{binary}"],
                           cwd=ROOT / "apps/judge-engine", check=True, timeout=180,
                           env={**stack.env, "GOOS": "linux", "GOARCH": arch, "CGO_ENABLED": "0"})
            (stage / binary).chmod(0o755)
        install_snapshot(stage, stack.home / "monolith")


def workspace(config: dict[str, str]) -> Development:
    if config.get("DEV_BACKEND") != "monolith" or any(
            not re.fullmatch(r"[A-Za-z0-9_-]{43}", config.get(key, "")) for key in MONOLITH_SECRETS):
        raise ValueError("单体开发配置损坏或属于旧工作区，拒绝启动")
    return Development(config)


def check_two_admins(stack: Development) -> None:
    """仅在新建的隔离栈中使用临时账号，真实登录、改密、写入仍走 Web API。"""
    from dev_examples import admin_session

    origin = stack.config["DEV_ORIGIN"]
    if stack.sql(f"""SELECT COUNT(*) FROM {stack.database}.user_account
            HAVING COUNT(*)=1 AND SUM(username='admin' AND role='ADMIN' AND row_version=0)=1""") != "1":
        raise RuntimeError("双管理员测试仅适用于刚初始化的单管理员环境")
    username = "peer" + secrets.token_hex(10)
    with admin_session(origin, (stack.home / "admin-password").read_text().strip()) as admin:
        created = admin.request("POST", "/api/admin/users", {"username": username}, expected=201)
        user = created["user"]
        if user["username"] != username or user["role"] != "USER" or not user["passwordChangeRequired"]:
            raise RuntimeError("未取得预期的新测试账号")
        peer_id = UUID(user["id"])
        owner = UUID(admin.owner)

    # 产品只允许引导首个管理员。测试只处理本次 API 新建且尚未使用的账号。
    target = f"id=UUID_TO_BIN('{peer_id}') AND username='{username}'"
    try:
        if stack.sql(f"""UPDATE {stack.database}.user_account SET role='ADMIN', updated_at=UTC_TIMESTAMP(6),
                row_version=row_version+1 WHERE {target} AND status='ACTIVE' AND role='USER'
                AND password_change_required=1 AND row_version=0; SELECT ROW_COUNT()""") != "1":
            raise RuntimeError("临时账号已变化，终止双管理员测试")
        check(origin, (username, created["temporaryPassword"]))
        # 只认同一道题上的两位编辑者，失败的 ZIP 不得产生第二次数据写入。
        if not stack.sql(f"""SELECT 1 FROM {stack.database}.problem_audit_event GROUP BY problem_id
                HAVING SUM(action='PROBLEM_UPDATED' AND actor_user_id=UUID_TO_BIN('{owner}'))=1
                   AND SUM(action='PROBLEM_UPDATED' AND actor_user_id=UUID_TO_BIN('{peer_id}'))=1
                   AND SUM(action='TEST_DATA_UPLOADED')=1
                   AND SUM(action='TEST_DATA_UPLOADED' AND actor_user_id=UUID_TO_BIN('{owner}'))=1"""):
            raise RuntimeError("未核对到两位管理员的题面审计与唯一一次测试数据写入")
    finally:
        if stack.sql(f"""UPDATE {stack.database}.user_account SET role='USER', status='DISABLED',
                session_version=session_version+1, updated_at=UTC_TIMESTAMP(6), row_version=row_version+1
                WHERE {target} AND role='ADMIN';
                SELECT COUNT(*) FROM {stack.database}.user_account WHERE {target} AND role='ADMIN'""") != "0":
            raise RuntimeError("未能确认临时管理员已停用，请检查此隔离栈")
    print("双管理员题面合并和 ZIP 冲突审计通过，临时账号已停用")


def require_local_docker() -> None:
    if not shutil.which("docker"):
        raise RuntimeError("未找到 Docker，请安装 Docker Desktop 或 Docker Engine 与 Compose")
    # 回环端口和绑定目录只在本机成立。不能把本地源码、配置发给误选的远程 Docker。
    context = os.environ.get("DOCKER_CONTEXT")
    cmd = ["docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]
    if context:
        cmd.append(context)
    endpoint = subprocess.check_output(cmd, text=True, timeout=15).strip()
    if not endpoint.startswith("unix:///"):
        raise RuntimeError("请选择本机 Docker 的 Unix 套接字，再运行开发环境命令")


def ensure_docker(desktop: bool) -> None:
    def online() -> bool:
        info = subprocess.run(["docker", "info", "--format", "{{.OSType}}"], timeout=15,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
        if info.returncode == 0 and info.stdout.strip() != "linux":
            raise RuntimeError("请切换到 Docker 的 Linux 容器")
        return info.returncode == 0

    if not online():
        if not desktop:
            raise RuntimeError("无法连接本机 Docker，请启动 Docker 后重试")
        print("正在启动 Docker Desktop…", flush=True)
        subprocess.run(["open", "-gj", "-a", "Docker"], check=True)
        deadline = time.monotonic() + 120
        while not online():
            if time.monotonic() >= deadline:
                raise RuntimeError("Docker Desktop 未就绪，请打开它检查提示后重试")
            time.sleep(2)
    subprocess.run(["docker", "compose", "version"], check=True, timeout=20)


def main() -> int:
    if sys.version_info < (3, 9):
        raise RuntimeError("一键启动需要 Python 3.9 或更新版本")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["up", "init", "start", "stop", "status", "examples", "check"],
                        help="up 用 Docker 构建并启动，init 用本机工具链初始化，start 只启动原快照")
    parser.add_argument("--publish", action="store_true", help="公开本次新建的示例，保留已有题的可见性")
    parser.add_argument("--open", action="store_true", help="macOS 上自动启动 Docker Desktop，就绪后打开浏览器")
    parser.add_argument("--port", type=int, help="首次初始化时指定 Web 端口，默认取 ports.env")
    parser.add_argument("--config", type=Path, help="本地环境 JSON，默认读取 .local/runtime.json")
    parser.add_argument("--judge-image", help="使用已有的可信本地判题镜像")
    parser.add_argument("--built", action="store_true", help="使用已经构建的 JAR、Web 和判题镜像")
    parser.add_argument("--two-admins", action="store_true", help="仅限全新 init，使用临时管理员运行浏览器回归")
    args = parser.parse_args()
    # 从本次命令的继承环境取出，避免模型密钥进入 Maven、npm、Go 构建或浏览器测试进程。
    launching = args.command in ("up", "init", "start")
    for key in tuple(os.environ):
        if key.startswith("CHERRY_AGENT_"):
            os.environ.pop(key)
    authoring = {key: os.environ.pop(key, "").strip() for key in AUTHORING_ENV}
    if not launching or not any(authoring.values()):
        authoring = {}
    elif not all(authoring.values()):
        parser.error(f"请同时配置 {AUTHORING_ENV[0]} 与 {AUTHORING_ENV[1]}，或将二者都留空")
    if args.config and not launching:
        parser.error("--config 只适用于 up、init 或 start")
    # 停止与排障仍按工作区身份操作。即使编辑中的 JSON 有误也能停止原来的服务。
    runtime = load_config(args.config) if launching else None
    ports = runtime.local_ports() if runtime else {}
    desired = runtime.server.get("CHERRY_WEB_PORT") if runtime else None
    if desired and args.port is not None and str(args.port) != desired:
        parser.error("--port 与环境配置中的 CHERRY_WEB_PORT 冲突")
    if args.command != "examples" and args.publish:
        parser.error("--publish 只适用于 examples")
    if args.command != "init" and (args.built or args.two_admins):
        parser.error("--built、--two-admins 只适用于 init")
    if args.command not in ("init", "up") and (args.judge_image or args.port is not None):
        parser.error("--port、--judge-image 只适用于 init 或 up")
    if args.open and (args.command != "up" or sys.platform != "darwin"):
        parser.error("--open 只适用于 macOS 上的 up")
    os.umask(0o077)
    HOME.mkdir(parents=True, exist_ok=True)
    with (HOME / "lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            parser.error("另一个开发环境操作正在进行，请等它完成后再试")
        if args.two_admins and any(item.name != "lock" for item in HOME.iterdir()):
            parser.error("--two-admins 仅允许在没有开发环境的全新工作区初始化时使用")
        if launching or args.command == "stop":
            require_local_docker()
        if args.command == "up":
            ensure_docker(args.open)
        change_port = False
        if not SETTINGS.exists():
            if args.command not in ("init", "up"):
                parser.error("此工作区尚未初始化，请先运行 ./start.command")
            if any(item.name != "lock" for item in HOME.iterdir()):
                parser.error("已有本地文件但缺少 settings.json，请先恢复原配置，避免切换到空数据库")
            config = settings(int(ports["CHERRY_WEB_PORT"]) if args.port is None else args.port, args.judge_image)
            require_free_port(int(config["DEV_PORT"]))
            SETTINGS.write_text(json.dumps(config))
        else:
            config = json.loads(SETTINGS.read_text())
            if args.port is not None and str(args.port) != config["DEV_PORT"]:
                parser.error("请沿用初始化时的端口，或使用新的工作区")
            if args.judge_image and args.judge_image != config["DEV_JUDGE_IMAGE"]:
                parser.error("请沿用初始化时的判题镜像，或使用新的工作区")
        try:
            stack = workspace(config)
        except KeyError as error:
            parser.error(f"工作区配置不完整，缺少 {error}，请核对 .local/dev/settings.json")
        if runtime:
            stack.configure(runtime)
            stack.require_storage()
            stack.authoring = authoring
            if desired and desired != config["DEV_PORT"]:
                if args.command != "up":
                    parser.error("请用 up 应用新的 Web 端口")
                stack.change_port(desired)
                change_port = True
        if args.command == "up":
            up(stack)
            if change_port:
                with tempfile.TemporaryDirectory(dir=HOME) as temp:
                    updated = Path(temp) / "settings.json"
                    updated.write_text(json.dumps(config))
                    updated.replace(SETTINGS)
            if (HOME / "admin-password").is_file():
                print("管理员 admin 的初始密码在", HOME / "admin-password", flush=True)
            if args.open and subprocess.run(["open", config["DEV_ORIGIN"]], check=False).returncode:
                print("未能自动打开浏览器，请访问上面的本机地址")
        elif args.command == "init":
            if stack.compose("ps", "--status", "running", "-q", "server", "web", capture=True).strip():
                parser.error("请先执行 stop，再执行 init 更新应用")
            image = config["DEV_JUDGE_IMAGE"]
            prebuilt = image != "cherry-oj-judge:" + config["COMPOSE_PROJECT_NAME"]
            if args.built or prebuilt:
                subprocess.run(["docker", "image", "inspect", image], env=stack.env, check=True,
                               stdout=subprocess.DEVNULL)
            if not args.built:
                build(image, prebuilt)
            stack.initialize()
            stack.start()
            print("管理员 admin 的初始密码在", HOME / "admin-password")
            if args.two_admins:
                check_two_admins(stack)
        elif args.command == "start":
            stack.start()
        elif args.command == "stop":
            stack.compose("down")
            print("已停止本地开发环境，数据卷已保留")
        elif args.command == "status":
            stack.compose("ps")
            print(config["DEV_ORIGIN"])
        else:
            if not stack.compose("ps", "--status", "running", "-q", "web", capture=True).strip():
                parser.error("请先启动本工作区的开发环境")
            if args.command == "check":
                check(config["DEV_ORIGIN"])
            else:
                from dev_examples import create_examples
                create_examples(config["DEV_ORIGIN"], (HOME / "admin-password").read_text().strip(), args.publish)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(f"开发环境操作失败，{error}")
