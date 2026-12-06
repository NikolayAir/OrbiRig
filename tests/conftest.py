"""Optional diagnostic attachments for selected integration tests."""

from contextlib import nullcontext
from importlib import import_module

import pytest


class AllureReport:
    def __init__(self, request: pytest.FixtureRequest) -> None:
        self._allure = (
            import_module("allure") if request.config.getoption("--alluredir", default=None) else None
        )

    def describe(self, suite: str, title: str, *, requirements: tuple[str, ...] = ()) -> None:
        if self._allure is not None:
            self._allure.dynamic.parent_suite("OrbiRig")
            self._allure.dynamic.suite(suite)
            self._allure.dynamic.title(title)
            if requirements:
                self._allure.dynamic.tag(*requirements)

    def description(self, text: str) -> None:
        if self._allure is not None:
            self._allure.dynamic.description(text)

    def step(self, title: str):
        return nullcontext() if self._allure is None else self._allure.step(title)

    def attach_json(self, name: str, content: str | bytes) -> None:
        if self._allure is None:
            return
        payload = content.encode("utf-8") if isinstance(content, str) else content
        if len(payload) <= 256 * 1024:
            self._allure.attach(payload, name=name, attachment_type=self._allure.attachment_type.JSON)


@pytest.fixture
def allure_report(request: pytest.FixtureRequest) -> AllureReport:
    return AllureReport(request)
