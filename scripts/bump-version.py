#!/usr/bin/env python3
"""App version, kept in version.json and bumped only by build.yml.

  version.json   {"version": "YYYY.M.N", "build": B}
      N   builds in that month, restarts at 1 when the month changes (UTC)
      B   builds ever made: Android versionCode, iOS CFBundleVersion

  bump-version.py version.json      bump in place, print the new values as GITHUB_OUTPUT lines
  bump-version.py show version.json print the current values without changing anything
  bump-version.py --selftest
"""
import json, re, sys
from datetime import datetime, timezone
from pathlib import Path

VERSION = re.compile(r"^(\d{4})\.(\d{1,2})\.(\d+)$")


def parse(version):
    m = VERSION.match(version)
    if not m:
        sys.exit(f"version.json: version {version!r} must look like 2026.12.3")
    return tuple(int(g) for g in m.groups())


def bump(state, now):
    year, month, n = parse(state["version"])
    if (now.year, now.month) < (year, month):
        sys.exit(f"version.json: {state['version']} is ahead of the current month {now.year}.{now.month}")
    n = n + 1 if (now.year, now.month) == (year, month) else 1
    return {"version": f"{now.year}.{now.month}.{n}", "build": int(state["build"]) + 1}


def outputs(state):
    return (f"version={state['version']}\n"                        # iOS MARKETING_VERSION, tag, release
            f"build={state['build']}\n"                            # versionCode / CFBundleVersion
            f"android={state['version']}+{state['build']}\n")      # Android versionName


def selftest():
    dec = datetime(2026, 12, 14, tzinfo=timezone.utc)
    jan = datetime(2027, 1, 2, tzinfo=timezone.utc)
    assert bump({"version": "2026.12.27", "build": 27}, dec) == {"version": "2026.12.28", "build": 28}
    assert bump({"version": "2026.12.28", "build": 28}, jan) == {"version": "2027.1.1", "build": 29}
    assert bump({"version": "2026.11.5", "build": 40}, dec) == {"version": "2026.12.1", "build": 41}
    assert outputs({"version": "2027.1.1", "build": 29}) == "version=2027.1.1\nbuild=29\nandroid=2027.1.1+29\n"
    try:
        bump({"version": "2027.1.1", "build": 29}, dec)
    except SystemExit:
        pass
    else:
        raise AssertionError("a version from a later month must be rejected")
    print("selftest ok")


def main(argv):
    if argv == ["--selftest"]:
        return selftest()
    if len(argv) == 2 and argv[0] == "show":
        return sys.stdout.write(outputs(json.loads(Path(argv[1]).read_text())))
    if len(argv) != 1:
        sys.exit(__doc__)
    path = Path(argv[0])
    state = bump(json.loads(path.read_text()), datetime.now(timezone.utc))
    path.write_text(json.dumps(state, indent=2) + "\n")
    sys.stdout.write(outputs(state))


if __name__ == "__main__":
    main(sys.argv[1:])
