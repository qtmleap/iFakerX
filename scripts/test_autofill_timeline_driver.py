import importlib.util
import copy
from pathlib import Path
import unittest

path = Path(__file__).resolve().parents[1] / 'experimental/autofill-diagnostics/timeline-policy.py'


class TimelineDriverTests(unittest.TestCase):
    def module(self):
        self.assertTrue(path.exists(), 'timeline evidence validator is missing')
        spec = importlib.util.spec_from_file_location('timeline_policy', path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    def test_xctest_exit_without_recipient_delivery_is_not_success(self):
        module = self.module()
        self.assertFalse(module.acceptance(0, {}, [], []))

    def test_invalid_or_private_timeline_metadata_is_rejected(self):
        module = self.module()
        for value in [None, {}, {'schema': 1, 'email': 'private@example.invalid'}]:
            self.assertFalse(module.valid_document(value))

    def test_boolean_parser_preserves_a_negative_observation(self):
        module = self.module()
        checks = module.parse_checks('timeline_text_exact=false\ntimeline_text_exact=true\n')
        self.assertIs(checks['text_exact'], False)

    def test_capture_gate_rejects_unchanged_pre_action_snapshots(self):
        module = self.module()
        self.assertFalse(module.capture_ready({}, {}))

    def delivery(self):
        module = self.module()
        first = {'provider': self.document('provider', 29), 'receiver': self.document('receiver', 13)}
        first['provider']['seq'] = first['provider']['flushedSeq'] = 2
        first['provider']['events'] = [
            {'seq': 1, 't': 80.0, 'main': True, 'phase': 'prepareTextEnter', 'flags': {}},
            {'seq': 2, 't': 81.0, 'main': True, 'phase': 'prepareTextExit', 'flags': {}}]
        flags = {'nameFilled': False, 'addressFilled': False, 'emailFilled': False, 'nameIsLiteral': False}
        first['receiver']['seq'] = first['receiver']['flushedSeq'] = 1
        first['receiver']['events'] = [{'seq': 1, 't': 82.0, 'main': True, 'phase': 'receiverState', 'flags': flags}]
        for item in first.values():
            item['uptime'] = 90.0
        after = copy.deepcopy(first)
        for item in after.values():
            item.update(uptime=100.0, heartbeats=5, mainAcks=5, lastMainAckUptime=99.0)
        after['provider']['seq'] = after['provider']['flushedSeq'] = 4
        after['provider']['events'] += [
            {'seq': 3, 't': 92.0, 'main': True, 'phase': 'completeTextEnter', 'flags': {}},
            {'seq': 4, 't': 93.0, 'main': True, 'phase': 'completeTextReturn', 'flags': {}}]
        after['receiver']['seq'] = after['receiver']['flushedSeq'] = 2
        after['receiver']['events'] += [{'seq': 2, 't': 94.0, 'main': True, 'phase': 'receiverState',
                                        'flags': {**flags, 'nameFilled': True, 'nameIsLiteral': True}}]
        return module, first, after, {key: True for key in module.CHECKS}

    def test_dispatch_requires_current_poll_documents_from_both_roles(self):
        module, first, after, _ = self.delivery()
        self.assertFalse(module.dispatch_ready(first, after, {'provider'}))
        self.assertTrue(module.dispatch_ready(first, after, {'provider', 'receiver'}))
        self.assertFalse(module.dispatch_ready(after, after, {'provider', 'receiver'}))

    def test_acceptance_is_bound_to_capture_gate_and_post_action_completion(self):
        module, first, after, checks = self.delivery()
        arguments = (0, checks, [after['provider']], [after['receiver']], first)
        self.assertTrue(module.acceptance(*arguments, captured=True))
        self.assertFalse(module.acceptance(*arguments, captured=False))
        first['provider'] = copy.deepcopy(after['provider'])
        self.assertFalse(module.acceptance(*arguments, captured=True))

    def test_main_responsive_classification_rejects_a_stale_receiver(self):
        module = self.module()
        item = self.document('provider', 29)
        item['seq'] = 2
        item['events'] = [{'seq': 1, 't': 99.0, 'main': True, 'phase': 'completeTextEnter', 'flags': {}},
                          {'seq': 2, 't': 100.0, 'main': True, 'phase': 'completeTextReturn', 'flags': {}}]
        receiver = self.document('receiver', 13)
        receiver['uptime'] = 90.0
        receiver['mainAcks'] = 50
        receiver['heartbeats'] = 50
        self.assertNotEqual(module.classify([item], [receiver]), 'completionReturnedRecipientEmptyMainResponsive')

    def document(self, role, build):
        return {'schema': 1, 'session': '14755c70-4cd8-4df7-8dcc-c1e5cdd02661', 'pid': 123,
                'build': build, 'role': role, 'uptime': 100.0, 'seq': 0, 'flushedSeq': 0,
                'heartbeats': 0, 'mainAcks': 0, 'mainBlockedMs': 0, 'maxMainBlockedMs': 0,
                'writeOK': 1, 'writeFailed': 0, 'ingressDropped': 0, 'ringOverwritten': 0, 'events': [],
                'lastMainAckUptime': 0.0}

    def test_ui_test_rethrows_after_preserving_diagnostic_evidence(self):
        source = (path.parent / 'Tests/TimelineDeliveryTests.swift').read_text()
        self.assertIn('if let failure { throw failure }', source)
        self.assertIn('waitForGate("captured"', source)
        self.assertLess(source.index('waitForGate("captured"'), source.index('phase = "cleanup"'))
        self.assertNotIn('print(issue.compactDescription)', source)


if __name__ == '__main__':
    unittest.main()
