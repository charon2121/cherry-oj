"""节点升级、回滚、清理与卸载恢复测试。"""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import layout
import manage
import node
from render import render, render_from_config

ACCOUNTS, TOKEN = layout.accounts(2), 'control-token-0123456789'


class NodeTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.root = Path(self.stack.enter_context(tempfile.TemporaryDirectory()))
        self.state, self.etc, self.units = self.root / 'state', self.root / 'state/etc', self.root / 'systemd'
        for p in (self.state, self.etc, self.units, self.state / 'releases'):
            p.mkdir()
        self.receipt_path, self.commands = self.state / 'installation.json', []
        for k, v in (('STATE', self.state), ('ETC', self.etc), ('SYSTEMD', self.units), ('RECEIPT', self.receipt_path), ('GROUP', str(self.root / 'cgroup'))):
            self.stack.enter_context(patch.object(layout, k, v))
        self.stack.enter_context(patch.object(node, 'require_root_protected_path'))
        self.stack.enter_context(patch.object(node, 'run', side_effect=self.command))

    def command(self, *args: str) -> str:
        self.commands.append(args)
        return 'LoadState=not-found\nActiveState=inactive\nDropInPaths=\n' if args[:2] == ('systemctl', 'show') and 'LoadState' in args else ''

    def receipt(self) -> dict:
        return json.loads(self.receipt_path.read_text())


class RestoreTests(NodeTestCase):
    def test_restore_refusals_rollback_and_success(self) -> None:
        acc = self.stack.enter_context(patch.object(manage.pwd, 'getpwnam', side_effect=lambda n: SimpleNamespace(pw_uid=ACCOUNTS[n], pw_gid=ACCOUNTS[n])))
        self.stack.enter_context(patch.object(manage.grp, 'getgrnam', side_effect=lambda n: SimpleNamespace(gr_gid=ACCOUNTS[n])))
        (retained := self.state / 'data').write_text('retained user data')
        records = {str(retained): node.digest(retained)}
        for name in layout.UNITS:
            (path := self.units / name).write_text('original unit ' + name)
            records[str(path)] = node.digest(path)
        orig = dict(version=1, status='stopped', files=records, accounts={n: {'uid': uid} for n, uid in ACCOUNTS.items()})
        layout.write_json(self.receipt_path, orig)
        node.backup_units(orig)
        for name in layout.UNITS:
            (self.units / name).unlink()
        layout.write_json(self.receipt_path, {**orig, 'status': 'uninstalled'})
        (foreign := self.units / layout.UNITS[-1]).write_text('foreign unit')
        with self.assertRaises(ValueError):
            manage.restore_uninstalled_units()
        self.assertEqual((foreign.read_text(), list(self.units.iterdir())), ('foreign unit', [foreign]))
        foreign.unlink()
        acc.side_effect = lambda _n: SimpleNamespace(pw_uid=123, pw_gid=123)
        with self.assertRaises(ValueError):
            manage.restore_uninstalled_units()
        acc.side_effect = lambda n: SimpleNamespace(pw_uid=ACCOUNTS[n], pw_gid=ACCOUNTS[n])
        with patch.object(node, 'run', side_effect=lambda *a: (_ for _ in ()).throw(OSError('invalid')) if a[0] == 'systemd-analyze' else self.command(*a)), self.assertRaises(OSError):
            manage.restore_uninstalled_units()
        self.assertTrue(not any(self.units.iterdir()) and (self.state / 'data').exists())
        backup = self.state / 'unit-backup' / layout.UNITS[-1]
        saved = backup.read_text()
        backup.write_text('changed')
        with self.assertRaises(ValueError):
            manage.restore_uninstalled_units()
        backup.write_text(saved)
        manage.restore_uninstalled_units()
        self.assertTrue(all(node.digest(self.units / n) == orig['files'][str(self.units / n)] for n in layout.UNITS))
        self.assertTrue((self.state / 'data').read_text() == 'retained user data' and self.receipt()['status'] == 'installed' and not any('start' in c or 'enable' in c for c in self.commands))
        with self.assertRaises(ValueError):
            manage.restore_uninstalled_units()


