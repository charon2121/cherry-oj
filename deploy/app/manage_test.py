#!/usr/bin/env python3
"""通过故障注入验证应用升级、回滚与中断恢复的边界。"""

from __future__ import annotations

import unittest

from artifacts import digest
from fixtures import MYSQL, Scenario, TempDirTestCase, fake_host, installation, installed
from manage import execute, recover
from state import read_json, save


class ManageTests(TempDirTestCase):
    def test_upgrade_rollback_and_invalid_previous(self) -> None:
        store, pkg, expected, new, scenario, host = self.setup_upgrade()
        old=store.current()
        original = (store.home / 'releases' / old / 'release.json').read_bytes()
        op = execute(store, MYSQL, 'UPGRADE', pkg, expected, host)
        self.assertEqual((op.state, store.current(), store.receipt()['previous'], store.pending()), ('HEALTHY', new, old, []))
        self.assertTrue((store.home / 'releases' / old / 'release.json').read_bytes() == original and 'judgeRelease' not in store.receipt() and scenario.running)
        self.assertTrue(scenario.events.index('backup') < scenario.events.index('start') and digest(store.operations / op.operationId / 'databases.sql.gz') == op.databaseBackupSha256)
        execute(store, MYSQL, 'ROLLBACK', host_type=host)
        self.assertEqual((store.current(), store.receipt()['previous']), (old, new))
        execute(store, MYSQL, 'ROLLBACK', host_type=host)
        self.assertTrue(store.current() == new and (store.home / 'releases' / old).is_dir())
        s2 = installation(self.temp_root())
        for bad in ({'previous': 'releases/older'}, {'version': 1}, {'version': True}, {'sourceSha': None},
                    {'services': ['unexpected.service']}, {'ports': {'server': 8080}}):
            with self.subTest(bad=bad):
                original_receipt = read_json(s2.home / 'deployment.json')
                save(s2.home / 'deployment.json', {**original_receipt, **bad})
                with self.assertRaises(ValueError):
                    execute(s2, MYSQL, 'ROLLBACK', host_type=fake_host(Scenario()))
                save(s2.home / 'deployment.json', original_receipt)

    def test_unmanaged_install_is_untouched(self) -> None:
        from state import Store
        (self.root / 'releases').mkdir()
        (self.root / 'server.jar').write_bytes(b'unmanaged')
        with self.assertRaises(ValueError):
            execute(Store(self.root, trusted=False), MYSQL, 'ROLLBACK', host_type=fake_host(Scenario()))
        self.assertFalse((self.root / 'operations').exists())

    def test_failures_recovery_and_migration_guards(self) -> None:
        for kind in ('backup', 'start', 'stop'):
            store, pkg, expected, _, scenario, host = self.setup_upgrade(fail_backup=kind == 'backup', fail_start=int(kind == 'start'), fail_stop=int(kind == 'stop'))
            old = store.current()
            receipt = (store.home / 'deployment.json').read_bytes()
            with self.assertRaisesRegex(RuntimeError, '已恢复 app-'):
                execute(store, MYSQL, 'UPGRADE', pkg, expected, host)
            self.assertEqual((store.current(), (store.home / 'deployment.json').read_bytes(), scenario.running, store.pending()), (old, receipt, True, []))
        store, pkg, expected, new, scenario, host = self.setup_upgrade(fail_start=1, migrate_on_start=True)
        with self.assertRaisesRegex(RuntimeError, '人工恢复'):
            execute(store, MYSQL, 'UPGRADE', pkg, expected, host)
        self.assertEqual((scenario.running, store.current(), store.receipt()['status'], store.pending()[0].state), (False, new, 'RECOVERY_REQUIRED', 'RECOVERY_REQUIRED'))
        self.assertNotEqual(store.pending()[0].schemaAfter, store.pending()[0].schemaBefore)
        with self.assertRaisesRegex(ValueError, 'recover'):
            execute(store, MYSQL, 'ROLLBACK', host_type=host)
        with self.assertRaisesRegex(RuntimeError, '无法自动恢复'):
            recover(store, MYSQL, host)
        for kw in (dict(fail_start=2), dict(fail_start=1, fail_history_after_start=True)):
            store, pkg, expected, _, scenario, host = self.setup_upgrade(**kw)
            with self.assertRaisesRegex(RuntimeError, '人工恢复'):
                execute(store, MYSQL, 'UPGRADE', pkg, expected, host)
            self.assertEqual((scenario.running, store.pending()[0].state), (False, 'RECOVERY_REQUIRED'))
        store, pkg, expected, _, scenario, host = self.setup_upgrade()
        op = execute(store, MYSQL, 'UPGRADE', pkg, expected, host)
        old = op.fromRelease
        op.state = 'BACKED_UP'
        store.persist(op)
        self.assertEqual((recover(store, MYSQL, host).state, store.current(), scenario.running), ('ROLLED_BACK', old, True))
        store, pkg, expected, _, _, host = self.setup_upgrade()
        op = execute(store, MYSQL, 'UPGRADE', pkg, expected, host)
        old = op.fromRelease
        store.switch(old)
        (store.home / 'deployment.json').write_bytes((store.operations / op.operationId / 'deployment.before.json').read_bytes())
        op.state, op.schemaBefore, op.schemaAfter = 'STOPPED', None, None
        store.persist(op)
        self.assertEqual((recover(store, MYSQL, host).state, store.current()), ('ROLLED_BACK', old))

    def test_recovery_refuses_unrelated_receipt_before_stopping_anything(self) -> None:
        store, pkg, expected, _, scenario, host = self.setup_upgrade()
        op = execute(store, MYSQL, 'UPGRADE', pkg, expected, host)
        op.state = 'BACKED_UP'
        store.persist(op)
        receipt = store.receipt()
        receipt['operationId'] = 'd' * 32
        save(store.home / 'deployment.json', receipt, 0o644)
        before = scenario.stops
        with self.assertRaisesRegex(ValueError, '不属于待恢复操作'):
            recover(store, MYSQL, host)
        self.assertEqual(scenario.stops, before)
        self.assertTrue(scenario.running)

    def test_prechecks_locking_and_state_validation(self) -> None:
        store, pkg, expected, _, scenario, host = self.setup_upgrade()
        with self.assertRaises(ValueError):
            execute(store, MYSQL, 'UPGRADE', pkg, '0' * 64, host)
        self.assertEqual(scenario.stops, 0)
        op = execute(store, MYSQL, 'UPGRADE', pkg, expected, host)
        stops = scenario.stops
        with self.assertRaisesRegex(ValueError, '已使用'):
            execute(store, MYSQL, 'UPGRADE', pkg, expected, host)
        self.assertEqual(scenario.stops, stops)
        record = store.operations / op.operationId / 'operation.json'
        save(record, {**read_json(record), 'version': 1})
        with self.assertRaises(ValueError):
            store.pending()
        (store.home / 'current').unlink()
        (store.home / 'current').symlink_to(self.root)
        with self.assertRaises(ValueError):
            store.current()
        s2 = installation(self.temp_root())
        old = s2.current()
        other = installed(s2.home / 'releases/older', migration='other schema')
        (s2.home / 'releases/older').rename(s2.home / 'releases' / other.release)
        save(s2.home / 'deployment.json', {**s2.receipt(), 'previous': other.release})
        sc2 = Scenario()
        with self.assertRaisesRegex(ValueError, '数据库迁移不同'):
            execute(s2, MYSQL, 'ROLLBACK', host_type=fake_host(sc2))
        self.assertEqual((sc2.stops, s2.current()), (0, old))
        with s2.lock(), self.assertRaisesRegex(RuntimeError, '正在执行'):
            with s2.lock():
                self.fail('second lock was acquired')


if __name__ == '__main__':
    unittest.main()
