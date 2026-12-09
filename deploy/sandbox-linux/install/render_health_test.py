"""渲染配置、健康探针与基础运维边界测试。"""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import health
import layout
import manage
import node
from render import render

TOOLCHAINS = {'cpp': 'a' * 64, 'c': 'b' * 64}


class ReadinessAndDeploymentTests(unittest.TestCase):
    def check_health(self, status: int, body: dict[str, str]) -> bool:
        resp = MagicMock(status=status)
        resp.read.return_value = json.dumps(body).encode()
        with patch.object(health.http.client, 'HTTPConnection', return_value=MagicMock(getresponse=MagicMock(return_value=resp))):
            return health.ready('judge')

    def test_health_identity_unknown_target_and_wait_loop(self) -> None:
        self.assertEqual((self.check_health(200, {'name': 'cherry-oj-judge'}), self.check_health(200, {'name': 'cherry-oj-sandbox'}), self.check_health(503, {'name': 'cherry-oj-judge'})), (True, False, False))
        for target in ('sandbox', 'isolator'):
            with patch.object(health.sys, 'argv', ['health.py', target]), self.assertRaises(ValueError):
                health.main()
        with self.assertRaises(ValueError):
            health.ready('sandbox')
        with patch.object(health.sys, 'argv', ['health.py', 'judge']), patch.object(health, 'ready', return_value=False), \
                patch.object(health.subprocess, 'run', return_value=MagicMock(stdout='failed\n')), patch.object(health.time, 'sleep') as sleep, self.assertRaisesRegex(RuntimeError, 'exited'):
            health.main()
        sleep.assert_not_called()
        answers = iter([False, False, True])
        with patch.object(health.sys, 'argv', ['health.py', 'judge']), patch.object(health, 'ready', side_effect=lambda _m: next(answers)), \
                patch.object(health.subprocess, 'run', return_value=MagicMock(stdout='active\n')), patch.object(health.time, 'sleep'):
            health.main()

    def test_render_plan_parallelism_and_rejections(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            render(root := Path(temp) / 'review', 'test-release', 'cherry-linux-1', 'http://127.0.0.1:18084', 'http://127.0.0.1:15051', TOOLCHAINS, parallelism=3)
            plan, judge, start, manifest = (json.loads((root / n).read_text()) for n in ('plan.json', 'judge.json', 'judge-start.json', 'deployment.template.json'))
            ex = dict(line.split('=', 1) for line in (root / 'executor.conf').read_text().splitlines())
            unit = (root / 'cherry-sandbox-judge.service').read_text()
            self.assertEqual((plan['parallelism'], int(ex['box_count']), judge['execution']['parallelism'], len(plan['accounts']), plan['startAutomatically'], plan['reboot']), (3, 3, 3, 7, False, False))
            self.assertEqual((int(ex['service_uid']), plan['accounts']['cherry-payload-2'], plan['accounts']['cherry-init-2']),
                             (plan['accounts']['cherry-judge'], int(ex['payload_uid']) + 2, int(ex['init_uid']) + 2))
            self.assertEqual((set(start), [t['language'] for t in start['toolchains']], judge['execution']['probeToolchain'], start['group'] + '/jobs', ex['toolchains'], start['command'][-1]),
                             ({'group', 'toolchains', 'command'}, ['c', 'cpp'], 'c', ex['cgroup'], str(layout.STATE / 'current' / 'toolchains'), str(layout.ETC / 'judge.json')))
            self.assertEqual((len(manifest['files']), 'limits' in manifest, 'judgeConfig' in manifest['files']), (10, False, False))
            self.assertTrue(all(x in unit for x in ('User=cherry-judge', 'Group=cherry-judge', 'Delegate=cpu memory pids')) and 'REPLACE_FROM_PRIVATE_TOKEN_FILE' in (root / 'judge.json').read_text())
            self.assertTrue(all(x + '=' not in unit for x in ('NoNewPrivileges', 'RestrictSUIDSGID', 'ProtectControlGroups', 'RestrictNamespaces')))
            for rel, url, tc, par in (('../escape', 'http://127.0.0.1:18084', TOOLCHAINS, 2), ('v1', 'http://example.com:8084', TOOLCHAINS, 2), ('v1', 'http://127.0.0.1:18084', {}, 2),
                                      ('v1', 'http://127.0.0.1:18084', {'Cpp': 'a' * 64}, 2), ('v1', 'http://127.0.0.1:18084', {'cpp': 'short'}, 2),
                                      ('v1', 'http://127.0.0.1:18084', TOOLCHAINS, 0), ('v1', 'http://127.0.0.1:18084', TOOLCHAINS, 257), ('v1', 'http://127.0.0.1:18084', TOOLCHAINS, True)):
                with self.assertRaises(ValueError):
                    render(Path(temp) / 'bad', rel, 'node-1', url, 'http://127.0.0.1:15051', tc, parallelism=par)
            with self.assertRaises(FileExistsError):
                render(Path(temp), 'v1', 'node-1', 'http://127.0.0.1:18084', 'http://127.0.0.1:15051', TOOLCHAINS)
        values = list(layout.accounts(layout.MAX_PARALLELISM).values())
        self.assertTrue(len(set(values)) == 1 + 2 * layout.MAX_PARALLELISM and layout.PAYLOAD_UID + layout.MAX_PARALLELISM <= layout.INIT_UID)

    def test_operations_slice_conflict_and_uninstall(self) -> None:
        with patch.object(node, 'require_owned_installation', side_effect=ValueError('modified')), patch.object(node, 'run') as cmd:
            for action in ('start', 'stop', 'uninstall'):
                with self.assertRaises(ValueError):
                    manage.operate(action)
            cmd.assert_not_called()
        commands: list[tuple[str, ...]] = []
        with patch.object(node, 'require_owned_installation', return_value={'status': 'installed'}), \
                patch.object(node, 'run', side_effect=lambda *a: (_ for _ in ()).throw(OSError('fail')) if (commands.append(a) or a[1] == 'start') else ''), self.assertRaises(OSError):
            manage.operate('start')
        self.assertEqual(commands[-1], ('systemctl', 'stop', *reversed(layout.UNITS[1:])))
        facts = dict(LoadState='loaded', ActiveState='inactive', Transient='no', FragmentPath='', DropInPaths='', ControlGroup='')
        self.assertTrue(not node.unit_conflicts('cherry-sandbox.slice', facts) and node.unit_conflicts('cherry-sandbox-judge.service', facts))
        for k, v in (('FragmentPath', '/etc/unit'), ('DropInPaths', '/etc/override'), ('ControlGroup', '/live'), ('ActiveState', 'active'), ('Transient', 'yes')):
            self.assertTrue(node.unit_conflicts('cherry-sandbox.slice', {**facts, k: v}))
        with tempfile.TemporaryDirectory() as temp:
            root, cmds = Path(temp), []
            for unit in layout.UNITS:
                (root / unit).touch()
            with patch.object(layout, 'SYSTEMD', root), patch.object(node, 'require_owned_installation', return_value={'status': 'stopped'}), \
                    patch.object(node, 'write_receipt') as receipt, patch.object(node, 'backup_units'), patch.object(node, 'run', side_effect=lambda *a: cmds.append(a)):
                manage.operate('uninstall')
            self.assertTrue(not any(root.iterdir()) and receipt.call_args.args[0]['status'] == 'uninstalled' and all(c[0] == 'systemctl' for c in cmds))


if __name__ == '__main__':
    unittest.main()
