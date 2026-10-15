#!/usr/bin/env python3
"""Derive release-only SQL snapshots without modifying canonical migrations.

Only JSON leaves named ``acl`` may differ. The SQL outside the contracted JSON
literals is kept byte for byte; this script never connects to a database.
"""
import argparse
import copy
import hashlib
import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
FILES = [
    "20261014202005_collection_piece_status_point_read.sql",
    "20261014205220_workspace_requested_actor_point.sql",
]
LITERAL = re.compile(r"'((?:[^']|'')*)'::jsonb")
CONTRACT_KEYS = {"table", "views", "policies", "functions"}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def dump(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def differences(a, b, path=()):
    if type(a) is not type(b):
        return [(path, a, b)]
    if isinstance(a, dict):
        if set(a) != set(b):
            return [(path, a, b)]
        return [item for key in a for item in differences(a[key], b[key], path + (key,))]
    if isinstance(a, list):
        # ACL order is significant in the PostgreSQL catalog snapshot.
        if path and path[-1] == "acl":
            return [] if a == b else [(path, a, b)]
        if len(a) != len(b):
            return [(path, a, b)]
        return [item for n, (x, y) in enumerate(zip(a, b)) for item in differences(x, y, path + (n,))]
    return [] if a == b else [(path, a, b)]


def contracts(sql):
    result = []
    for match in LITERAL.finditer(sql):
        try:
            value = json.loads(match.group(1).replace("''", "'"))
        except ValueError:
            continue
        if isinstance(value, dict) and set(value) == CONTRACT_KEYS:
            result.append((match, value))
    return result


def derive(sql, evidence):
    output, changes, cursor = [], [], 0
    found = contracts(sql)
    assert found, "No exact source contract literals found"
    for index, (match, original) in enumerate(found):
        replacement = copy.deepcopy(original)
        for obj in [replacement["table"], *replacement["views"], *replacement["functions"]]:
            name = obj.get("signature", obj.get("name"))
            if name in evidence["aclByIdentity"]:
                obj["acl"] = evidence["aclByIdentity"][name]
            else:
                assert name in evidence["createdByEarlierMigrations"], name
        diffs = differences(original, replacement)
        assert diffs and all(path[-1] == "acl" for path, _, _ in diffs)
        for path, before, after in diffs:
            changes.append({"literal": index, "canonicalLine": sql.count("\n", 0, match.start()) + 1,
                            "path": list(path), "before": before, "after": after})
        output.extend([sql[cursor:match.start(1)], dump(replacement).replace("'", "''")])
        cursor = match.end(1)
    output.append(sql[cursor:])
    artifact = "".join(output)
    verify_pair(sql, artifact, changes, evidence)
    return artifact, changes


def verify_pair(canonical, artifact, expected_changes, evidence):
    old, new = contracts(canonical), contracts(artifact)
    assert len(old) == len(new)
    old_cursor = new_cursor = 0
    actual = []
    for index, ((om, ov), (nm, nv)) in enumerate(zip(old, new)):
        assert canonical[old_cursor:om.start(1)] == artifact[new_cursor:nm.start(1)], "SQL outside JSON changed"
        for path, before, after in differences(ov, nv):
            assert path[-1] == "acl", f"Non-ACL difference: {path}"
            obj = nv
            for key in path[:-1]:
                obj = obj[key]
            identity = obj.get("signature", obj.get("name"))
            assert identity in evidence["aclByIdentity"], identity
            assert after == evidence["aclByIdentity"][identity], "ACL differs from captured production"
            actual.append({"literal": index, "canonicalLine": canonical.count("\n", 0, om.start()) + 1,
                           "path": list(path), "before": before, "after": after})
        old_cursor, new_cursor = om.end(1), nm.end(1)
    assert canonical[old_cursor:] == artifact[new_cursor:], "SQL tail changed"
    assert actual == expected_changes, "Diff manifest is incomplete or changed"
    assert actual, "Artifact must be necessary"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    evidence_bytes = (HERE / "production-acl-evidence.json").read_bytes()
    evidence = json.loads(evidence_bytes)
    entries = []
    for category in ["migrations", "rollbacks"]:
        (HERE / category).mkdir(exist_ok=True)
        for name in FILES:
            source = REPO / "supabase" / category / name
            canonical_bytes = source.read_bytes()
            canonical = canonical_bytes.decode()
            artifact, changes = derive(canonical, evidence)
            target = HERE / category / name
            if args.verify:
                assert target.read_text() == artifact, f"Artifact differs: {target}"
            else:
                target.write_text(artifact)
            entries.append({"canonicalPath": str(source.relative_to(REPO)),
                            "artifactPath": str(target.relative_to(REPO)),
                            "canonicalSha256": sha(canonical_bytes),
                            "artifactSha256": sha(artifact.encode()),
                            "canonicalBytes": len(canonical_bytes), "artifactBytes": len(artifact.encode()),
                            "contractLiterals": len(contracts(canonical)), "changes": changes,
                            "outsideContractJsonByteIdentical": True,
                            "onlyAclLeavesChanged": True,
                            "functionsEnvelopesPoliciesAndQueriesByteIdentical": True})
    manifest = {"productionProject": evidence["project"], "capturedAt": evidence["capturedAt"],
                "productionAclEvidenceSha256": sha(evidence_bytes), "canonicalFilesModified": False,
                "remoteMutation": False, "privilegesChanged": False, "entries": entries}
    target = HERE / "acl-artifact-manifest.json"
    if args.verify:
        assert json.loads(target.read_text()) == manifest, "Manifest drift"
    else:
        target.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"passed": True, "mode": "verify" if args.verify else "build",
                      "files": len(entries), "aclLeafChanges": sum(len(e["changes"]) for e in entries),
                      "outsideContractJsonByteIdentical": True, "remoteMutation": False}))


if __name__ == "__main__":
    main()
