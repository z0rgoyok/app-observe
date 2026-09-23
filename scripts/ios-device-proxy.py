"""Ограничивает сетевой proxy одним локальным API для проверки на iPhone."""

from __future__ import annotations

import os

from mitmproxy import http


class LocalApiOnly:
    def __init__(self) -> None:
        self.host = os.environ["APP_OBSERVE_API_HOST"]
        self.port = int(os.environ["APP_OBSERVE_API_PORT"])

    def http_connect(self, flow: http.HTTPFlow) -> None:
        flow.response = http.Response.make(403, b"Local HTTP API only")

    def request(self, flow: http.HTTPFlow) -> None:
        request = flow.request
        if (
            request.scheme != "http"
            or request.host != self.host
            or request.port != self.port
            or not request.path.startswith("/api/v1/")
        ):
            flow.response = http.Response.make(403, b"Local HTTP API only")
            return
        flow.metadata["app_observe_local_api"] = True
        print(f"HTTP {request.method} {request.path.split('?', 1)[0]}", flush=True)

    def response(self, flow: http.HTTPFlow) -> None:
        if flow.metadata.get("app_observe_local_api") and flow.response is not None:
            print(f"Ответ {flow.response.status_code}", flush=True)


addons = [LocalApiOnly()]
