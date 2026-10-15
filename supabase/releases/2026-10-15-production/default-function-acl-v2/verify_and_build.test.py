#!/usr/bin/env python3
import copy
import json
import sys
import unittest

sys.dont_write_bytecode = True
import verify_and_build as build


class ExactEnvelopeOrder(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.entries = json.loads((build.HERE / "manifest.json").read_text())["entries"]

    def test_all_six_files(self):
        for entry in self.entries:
            build.verify_pair(entry)

    def test_appended_sql_or_comment_rejected(self):
        for entry in self.entries:
            with self.assertRaises(AssertionError):
                build.verify_pair(entry, (build.REPO / entry["artifactPath"]).read_text() + "\n-- extra\n")

    def test_function_body_and_grant_statement_change_rejected(self):
        entry = next(e for e in self.entries if "migrations/20261014202005" in e["artifactPath"])
        source = (build.REPO / entry["artifactPath"]).read_text()
        for old, new in [("AS $guard$", "AS $guard$\n-- body drift"),
                         ("TO authenticated,service_role", "TO authenticated")]:
            changed = source.replace(old, new, 1)
            self.assertTrue(changed != source)
            with self.assertRaises(AssertionError):
                build.verify_pair(entry, changed)

    def test_added_privilege_or_grant_option_rejected(self):
        entry = self.entries[0]
        source = (build.REPO / entry["artifactPath"]).read_text()
        changed = source.replace('"postgres=X/postgres"', '"postgres=X*/postgres"', 1)
        self.assertTrue(changed != source)
        with self.assertRaises(AssertionError):
            build.verify_pair(entry, changed)

    def test_private_function_acl_change_rejected(self):
        entry = self.entries[0]
        source = (build.REPO / entry["artifactPath"]).read_text()
        changed = source.replace('"postgres=X/postgres","authenticated=X/postgres","service_role=X/postgres"',
                                 '"postgres=X/postgres","service_role=X/postgres","authenticated=X/postgres"', 1)
        self.assertTrue(changed != source)
        with self.assertRaises(AssertionError):
            build.verify_pair(entry, changed)

    def test_source_or_manifest_hash_drift_rejected(self):
        for key in ["sourceSha256", "artifactSha256"]:
            entry = copy.deepcopy(self.entries[0])
            entry[key] = "0" * 64
            with self.assertRaises(AssertionError):
                build.verify_pair(entry)

    def test_incomplete_diff_manifest_rejected(self):
        entry = copy.deepcopy(self.entries[0])
        entry["differences"] = []
        with self.assertRaises((AssertionError, IndexError)):
            build.verify_pair(entry)


if __name__ == "__main__":
    unittest.main()
