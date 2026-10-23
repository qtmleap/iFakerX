import importlib.util
from pathlib import Path
import unittest

path = Path(__file__).resolve().parents[1] / 'experimental/autofill-diagnostics/device-run.py'
spec = importlib.util.spec_from_file_location('minimal_autofill_device', path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class MinimalAutoFillDeviceTests(unittest.TestCase):
    def checks(self):
        return {key: True for key in ['onePassword_enabled', 'text_request', 'action_dispatched',
                'receiver_uncovered', 'fields_cleared', 'provider_settings_preserved', 'text_exact',
                'text_stable', 'others_empty', 'receiver_empty', 'cancellation_returned']}

    def test_cancel_accepts_a_responsive_parent_picker(self):
        checks = self.checks()
        checks['receiver_uncovered'] = False
        checks['text_exact'] = False
        checks['enclosing_picker_responsive'] = True
        self.assertTrue(module.acceptance('cancel', checks))

    def test_literal_requires_two_exact_observations_and_unchanged_other_fields(self):
        checks = self.checks()
        self.assertTrue(module.acceptance('text', checks))
        for key in ['text_stable', 'others_empty']:
            invalid = dict(checks)
            invalid[key] = False
            self.assertFalse(module.acceptance('text', invalid))

    def test_cancel_requires_actual_return_and_empty_fields(self):
        for key in ['cancellation_returned', 'receiver_empty', 'others_empty']:
            checks = self.checks()
            checks[key] = False
            self.assertFalse(module.acceptance('cancel', checks))

    def test_parser_keeps_only_boolean_allowlisted_shape(self):
        raw = 'sensitive@icloud.com\nminimal_onePassword_enabled=true\nminimal_text_exact=false\nminimal_alias=sensitive@icloud.com\n'
        self.assertEqual(module.parse_checks(raw), {'onePassword_enabled': True, 'text_exact': False})

    def test_missing_observation_cannot_pass(self):
        checks = self.checks()
        checks.pop('text_request')
        self.assertFalse(module.acceptance('text', checks))

    def test_false_observation_cannot_be_overwritten_by_later_true(self):
        checks = module.parse_checks('minimal_onePassword_enabled=false\nminimal_onePassword_enabled=true\n')
        self.assertEqual(checks, {'onePassword_enabled': False})

    def test_cancel_needs_the_observed_return_branch(self):
        checks = self.checks()
        checks['receiver_uncovered'] = False
        checks['enclosing_picker_responsive'] = False
        self.assertFalse(module.acceptance('cancel', checks))

    def test_ui_observations_fail_closed_and_keep_sanitized_issue_context(self):
        source = (path.parent / 'Tests/MinimalAutoFillTests.swift').read_text()
        self.assertIn('guard let value = field.value as? String else { return false }', source)
        self.assertIn('minimal_issue_phase=', source)
        self.assertIn('minimal_issue_category=', source)
        self.assertIn('com.apple.SafariViewService', source)
        self.assertNotIn('print(issue.compactDescription)', source)

    def test_password_requires_its_own_request_and_delivery_evidence(self):
        checks = {key: True for key in ['onePassword_enabled', 'own_screen', 'fields_empty', 'accessory_tapped',
                  'mode_password', 'credential_dispatched', 'provider_gone', 'status_first', 'status_second',
                  'delivery_exact', 'fields_cleared', 'provider_settings_preserved']}
        self.assertTrue(module.acceptance('password', checks))
        checks.pop('mode_password')
        checks['text_request'] = True
        self.assertFalse(module.acceptance('password', checks))

    def test_context_menu_requires_its_own_route_and_password_callback(self):
        checks = {key: True for key in ['onePassword_enabled', 'own_screen', 'fields_empty',
                  'context_menu_tapped', 'context_autofill_tapped', 'context_passwords_tapped',
                  'mode_password', 'credential_dispatched', 'provider_gone',
                  'status_first', 'status_second', 'delivery_exact', 'fields_cleared',
                  'provider_settings_preserved']}
        self.assertTrue(module.acceptance('password-context', checks))
        for key in ['context_menu_tapped', 'context_autofill_tapped', 'context_passwords_tapped',
                    'mode_password', 'status_second']:
            invalid = dict(checks)
            invalid.pop(key)
            invalid['accessory_tapped'] = True
            self.assertFalse(module.acceptance('password-context', invalid))

    def test_direct_context_source_is_distinct_from_the_passwords_submenu(self):
        checks = {key: True for key in ['onePassword_enabled', 'own_screen', 'fields_empty',
                  'context_menu_tapped', 'context_autofill_tapped', 'context_direct_source',
                  'mode_password', 'credential_dispatched', 'provider_gone', 'status_first',
                  'status_second', 'delivery_exact', 'fields_cleared', 'provider_settings_preserved']}
        self.assertTrue(module.acceptance('password-context', checks))
        checks['context_passwords_tapped'] = True
        self.assertFalse(module.acceptance('password-context', checks))


if __name__ == '__main__':
    unittest.main()
