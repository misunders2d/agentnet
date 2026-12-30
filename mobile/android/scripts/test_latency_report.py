import io
import unittest
from subprocess import CompletedProcess
from unittest.mock import patch

from latency_report import collect


class LatencyReportTest(unittest.TestCase):
    def read(self, *results):
        with patch("latency_report.time.sleep"), patch("latency_report.subprocess.run") as run:
            run.side_effect = [CompletedProcess([], code, data) for code, data in results]
            with patch("sys.stdout", new_callable=io.StringIO) as output, patch("sys.stderr"):
                try:
                    collect("emulator-5554", "result.json", "actions")
                finally:
                    self.assertEqual(run.call_count, len(results))
                    for call in run.call_args_list:
                        self.assertEqual(call.args[0], ["adb", "-s", "emulator-5554", "shell", "cat", "result.json"])
            return output.getvalue()

    def test_disconnect_then_truncated_then_complete(self):
        data = self.read((1, b""), (0, b'{"suite":'), (0, b'{"suite":"actions","ok":true}'))
        self.assertEqual(data, 'LATENCY_JSON={"suite":"actions","ok":true}\n')

    def test_missing_report_fails(self):
        with self.assertRaises(SystemExit):
            self.read(*[(1, b"")] * 3)

    def test_never_retry_failed_or_wrong_workload(self):
        for data in (b'{"suite":"actions","ok":false}', b'{"suite":"history","ok":true}'):
            with self.subTest(data=data), self.assertRaises(SystemExit):
                self.read((0, data))
