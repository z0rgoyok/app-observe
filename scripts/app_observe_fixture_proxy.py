"""Deterministic mitmproxy addon backed by a scenario fixture JSON."""

from __future__ import annotations

import os
from pathlib import Path

from mitmproxy import http

from app_observe_fixture_scenario import FixtureScenario


class FixtureProxy:
    def __init__(self) -> None:
        scenario_path = required_path("APP_OBSERVE_SCENARIO_PATH")
        fixtures_root = required_path("APP_OBSERVE_FIXTURES_DIR")
        journal_path = required_path("APP_OBSERVE_JOURNAL_PATH")
        overrides = os.environ.get("APP_OBSERVE_FIXTURE_OVERRIDES_PATH")
        fallbacks = os.environ.get("APP_OBSERVE_FIXTURE_FALLBACKS_PATH")
        self.scenario = FixtureScenario(scenario_path, fixtures_root, journal_path,
                                        Path(overrides) if overrides else None,
                                        Path(fallbacks) if fallbacks else None)

    def request(self, flow: http.HTTPFlow) -> None:
        body = flow.request.get_text(strict=False) or ""
        status, response_body, content_type, fixture, response_headers = self.scenario.handle(
            flow.request.method,
            flow.request.path,
            body,
            dict(flow.request.headers),
        )
        flow.response = http.Response.make(
            status,
            response_body,
            {
                "content-type": content_type,
                "content-length": str(len(response_body)),
                "x-app-observe-fixture": fixture or "none",
                **response_headers,
            },
        )


def required_path(name: str) -> Path:
    value = os.environ.get(name)
    if value is None or value.strip() == "":
        raise ValueError(f"{name} is required")
    return Path(value).expanduser().resolve()


addons = [FixtureProxy()]
