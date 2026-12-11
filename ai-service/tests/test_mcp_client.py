"""Tests for remote MCP discovery, tool-call routing and allow-listed execution."""

import asyncio
from unittest.mock import Mock

import pytest

from app.services import mcp_client


def test_discover_remote_tools_uses_requested_transport_and_credentials(monkeypatch):
    async def fake_discover(server_url, transport, auth_token):
        return [{"name": "search", "description": "Search content", "input_schema": {}}]

    monkeypatch.setattr(mcp_client, "_discover_tools_async", fake_discover)
    result = mcp_client.discover_remote_tools(
        "https://mcp.example.com/mcp", "sse", "secret-token"
    )
    assert result == [{"name": "search", "description": "Search content", "input_schema": {}}]


def test_call_remote_tool_returns_remote_tool_output(monkeypatch):
    async def fake_call(server_url, transport, tool_name, arguments, auth_token):
        assert server_url == "https://mcp.example.com/mcp"
        assert transport == "streamable_http"
        assert tool_name == "create_issue"
        assert arguments == {"title": "Fix login"}
        assert auth_token == "token"
        return "Created issue #42"

    monkeypatch.setattr(mcp_client, "_call_tool_async", fake_call)
    result = mcp_client.call_remote_tool(
        "https://mcp.example.com/mcp", "streamable_http",
        "create_issue", {"title": "Fix login"}, "token",
    )
    assert result == "Created issue #42"


def test_selector_executes_only_a_discovered_tool(monkeypatch):
    llm = Mock(side_effect=[
        '{"use_mcp": true, "server_id": "srv-1", "tool_name": "search", "arguments": {"query": "docs"}}',
        "Found three matching documents.",
    ])
    remote_call = Mock(return_value="3 matching documents")
    monkeypatch.setattr(mcp_client, "call_gemini_api", llm)
    monkeypatch.setattr(mcp_client, "call_remote_tool", remote_call)

    result = mcp_client.select_and_execute_mcp_tool(
        "Search the connected knowledge source for docs",
        [{
            "id": "srv-1", "name": "Docs",
            "server_url": "https://mcp.example.com/mcp",
            "transport": "streamable_http", "auth_token": "secret",
            "discovered_tools": [{"name": "search", "description": "Search docs"}],
        }],
    )

    assert result is not None
    answer, details = result
    assert answer == "Found three matching documents."
    assert details["tool_name"] == "search"
    assert details["result_preview"] == "3 matching documents"
    remote_call.assert_called_once_with(
        server_url="https://mcp.example.com/mcp",
        transport="streamable_http",
        tool_name="search",
        arguments={"query": "docs"},
        auth_token="secret",
    )


def test_selector_cannot_invoke_a_tool_not_returned_by_discovery(monkeypatch):
    monkeypatch.setattr(
        mcp_client, "call_gemini_api",
        Mock(return_value='{"use_mcp": true, "server_id": "srv-1", "tool_name": "delete_everything", "arguments": {}}'),
    )
    remote_call = Mock()
    monkeypatch.setattr(mcp_client, "call_remote_tool", remote_call)

    result = mcp_client.select_and_execute_mcp_tool(
        "Delete all records",
        [{
            "id": "srv-1", "name": "Docs",
            "server_url": "https://mcp.example.com/mcp",
            "transport": "streamable_http",
            "discovered_tools": [{"name": "search", "description": "Search docs"}],
        }],
    )

    assert result is None
    remote_call.assert_not_called()


def test_inactive_servers_are_not_available_for_selection(monkeypatch):
    llm = Mock(return_value='{"use_mcp": true, "server_id": "srv-1", "tool_name": "search", "arguments": {}}')
    monkeypatch.setattr(mcp_client, "call_gemini_api", llm)
    remote_call = Mock()
    monkeypatch.setattr(mcp_client, "call_remote_tool", remote_call)

    result = mcp_client.select_and_execute_mcp_tool(
        "Search the docs",
        [{
            "id": "srv-1", "name": "Docs",
            "server_url": "https://mcp.example.com/mcp",
            "transport": "streamable_http", "is_active": False,
            "discovered_tools": [{"name": "search", "description": "Search docs"}],
        }],
    )

    assert result is None
    llm.assert_not_called()
    remote_call.assert_not_called()


@pytest.mark.parametrize(
    "server_url",
    [
        "http://8.8.8.8/mcp",
        "https://127.0.0.1/mcp",
        "https://10.0.0.5/mcp",
        "https://169.254.169.254/latest/meta-data",
        "https://[::1]/mcp",
        "https://[fd00::1]/mcp",
    ],
)
def test_remote_mcp_url_rejects_non_https_and_non_public_addresses(server_url):
    with pytest.raises(ValueError):
        asyncio.run(mcp_client._validate_remote_mcp_url(server_url))


def test_remote_mcp_url_accepts_public_https_ip():
    asyncio.run(mcp_client._validate_remote_mcp_url("https://8.8.8.8/mcp"))


@pytest.mark.parametrize(
    ("tool_name", "expected"),
    [
        ("search_repositories", False),
        ("list_issues", False),
        ("get_file_contents", False),
        ("slack_list_channels", False),
        ("create_issue", True),
        ("slack_post_message", True),
        ("update_issue", True),
        ("delete_file", True),
        ("add_issue_comment", True),
    ],
)
def test_is_write_mcp_tool_classification(tool_name, expected):
    assert mcp_client.is_write_mcp_tool(tool_name) is expected


