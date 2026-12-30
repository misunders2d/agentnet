"""Collect one finished emulator workload within qualify-emulator.sh's deadline."""
import json
import subprocess
import sys
import time


def collect(serial, path, suite):
    for attempt in range(3):
        if attempt:
            time.sleep(0.5)
        result = subprocess.run(["adb", "-s", serial, "shell", "cat", path], stdout=subprocess.PIPE)
        if result.returncode == 0:
            try:
                report = json.loads(result.stdout)
            except ValueError:
                pass  # The connection can drop mid-transfer.
            else:
                if not isinstance(report, dict) or report.get("suite") != suite:
                    raise SystemExit(f"Unexpected Android report for {suite}")
                print("LATENCY_JSON=" + json.dumps(report, separators=(",", ":")))
                if report.get("ok") is not True:
                    raise SystemExit(f"Android workload failed: {suite}")
                return
        print(f"Android report transfer failed for {suite} (read {attempt + 1})", file=sys.stderr)
    raise SystemExit(f"Missing complete Android report for {suite}")


if __name__ == "__main__":
    collect(*sys.argv[1:])
