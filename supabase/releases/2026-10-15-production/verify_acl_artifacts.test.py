#!/usr/bin/env python3
"""Offline adversarial verification of the release-only ACL derivation."""
import copy
import json
import sys
import unittest

sys.dont_write_bytecode = True
import build_acl_artifacts as build


class PublicationArtifacts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.evidence = json.loads((build.HERE / "production-acl-evidence.json").read_text())
        cls.manifest = json.loads((build.HERE / "acl-artifact-manifest.json").read_text())

    def test_all_four_pairs_match_only_verified_acl_leaves(self):
        for entry in self.manifest["entries"]:
            with self.subTest(file=entry["artifactPath"]):
                canonical = (build.REPO / entry["canonicalPath"]).read_text()
                artifact = (build.REPO / entry["artifactPath"]).read_text()
                self.assertEqual(build.sha(canonical.encode()), entry["canonicalSha256"])
                self.assertEqual(build.sha(artifact.encode()), entry["artifactSha256"])
                build.verify_pair(canonical, artifact, entry["changes"], self.evidence)

    def test_body_change_is_rejected(self):
        entry = self.manifest["entries"][0]
        canonical = (build.REPO / entry["canonicalPath"]).read_text()
        original = (build.REPO / entry["artifactPath"]).read_text()
        artifact = original.replace("AS $guard$", "AS $guard$\n-- changed function body", 1)
        self.assertTrue(artifact != original, "Fixture mutation must change an actual function body")
        with self.assertRaises(AssertionError):
            build.verify_pair(canonical, artifact, entry["changes"], self.evidence)

    def test_non_acl_json_leaf_change_is_rejected(self):
        entry = self.manifest["entries"][0]
        canonical = (build.REPO / entry["canonicalPath"]).read_text()
        artifact = (build.REPO / entry["artifactPath"]).read_text().replace('"rls":true', '"rls":false', 1)
        with self.assertRaises(AssertionError):
            build.verify_pair(canonical, artifact, entry["changes"], self.evidence)

    def test_invented_acl_is_rejected(self):
        entry = self.manifest["entries"][0]
        canonical = (build.REPO / entry["canonicalPath"]).read_text()
        artifact = (build.REPO / entry["artifactPath"]).read_text().replace('"anon=arwdDxtm/postgres"', '"anon=r/postgres"', 1)
        with self.assertRaises(AssertionError):
            build.verify_pair(canonical, artifact, entry["changes"], self.evidence)

    def test_incomplete_diff_manifest_is_rejected(self):
        entry = self.manifest["entries"][0]
        with self.assertRaises(AssertionError):
            build.verify_pair((build.REPO / entry["canonicalPath"]).read_text(),
                              (build.REPO / entry["artifactPath"]).read_text(), entry["changes"][:-1], self.evidence)

    def test_sql_comment_or_statement_change_is_rejected(self):
        for entry in self.manifest["entries"]:
            with self.assertRaises(AssertionError):
                build.verify_pair((build.REPO / entry["canonicalPath"]).read_text(),
                                  (build.REPO / entry["artifactPath"]).read_text() + "\n-- extra\n",
                                  entry["changes"], self.evidence)

    def test_acl_array_order_is_not_normalized(self):
        entry = self.manifest["entries"][0]
        canonical = (build.REPO / entry["canonicalPath"]).read_text()
        artifact = (build.REPO / entry["artifactPath"]).read_text()
        altered = copy.deepcopy(self.evidence)
        altered["aclByIdentity"]["public.production_pieces"].reverse()
        with self.assertRaises(AssertionError):
            build.verify_pair(canonical, artifact, entry["changes"], altered)


if __name__ == "__main__":
    unittest.main()
