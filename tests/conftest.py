"""Run the ordered HTTP and MCP script suites through pytest unchanged."""
import pytest


def pytest_pycollect_makeitem(collector, name, obj):
    if not isinstance(collector, pytest.Module):
        return None
    if collector.path.name not in {"test_http.py", "test_mcp.py"}:
        return None
    # These helpers share state built in main(); they are not standalone tests.
    if name.startswith("test_") and callable(obj):
        return []
    if name != "main":
        return None

    def run_suite():
        failures = collector.obj.FAILURES
        failures.clear()
        try:
            assert obj() == 0, "\n".join(failures)
            assert not failures, "\n".join(failures)
        finally:
            failures.clear()

    return pytest.Function.from_parent(collector, name="test_script_suite", callobj=run_suite)
