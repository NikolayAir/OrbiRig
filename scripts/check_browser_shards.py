"""Check the browser shard calls and their direct links to CI passed."""

import json
import re
import subprocess
from collections import Counter

SHARDS = {"chromium": 6, "firefox": 8, "webkit": 10}
WORKFLOW = "./.github/workflows/browser-shard.yml"


def unique_keys(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result = {}
    for key, value in pairs:
        if key in result:
            raise SystemExit(f"Duplicate workflow key: {key}")
        result[key] = value
    return result


def check(jobs: dict) -> None:
    expected = {
        f"browser-{browser}-{index}": (browser, index, total)
        for browser, total in SHARDS.items()
        for index in range(1, total + 1)
    }
    calls = {
        key for key, job in jobs.items()
        if key.startswith("browser-") or job.get("uses") == WORKFLOW
    }
    if calls != expected.keys():
        raise SystemExit(f"Missing or unexpected browser jobs: {sorted(calls ^ expected.keys())}")

    for key, identity in expected.items():
        job = jobs[key]
        inputs = job.get("with", {})
        index, total = inputs.get("shard"), inputs.get("total")
        actual = (inputs.get("browser"), index, total)
        if job.get("uses") != WORKFLOW or job.get("needs") != "compatibility-scope":
            raise SystemExit(f"{key} must call {WORKFLOW} after compatibility-scope")
        if type(index) is not int or type(total) is not int or actual != identity:
            raise SystemExit(f"{key} expected {identity}, got {actual}")

    gate = jobs["ci-passed"]
    if Counter(gate["needs"]) != Counter(jobs.keys() - {"ci-passed"}):
        raise SystemExit("CI passed must depend directly on every other job exactly once")

    # A missing line never reaches the Bash loop, even if its job failed.
    blocks = [
        step["env"]["BROWSER_RESULTS"]
        for step in gate["steps"]
        if "BROWSER_RESULTS" in step.get("env", {})
    ]
    if len(blocks) != 1:
        raise SystemExit("CI passed must define BROWSER_RESULTS in exactly one step")
    labels = []
    for line in blocks[0].splitlines():
        match = re.fullmatch(r"(\S+)\s+\$\{\{\s*needs\.([\w-]+)\.result\s*}}", line.strip())
        if not match or match[1] != match[2]:
            raise SystemExit(f"Invalid browser result mapping: {line}")
        labels.append(match[1])
    missing = Counter(calls) - Counter(labels)
    extra = Counter(labels) - Counter(calls)
    if missing or extra:
        raise SystemExit(f"BROWSER_RESULTS missing {sorted(missing)}, unexpected {sorted(extra)}")


if __name__ == "__main__":
    jobs_json = subprocess.check_output(
        ["yq", "--yaml-fix-merge-anchor-to-spec=true", "-o=json",
         "explode(.) | .jobs", ".github/workflows/ci.yml"]
    )
    check(json.loads(jobs_json, object_pairs_hook=unique_keys))
