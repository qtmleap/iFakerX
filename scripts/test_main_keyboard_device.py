import importlib.util
from pathlib import Path
import unittest

path = Path(__file__).resolve().parents[1] / 'experimental/keyboard-device-tests/device-run.py'
spec = importlib.util.spec_from_file_location('main_keyboard_device', path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class MainKeyboardDeviceResultTests(unittest.TestCase):
    def test_mixed_case_one_password_check_is_not_lost(self):
        checks = module.parse_checks('main_keyboard_onePassword_enabled=true\nmain_keyboard_email_exact=false\n')
        self.assertEqual(checks, {'onePassword_enabled': True, 'email_exact': False})

    def test_values_and_unrelated_output_are_not_retained(self):
        checks = module.parse_checks('private.alias@icloud.com\nmain_keyboard_alias=private.alias@icloud.com\n')
        self.assertEqual(checks, {})

    def test_missing_or_false_required_check_cannot_pass(self):
        checks = {key: True for key in module.REQUIRED_CHECKS}
        self.assertTrue(module.checks_pass(checks))
        checks.pop('onePassword_enabled')
        self.assertFalse(module.checks_pass(checks))
        checks['onePassword_enabled'] = False
        self.assertFalse(module.checks_pass(checks))


if __name__ == '__main__':
    unittest.main()
