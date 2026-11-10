"""Pure scenario matching and fixture response logic for the live proxy."""

from __future__ import annotations

import hashlib
import json
import re
import time
from datetime import date, timedelta
from pathlib import Path
from typing import Any

MAX_REQUEST_BODY_BYTES = 64 * 1024


class FixtureScenario:
    def __init__(self, scenario_path: Path, fixtures_root: Path, journal_path: Path,
                 overrides_path: Path | None = None, fallbacks_path: Path | None = None) -> None:
        scenario = json.loads(scenario_path.read_text(encoding="utf-8"))
        if not isinstance(scenario, dict) or not isinstance(scenario.get("rules"), list):
            raise ValueError("scenario must contain a rules array")
        self.name = str(scenario.get("name", scenario_path.stem))
        self.rules = [rule for rule in scenario["rules"] if isinstance(rule, dict)]
        self.fixtures_root = fixtures_root.resolve()
        self.journal_path = journal_path
        self.sequence = 0
        self.request_counters: dict[tuple[str, str], int] = {}
        self.overrides_path = overrides_path
        fallbacks = json.loads(fallbacks_path.read_text(encoding="utf-8")) if fallbacks_path else {"rules": []}
        if not isinstance(fallbacks, dict) or not isinstance(fallbacks.get("rules"), list):
            raise ValueError("fallbacks must contain a rules array")
        self.fallback_rules = [{**rule, "_fallback": True,
                                **({"_inlineBody": rule["body"]} if "body" in rule else {})}
                               for rule in fallbacks["rules"]]

    def handle(
        self,
        method: str,
        path_with_query: str,
        body: str,
        headers: dict[str, str] | None = None,
    ) -> tuple[int, bytes, str, str | None, dict[str, str]]:
        path = path_with_query.split("?", 1)[0]
        query = path_with_query.split("?", 1)[1] if "?" in path_with_query else ""
        rule = self.select_rule(method, path, body)
        if rule is not None and rule.get("mode") != "forbidden":
            rule = self.override_rule(rule, method, path)
        self.sequence += 1
        if rule is None:
            result = (403, b"unmatched request", "text/plain", None)
        elif rule.get("mode") == "forbidden":
            result = (403, b"forbidden request", "text/plain", None)
        else:
            result = fixture_response(rule, self.fixtures_root)
        self.record(method, path, query, headers or {}, body, rule, result[0], result[1])
        response_headers = rule.get("responseHeaders", {}) if rule is not None else {}
        if not isinstance(response_headers, dict) or any(
            not isinstance(key, str) or not isinstance(value, str)
            for key, value in response_headers.items()
        ):
            raise ValueError("responseHeaders must contain string header names and values")
        return (*result, response_headers)

    def select_rule(self, method: str, path: str, body: str) -> dict[str, Any] | None:
        candidates = [rule for rule in self.rules if matches(rule, method, path, body)]
        if not candidates:
            # A declared route with a mismatched body must still fail closed.
            declared = any(str(rule.get("method", "")).upper() == method.upper()
                           and path_matches(str(rule.get("path", "")), path) for rule in self.rules)
            return None if declared else next(
                (rule for rule in self.fallback_rules if matches(rule, method, path, body)), None)
        key = (method.upper(), path)
        current = self.request_counters.get(key, 0) + 1
        self.request_counters[key] = current
        exact = next((rule for rule in candidates if rule.get("sequence") == current), None)
        fallback = next((rule for rule in candidates if rule.get("sequence") is None), None)
        previous = next((rule for rule in reversed(candidates)
                         if isinstance(rule.get("sequence"), int) and rule["sequence"] <= current), None)
        return exact or fallback or previous or candidates[0]

    def override_rule(self, rule: dict[str, Any], method: str, path: str) -> dict[str, Any]:
        if self.overrides_path is None or not self.overrides_path.exists():
            return rule
        state = json.loads(self.overrides_path.read_text(encoding="utf-8"))
        for override in state.get("overrides", []):
            if not matches(override, method, path, ""):
                continue
            if override.get("whenStatus", 200) != int(rule.get("status", 200)):
                continue
            prefix = override.get("whenFixtureStartsWith", "")
            if not str(rule.get("fixture", "")).startswith(prefix):
                continue
            if "body" in override:
                return {**rule, "_inlineBody": override["body"]}
            return {**rule, "fixture": override["fixture"]}
        return rule

    def record(
        self,
        method: str,
        path: str,
        query: str,
        headers: dict[str, str],
        body: str,
        rule: dict[str, Any] | None,
        status: int,
        response_body: bytes = b"",
    ) -> None:
        entry = {
            "sequence": self.sequence,
            "observedAtEpochMs": int(time.time() * 1000),
            "method": method,
            "path": path,
            "query": query,
            "headers": headers,
            "requestBody": body[:MAX_REQUEST_BODY_BYTES],
            "fixture": rule.get("fixture") if rule is not None else None,
            "status": status,
            "ruleSequence": rule.get("sequence") if rule is not None else None,
            "ruleSource": ("fallback" if rule.get("_fallback") else "scenario") if rule is not None else None,
            "responseOverride": "inline" if rule is not None and "_inlineBody" in rule else None,
            "responseSha256": hashlib.sha256(response_body).hexdigest(),
        }
        with self.journal_path.open("a", encoding="utf-8") as journal:
            journal.write(json.dumps(entry, ensure_ascii=False, separators=(",", ":")))
            journal.write("\n")


def matches(rule: dict[str, Any], method: str, path: str, body: str) -> bool:
    if str(rule.get("method", "")).upper() != method.upper():
        return False
    if not path_matches(str(rule.get("path", "")), path):
        return False
    contains = rule.get("requestBodyContains", [])
    if isinstance(contains, list) and any(str(value) not in body for value in contains):
        return False
    excludes = rule.get("requestBodyNotContains", [])
    if isinstance(excludes, list) and any(str(value) in body for value in excludes):
        return False
    expected_root = rule.get("requestBodyJsonRoot")
    return expected_root is None or json_root(body) == expected_root


def path_matches(pattern: str, path: str) -> bool:
    expression = re.sub(r"\\\{[^/{}]+\\\}", r"[^/]+", re.escape(pattern))
    return re.fullmatch(expression, path) is not None


def fixture_response(
    rule: dict[str, Any],
    fixtures_root: Path,
) -> tuple[int, bytes, str, str | None]:
    status = int(rule.get("status", 200))
    if rule.get("bodyMode") == "empty":
        return status, b"", "application/octet-stream", None
    if "_inlineBody" in rule:
        body = json.dumps(rule["_inlineBody"], ensure_ascii=False, allow_nan=False).encode("utf-8")
        return status, render_fixture(body), "application/json", rule.get("fixture")
    if "fixture" not in rule:
        return status, b"", "application/octet-stream", None
    fixture = str(rule["fixture"])
    fixture_path = (fixtures_root / fixture).resolve()
    if fixtures_root not in fixture_path.parents:
        raise ValueError(f"fixture escapes fixtures root: {fixture}")
    return status, render_fixture(fixture_path.read_bytes()), "application/json", fixture


def render_fixture(data: bytes, today: date | None = None) -> bytes:
    current = today or date.today()
    return (
        data
        .replace(b"{{today}}", current.isoformat().encode("ascii"))
        .replace(b"{{tomorrow}}", (current + timedelta(days=1)).isoformat().encode("ascii"))
    )


def json_root(body: str) -> str | None:
    try:
        value = json.loads(body)
    except json.JSONDecodeError:
        return None
    if isinstance(value, dict):
        return "object"
    if isinstance(value, list):
        return "array"
    return None