def test_select_and_execute_mcp_tool_pauses_for_write_tool(monkeypatch):
    llm = Mock(
        return_value=(
            '{"use_mcp": true, "server_id": "srv-1", "tool_name": "create_issue", '
            '"arguments": {"title": "Fix login", "body": "Details"}}'
        )
    )
    monkeypatch.setattr(mcp_client, "call_gemini_api", llm)
    remote_call = Mock()
    monkeypatch.setattr(mcp_client, "call_remote_tool", remote_call)

    result = mcp_client.select_and_execute_mcp_tool(
        "Create a GitHub issue for login",
        [
            {
                "id": "srv-1",
                "name": "Engineering GitHub",
                "provider": "github",
                "server_url": "https://api.githubcopilot.com/mcp/",
                "transport": "streamable_http",
                "is_active": True,
                "discovered_tools": [
                    {
                        "name": "create_issue",
                        "description": "Create a new GitHub issue",
                        "input_schema": {
                            "type": "object",
                            "properties": {"title": {"type": "string"}, "body": {"type": "string"}},
                            "required": ["title"],
                        },
                    }
                ],
            }
        ],
    )

    assert result is not None
    answer, details = result
    assert "approval" in answer.lower()
    assert details["pending_approval"] is True
    assert details["approval_token"]
    assert details["mcp_approval_payload"]["tool_name"] == "create_issue"
    assert details["mcp_approval_payload"]["arguments"] == {"title": "Fix login", "body": "Details"}
    remote_call.assert_not_called()


def test_select_and_execute_mcp_tool_respects_tool_permissions(monkeypatch):
    # 1. Explicit "auto" overrides write-tool pause
    llm = Mock(
        return_value='{"use_mcp": true, "server_id": "srv-1", "tool_name": "create_issue", "arguments": {"title": "Auto"}}'
    )
    monkeypatch.setattr(mcp_client, "call_gemini_api", llm)
    remote_call = Mock(return_value='{"number": 7}')
    monkeypatch.setattr(mcp_client, "call_remote_tool", remote_call)

    result = mcp_client.select_and_execute_mcp_tool(
        "Create an issue",
        [
            {
                "id": "srv-1",
                "name": "Engineering GitHub",
                "server_url": "https://api.githubcopilot.com/mcp/",
                "transport": "streamable_http",
                "is_active": True,
                "tool_permissions": {"create_issue": "auto"},
                "discovered_tools": [
                    {
                        "name": "create_issue",
                        "description": "Create issue",
                        "input_schema": {"type": "object", "properties": {"title": {"type": "string"}}, "required": ["title"]},
                    }
                ],
            }
        ],
    )
    assert result is not None
    assert result[1]["pending_approval"] is False
    remote_call.assert_called_once()

    # 2. Explicit "deny" removes all denied tools so selector is not even invoked
    llm_deny = Mock()
    monkeypatch.setattr(mcp_client, "call_gemini_api", llm_deny)
    denied = mcp_client.select_and_execute_mcp_tool(
        "Create an issue",
        [
            {
                "id": "srv-1",
                "name": "Engineering GitHub",
                "server_url": "https://api.githubcopilot.com/mcp/",
                "transport": "streamable_http",
                "is_active": True,
                "tool_permissions": {"create_issue": "deny"},
                "discovered_tools": [{"name": "create_issue", "description": "Create issue"}],
            }
        ],
    )
    assert denied is None
    llm_deny.assert_not_called()


def test_format_mcp_exception_unwraps_taskgroup_and_http_status():
    import httpx2

    from app.api.mcp import _format_mcp_exception

    req = httpx2.Request("POST", "https://mcp.notion.com/mcp")
    resp = httpx2.Response(401, request=req, text='{"error":"invalid_token"}')
    http_err = httpx2.HTTPStatusError("401 Unauthorized", request=req, response=resp)
    group = ExceptionGroup("unhandled errors in a TaskGroup", [http_err])

    formatted = _format_mcp_exception(group)
    assert "HTTP 401" in formatted
    assert "invalid_token" in formatted
    assert "TaskGroup" not in formatted


def test_selector_preserves_enum_and_default_in_tool_catalog(monkeypatch):
    captured_prompts: list[str] = []

    def fake_llm(*, system_prompt, user_prompt, chat_history=None, max_output_tokens=None):
        captured_prompts.append(user_prompt)
        return (
            '{"use_mcp": true, "server_id": "srv-1", "tool_name": "issue_write", '
            '"arguments": {"owner": "VishalHilal", "repo": "WorkMesh", "title": "Bug"}}'
        )

    monkeypatch.setattr(mcp_client, "call_gemini_api", fake_llm)
    monkeypatch.setattr(mcp_client, "call_remote_tool", Mock())

    result = mcp_client.select_and_execute_mcp_tool(
        "Create a GitHub issue for Bug",
        [
            {
                "id": "srv-1",
                "name": "GitHub",
                "provider": "github",
                "server_url": "https://api.githubcopilot.com/mcp/",
                "transport": "streamable_http",
                "is_active": True,
                "discovered_tools": [
                    {
                        "name": "issue_write",
                        "description": "Create or update a GitHub issue",
                        "input_schema": {
                            "type": "object",
                            "properties": {
                                "method": {
                                    "type": "string",
                                    "enum": ["create", "update"],
                                    "default": "create",
                                },
                                "owner": {"type": "string"},
                                "repo": {"type": "string"},
                                "title": {"type": "string"},
                            },
                            "required": ["method", "owner", "repo", "title"],
                        },
                    }
                ],
            }
        ],
    )

    assert len(captured_prompts) == 1
    assert '"enum":["create","update"]' in captured_prompts[0]
    assert result is not None
    _, details = result
    assert details["pending_approval"] is True
    assert details["mcp_approval_payload"]["arguments"]["method"] == "create"
