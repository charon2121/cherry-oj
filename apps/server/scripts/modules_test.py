#!/usr/bin/env python3
"""核对 Maven 解析的运行依赖和 Spring Boot 最终打包的模块、资源与迁移。"""

from __future__ import annotations

import io
import os
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "cherry-server"
POM = ET.parse(ROOT / "pom.xml")
LIBRARIES = tuple(ROOT / m.text for m in POM.findall("{*}modules/{*}module") if m.text != APP.name)
ENTRY_ONLY = (
    "spring-boot-starter-", "mybatis-spring-boot-starter-", "spring-web", "spring-security-web-",
    "spring-session-", "spring-data-redis-", "lettuce-core-", "tomcat-embed-", "jakarta.servlet-api-", "flyway-",
)
RETIRED = (
    "kafka-clients-", "spring-kafka-", "identity-token-support-", "identity-resource-support-", "messaging-support-",
    "http-support-", "logging-support-", "persistence-support-", "limits-module-", "mysql-binlog-connector-",
)


def artifact(module: Path) -> Path:
    jars = list((module / "target").glob("*.jar"))
    if len(jars) != 1:
        raise AssertionError(f"{module.name} 应只有一个 JAR，请先执行 clean verify，实际找到 {jars}")
    return jars[0]


class ServerModulesTest(unittest.TestCase):
    def test_runtime_dependencies_are_isolated(self) -> None:
        # 只读 Maven 的运行类路径，测试专用的 EL 实现不属于部署依赖。
        private = {artifact(module).name for module in (*LIBRARIES, APP) if module.name != "common"}
        common = artifact(ROOT / "common")
        for module in LIBRARIES:
            with self.subTest(module=module.name):
                path = module / "target/runtime-classpath.txt"
                jars = {Path(p).name for p in path.read_text(encoding="utf-8").strip().split(os.pathsep) if p}
                self.assertTrue(jars, f"{path} 为空")
                self.assertFalse(jars & private, f"{module.name} 依赖了其他模块实现：{jars & private}")
                forbidden = ENTRY_ONLY + RETIRED
                if module.name != "task-support":
                    forbidden += ("amqp-client-",)
                self.assertEqual(sorted(j for j in jars if j.startswith(forbidden)), [])
                if module.name in ("submission-module", "judging-module"):
                    self.assertIn(common.name, jars)
                    self.assertTrue(any(j.startswith("json-schema-validator-") for j in jars),
                                    f"{module.name} 缺少校验冻结限制所需的 JSON Schema 运行依赖")
        with ZipFile(common) as jar:
            for name in ("languages.json", "execution-profile.schema.json"):
                self.assertIn("contracts/" + name, jar.namelist())

    def test_application_includes_each_built_library_once(self) -> None:
        owners: dict[str, str] = {}
        with ZipFile(artifact(APP)) as app:
            libraries = [Path(name).name for name in app.namelist() if name.startswith("BOOT-INF/lib/")]
            self.assertEqual([name for name in libraries if name.startswith(RETIRED)], [])
            self.check_entries(app, APP, owners, "BOOT-INF/classes/")
            for module in LIBRARIES:
                jar = artifact(module)
                self.assertEqual(libraries.count(jar.name), 1, jar.name)
                content = app.read("BOOT-INF/lib/" + jar.name)
                self.assertTrue(content == jar.read_bytes(), f"{jar.name} 与本次构建产物不一致")
                with ZipFile(io.BytesIO(content)) as nested:
                    self.check_entries(nested, module, owners)

    def check_entries(self, jar: ZipFile, module: Path, owners: dict[str, str], prefix: str = "") -> None:
        for entry in jar.namelist():
            if not entry.startswith(prefix) or entry.endswith("/"):
                continue
            name = entry.removeprefix(prefix)
            self.assertFalse(Path(name).name.startswith("application-local."), f"{module.name}: {name}")
            if module != APP:
                self.assertFalse(name.startswith("db/migration/"), f"{module.name}: {name}")
            if name.startswith(("com/cherryoj/", "contracts/")):
                if name in owners:
                    self.fail(f"{name} 同时出现在 {owners[name]} 和 {module.name}")
                owners[name] = module.name

    def test_only_application_supplies_unmodified_migrations(self) -> None:
        files = list((APP / "src/main/resources/db/migration").glob("*.sql"))
        self.assertGreaterEqual(len(files), 5)
        prefix = "BOOT-INF/classes/db/migration/"
        with ZipFile(artifact(APP)) as app:
            self.assertCountEqual(
                [name for name in app.namelist() if name.startswith(prefix) and name.endswith(".sql")],
                [prefix + sql.name for sql in files],
            )
            for sql in files:
                self.assertEqual(app.read(prefix + sql.name), sql.read_bytes(), sql.name)


if __name__ == "__main__":
    unittest.main(verbosity=2)