class UpgradeTests(NodeTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.fail_start: set[str] = set()
        self.stack.enter_context(patch.object(node, 'check_executor'))
        self.stack.enter_context(patch.object(node.os, 'chown'))
        self.stack.enter_context(patch.object(node, 'write_deployment', side_effect=lambda rev: (self.etc / 'deployment.json').write_text(json.dumps({'review': rev.name}))))
        review, source = self.release('v1')
        receipt = dict(version=1, status='running', release='v1', previous=None, releases=['v1'], accounts={n: {'uid': uid} for n, uid in node.read_plan(review)['accounts'].items()}, files={}, enabled=False)
        node.place_release(source, 'v1')
        (self.state / 'current').symlink_to('releases/v1')
        for unit in layout.UNITS:
            node.copy_recorded(review / unit, self.units / unit, 0o644, receipt)
        node.write_config(review, TOKEN, receipt)
        node.save_operations(receipt)
        node.save_review(review, 'v1', receipt)
        layout.write_json(self.receipt_path, receipt, 0o600)

    def command(self, *args: str) -> str:
        self.commands.append(args)
        if args[:2] == ('systemctl', 'start') and self.current() in self.fail_start:
            raise OSError('judge failed to start')
        return ''

    def current(self) -> str:
        return os.readlink(self.state / 'current').split('/')[-1]

    def release(self, name: str, language: str = 'cpp') -> tuple[Path, Path]:
        source = self.root / ('source-' + name)
        for b in ('bin/judge', 'libexec/sandbox'):
            (source / b).parent.mkdir(parents=True, exist_ok=True)
            (source / b).write_bytes(b'\x7fELF\x02\x01' + b'\0' * 12 + b'\x3e\x00' + name.encode())
        tc = source / 'toolchains' / language
        (tc / 'rootfs').mkdir(parents=True)
        (tc / 'manifest.json').write_text(json.dumps({'release': name}))
        (tc / 'packages.lock.json').write_text('{}')
        render(review := self.root / ('review-' + name), name, 'node-1', 'http://127.0.0.1:18084', 'http://127.0.0.1:15051', {language: hashlib.sha256((tc / 'manifest.json').read_bytes()).hexdigest()}, parallelism=2)
        return review, source

    def test_upgrade_rollback_prune_stopped_and_standalone_scripts(self) -> None:
        with self.assertRaisesRegex(ValueError, 'no previous release'):
            manage.rollback()
        ops, receipt = self.state / 'operations', self.receipt()
        for mod in ('node.py', 'verify.py'):
            (ops / mod).unlink()
            del receipt['files'][str(ops / mod)]
        node.write_receipt(receipt)
        manage.upgrade(*self.release('v2', language='c'))
        r, judge = self.receipt(), json.loads((self.etc / 'judge.json').read_text())
        self.assertEqual((self.current(), r['release'], r['previous'], r['status'], r['releases'], judge['judge']['node']['controlToken'], judge['execution']['probeToolchain']), ('v2', 'v2', 'v1', 'running', ['v1', 'v2'], TOKEN, 'c'))
        stop = self.commands.index(('systemctl', 'stop', *reversed(layout.UNITS[1:])))
        self.assertTrue('/releases/v2/toolchains/c/' in (self.etc / 'judge-start.json').read_text() and self.commands[stop + 1][:2] == ('systemctl', 'start') and all(r['files'][str(ops / n)] == node.digest(ops / n) for n in node.OPERATION_SCRIPTS))
        for script, expected in (('manage.py', ('rollback', 'restore')), ('verify.py', ('native', 'capabilities'))):
            out = subprocess.run([sys.executable, '-EsB', str(ops / script), '--help'], cwd=self.root, capture_output=True, text=True, check=True, timeout=10).stdout
            self.assertTrue(all(tok in out for tok in expected))
        manage.rollback()
        self.assertEqual((self.current(), self.receipt()['previous']), ('v1', 'v2'))
        manage.rollback()
        manage.upgrade(*self.release('v3'))
        manage.prune()
        r = self.receipt()
        self.assertEqual((r['releases'], sorted(p.name for p in (self.state / 'releases').iterdir()), sorted(p.name for p in node.reviews_directory().iterdir())), (['v2', 'v3'], ['v2', 'v3'], ['v2', 'v3']))
        self.assertFalse(any('/reviews/v1/' in path for path in r['files']))
        node.require_owned_installation()
        layout.write_json(self.receipt_path, {**r, 'status': 'stopped'}, 0o600)
        self.commands.clear()
        manage.upgrade(*self.release('v4'))
        self.assertTrue(self.receipt()['status'] == 'stopped' and not any(c[:2] == ('systemctl', 'start') for c in self.commands))

    def test_upgrade_and_rollback_only_need_review_materials_and_installed_token(self) -> None:
        previous = (self.etc / 'judge.json').read_bytes()
        review, source = self.release('v2')
        config = self.root / 'runtime.json'
        config.write_text(json.dumps({
            'version': 1, 'server': {}, 'judge': {'parallelism': 2, 'queueSize': 7, 'heartbeatInterval': '6s'},
            'nodes': {'node-1': {'controlUrl': 'http://127.0.0.1:18084', 'advertiseUrl': 'http://127.0.0.1:15051'}},
        }))
        rendered = self.root / 'from-config'
        render_from_config(config, rendered, 'v2', 'node-1', node.read_plan(review)['toolchains'])
        config.unlink()
        manage.upgrade(rendered, source)
        judge = json.loads((self.etc / 'judge.json').read_text())
        self.assertEqual(judge['execution']['queueSize'], 7)
        self.assertEqual(judge['judge']['node']['heartbeatInterval'], '6s')
        self.assertEqual(judge['judge']['node']['controlToken'], TOKEN)
        node.require_owned_installation()
        manage.rollback()
        self.assertEqual((self.etc / 'judge.json').read_bytes(), previous)
        node.require_owned_installation()

    def test_failed_start_recovery_and_refused_reinstall_changes(self) -> None:
        self.fail_start.add('v2')
        with self.assertRaisesRegex(ValueError, 'switched back to v1'):
            manage.upgrade(*self.release('v2'))
        r = self.receipt()
        self.assertTrue((self.current(), r['release'], r['status'], json.loads((self.etc / 'deployment.json').read_text())) == ('v1', 'v1', 'running', {'review': 'v1'}) and 'v2' in r['releases'])
        self.commands.clear()
        review, source = self.release('v3')
        render(self.root / 'wider', 'v4', 'node-1', 'http://127.0.0.1:18084', 'http://127.0.0.1:15051', {'cpp': 'a' * 64}, parallelism=3)
        with self.assertRaisesRegex(ValueError, 'parallelism'):
            manage.upgrade(self.root / 'wider', source)
        (review / layout.UNITS[1]).write_text('[Service]\nchanged\n')
        with self.assertRaisesRegex(ValueError, 'systemd units'):
            manage.upgrade(review, source)
        with self.assertRaisesRegex(ValueError, 'already installed'):
            manage.upgrade(self.root / 'review-v1', self.root / 'source-v1')
        self.assertEqual(self.commands, [('systemctl', 'show', u, '-p', 'DropInPaths', '--value') for _ in range(3) for u in layout.UNITS])


if __name__ == '__main__':
    unittest.main()
