import importlib.util
from pathlib import Path
import unittest


MODULE = Path(__file__).resolve().parents[1] / 'experimental/autofill-diagnostics/simulator-run.py'
SPEC = importlib.util.spec_from_file_location('simulator_run', MODULE)
RUNNER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUNNER)


class SimulatorAcceptanceTests(unittest.TestCase):
    def test_missing_capability_is_not_delivery_failure(self):
        self.assertEqual(RUNNER.classify({}), 'environmentInconclusive')

    def test_missing_route_is_not_delivery_failure(self):
        checks = dict.fromkeys(RUNNER.PREREQUISITES, True)
        self.assertEqual(RUNNER.classify(checks), 'routingUnvalidated')

    def test_complete_positive_control(self):
        checks = dict.fromkeys(RUNNER.PREREQUISITES + RUNNER.ROUTING + RUNNER.DELIVERY, True)
        self.assertEqual(RUNNER.classify(checks), 'literalDelivered')

    def test_negative_after_capability(self):
        checks = dict.fromkeys(RUNNER.PREREQUISITES + RUNNER.ROUTING, True)
        self.assertEqual(RUNNER.classify(checks), 'boundedDeliveryNegative')

    def test_false_cannot_be_overwritten(self):
        self.assertFalse(RUNNER.parse_checks('simcap_enabled=false\nsimcap_enabled=true\n')['enabled'])

    def test_unknown_output_is_not_saved(self):
        self.assertEqual(RUNNER.parse_checks('password=private\nsimcap_unknown=true\n'), {})


if __name__ == '__main__':
    unittest.main()
