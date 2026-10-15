#!/usr/bin/env python3
"""Offline, deterministic adaptation of expected ACL array order only."""
import argparse
import hashlib
import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
OLD = ["postgres=X/postgres", "authenticated=X/postgres", "service_role=X/postgres"]
NEW = ["postgres=X/postgres", "service_role=X/postgres", "authenticated=X/postgres"]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def derive(source, signature):
    changes = []
    patterns = [(r"'((?:[^']|'')*)'::jsonb", True),
                (r"\$details_envelope\$([\s\S]*?)\$details_envelope\$", False)]
    for pattern, single_quote in patterns:
        for match in re.finditer(pattern, source):
            try:
                value = json.loads(match.group(1).replace("''", "'") if single_quote else match.group(1))
            except ValueError:
                continue
            if not isinstance(value, list):
                continue
            targets = [(n, x) for n, x in enumerate(value)
                       if isinstance(x, dict) and x.get("signature") == signature]
            if not targets:
                continue
            assert len(targets) == 1
            n, item = targets[0]
            assert item["acl"] == OLD, "Unexpected source ACL; never normalize unknown metadata"
            assert sorted(OLD) == sorted(NEW), "Privilege set must remain identical"
            item["acl"] = NEW
            replacement = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
            if single_quote:
                replacement = replacement.replace("'", "''")
            changes.append((match.start(1), match.end(1), replacement,
                            {"line": source.count("\n", 0, match.start(1)) + 1,
                             "signature": signature, "path": [n, "acl"],
                             "before": OLD, "after": NEW, "samePrivilegeSet": True}))
    assert changes, "No expected envelope snapshot found"
    result = source
    for start, end, replacement, _ in sorted(changes, reverse=True):
        result = result[:start] + replacement + result[end:]
    # The unchanged spans include every CREATE/REVOKE/GRANT, body, guard and policy.
    return result, [item[3] for item in sorted(changes)]


def verify_pair(entry, artifact=None):
    source = (REPO / entry["sourcePath"]).read_text()
    assert sha(source.encode()) == entry["sourceSha256"], "Approved predecessor source drift"
    expected, changes = derive(source, entry["differences"][0]["signature"])
    if artifact is None:
        artifact = (REPO / entry["artifactPath"]).read_text()
    assert artifact == expected, "Difference outside the exact expected-envelope ACL array order"
    assert sha(artifact.encode()) == entry["artifactSha256"], "Artifact hash drift"
    assert changes == entry["differences"], "Diff manifest drift"
    assert len(source.encode()) == entry["sourceBytes"]
    assert len(artifact.encode()) == entry["artifactBytes"]
    return expected


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--build", action="store_true")
    args = parser.parse_args()
    manifest = json.loads((HERE / "manifest.json").read_text())
    assert len(manifest["entries"]) == 6
    for entry in manifest["entries"]:
        source = (REPO / entry["sourcePath"]).read_text()
        expected, _ = derive(source, entry["differences"][0]["signature"])
        if args.build:
            assert sha(expected.encode()) == entry["artifactSha256"]
            (REPO / entry["artifactPath"]).write_text(expected)
        verify_pair(entry)
    original = (HERE.parent / "sequence-22.json").read_bytes()
    assert sha(original) == "aca90a12d82358b6fdcf774895e5ade0d77185e438a4d332d8b3e8e461b4d273"
    base = json.loads(original)
    sequence = json.loads((HERE / "sequence-22-v2.json").read_text())
    assert sequence["sequence"][:16] == base["sequence"][:16], "Already applied provenance changed"
    mapping = {x["sourcePath"]: x for x in manifest["entries"]}
    for previous, current in zip(base["sequence"], sequence["sequence"]):
        expected = dict(previous)
        for path_key, sha_key in [("applyPath", "applySha256"), ("rollbackPath", "rollbackSha256")]:
            if previous[path_key] in mapping:
                replacement = mapping[previous[path_key]]
                expected[path_key] = replacement["artifactPath"]
                expected[sha_key] = replacement["artifactSha256"]
        assert current == expected, "Unexpected sequence change"
    print(json.dumps({"passed": True, "files": 6,
                      "onlyExpectedAclArrayOrderLeaves": sum(len(e["differences"]) for e in manifest["entries"]),
                      "samePrivilegeSets": True, "bodiesRevokeGrantAndGuardsByteIdentical": True,
                      "first16EntriesUnchanged": True, "remoteMutation": False}))


if __name__ == "__main__":
    main()
