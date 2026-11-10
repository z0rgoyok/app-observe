"""Contract checks for scenario precedence over compatibility fallbacks."""

import json
import tempfile
import unittest
from pathlib import Path

from app_observe_fixture_scenario import FixtureScenario


class FallbackRulesTest(unittest.TestCase):
    def test_only_undeclared_routes_use_fallbacks(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "fallback.json").write_text('{"methods":[]}', encoding="utf-8")
            rules = [
                {"method": "GET", "path": "/explicit-error", "status": 400},
                {"method": "GET", "path": "/forbidden", "mode": "forbidden"},
                {"method": "GET", "path": "/explicit-empty", "bodyMode": "empty"},
                {"method": "GET", "path": "/sequence", "sequence": 1, "status": 400},
                {"method": "GET", "path": "/sequence", "sequence": 2, "status": 204},
                {"method": "POST", "path": "/body", "requestBodyContains": ["expected"]},
            ]
            scenario = root / "scenario.json"
            scenario.write_text(json.dumps({"rules": rules}), encoding="utf-8")
            fallbacks = root / "fallbacks.json"
            fallbacks.write_text(json.dumps({"rules": [
                {"method": method, "path": path, "fixture": "fallback.json"}
                for method, path in [("GET", "/new"), ("POST", "/body"),
                                     *(("GET", rule["path"]) for rule in rules)]
            ] + [{"method": "GET", "path": "/inline", "body": {"methods": [{"id": 3}]}}]}), encoding="utf-8")
            journal = root / "journal.jsonl"
            subject = FixtureScenario(scenario, root, journal, fallbacks_path=fallbacks)

            self.assertEqual(json.loads(subject.handle("GET", "/new?country=RU", "")[1]), {"methods": []})
            self.assertEqual(subject.handle("GET", "/explicit-error", "")[0], 400)
            self.assertEqual(subject.handle("GET", "/forbidden", "")[0], 403)
            self.assertEqual(subject.handle("GET", "/explicit-empty", "")[1], b"")
            self.assertEqual(subject.handle("GET", "/sequence", "")[0], 400)
            self.assertEqual(subject.handle("GET", "/sequence", "")[0], 204)
            self.assertEqual(subject.handle("POST", "/body", "other value")[0], 403)
            self.assertEqual(subject.handle("POST", "/new", "")[0], 403)
            self.assertEqual(subject.handle("GET", "/unknown", "")[0], 403)
            self.assertEqual(json.loads(subject.handle("GET", "/inline", "")[1]), {"methods": [{"id": 3}]})
            entries = [json.loads(line) for line in journal.read_text().splitlines()]
            self.assertEqual(entries[0]["ruleSource"], "fallback")
            self.assertEqual(entries[1]["ruleSource"], "scenario")


if __name__ == "__main__":
    unittest.main()
