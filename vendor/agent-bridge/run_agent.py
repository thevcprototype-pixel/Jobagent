"""NDJSON bridge between jobagent (Node) and Browser Agent (Python).

Spawned per run by `server/src/services/agent-runner.ts`. Imports the
Browser Agent in-process, runs one task, and emits structured events on
stdout — one JSON object per line — so the Node side can stream them to
SQLite + the dashboard SSE stream.

Event schema (contract with agent-runner.ts):

  {"type": "run_started", "run_id": "...", "task": "...", "plugin": "..."}
  {"type": "step",        "run_id": "...", "step": 0, "url": "...",
                          "action": {"type": "click", "ref": "...",
                                     "reasoning": "..."},
                          "ok": true, "result_url": "..."}
  {"type": "captcha_detected", "run_id": "...", "url": "..."}
  {"type": "run_complete", "run_id": "...", "status": "completed",
                            "steps": 12, "final_url": "...",
                            "stats": {...}, "summary": "..."}
  {"type": "error", "run_id": "...", "message": "..."}

The wrapper does not modify the upstream Browser Agent. It composes via:
  - a thin plugin proxy that forwards after_action() to the emitter
  - a top-level try/except that maps exceptions to {"type":"error"}
  - bootstrapping browser/llm exactly the way cli.run_task does
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import time
import uuid
from typing import Any

# Ensure the symlinked browser_agent package is importable when this script is
# invoked outside its venv (e.g. via `python -m`). The agent-runner usually
# launches us with the venv's interpreter, so this is a fallback only.
_BRIDGE_DIR = os.path.dirname(os.path.abspath(__file__))
_BA_SRC = os.path.normpath(os.path.join(_BRIDGE_DIR, "..", "browser-agent", "src"))
if _BA_SRC not in sys.path:
    sys.path.insert(0, _BA_SRC)


def _emit(payload: dict[str, Any]) -> None:
    """Write one NDJSON event to stdout and flush immediately."""
    payload.setdefault("ts", time.time())
    sys.stdout.write(json.dumps(payload, default=str) + "\n")
    sys.stdout.flush()


CAPTCHA_HINTS = (
    "captcha", "recaptcha", "hcaptcha", "are you human", "verify you are",
    "cloudflare challenge",
)


def _looks_like_captcha(url: str, summary: str) -> bool:
    blob = f"{url} {summary}".lower()
    return any(h in blob for h in CAPTCHA_HINTS)


def _make_emitting_plugin(base_plugin, run_id: str):
    """Wrap a plugin so its after_action() also emits an NDJSON step event.

    We do not subclass — we monkey-patch the bound method on the instance so
    plugin-specific augment_prompt / is_task_complete behavior is preserved.
    """
    original_after_action = base_plugin.after_action
    step_counter = {"n": 0}

    async def after_action_with_emit(action, result, snapshot):
        step_counter["n"] += 1
        try:
            _emit({
                "type": "step",
                "run_id": run_id,
                "step": step_counter["n"] - 1,
                "url": getattr(snapshot, "url", "") or "",
                "title": (getattr(snapshot, "title", "") or "")[:200],
                "action": {
                    "type": getattr(action.type, "value", str(action.type)),
                    "ref": action.ref,
                    "value": (action.value[:200] if action.value else None),
                    "reasoning": (action.reasoning or "")[:500],
                },
                "ok": bool(result.success),
                "message": (result.message or "")[:300],
                "error": result.error,
                "result_url": getattr(snapshot, "url", "") or "",
            })
            if _looks_like_captcha(
                getattr(snapshot, "url", "") or "",
                getattr(snapshot, "title", "") or "",
            ):
                _emit({
                    "type": "captcha_detected",
                    "run_id": run_id,
                    "url": getattr(snapshot, "url", "") or "",
                })
        except Exception as e:  # noqa: BLE001 — emitter must never break the run
            _emit({"type": "log", "run_id": run_id, "level": "warn",
                   "message": f"emitter step failed: {e}"})
        return await original_after_action(action, result, snapshot)

    base_plugin.after_action = after_action_with_emit  # type: ignore[assignment]
    return base_plugin


async def _run(args: argparse.Namespace) -> int:
    # Local imports keep cold-start fast and let us emit a clean error if the
    # browser_agent package is missing.
    try:
        from browser_agent.browser.client import BrowserNotReadyError, OpenClawClient
        from browser_agent.browser.session import SessionManager
        from browser_agent.config import AgentConfig
        from browser_agent.core.agent import AgentLoop
        from browser_agent.llm.client import AsyncLLMClient
        from browser_agent.models.profile import UserProfile
        from browser_agent.models.task import Task
        from browser_agent.plugins.registry import create_default_registry
        from browser_agent.utils.logging import setup_logging
    except Exception as e:  # noqa: BLE001
        _emit({"type": "error", "run_id": args.run_id,
               "message": f"browser_agent import failed: {e}",
               "hint": "run `npm run agent:install:python`"})
        return 2

    run_id = args.run_id

    config = AgentConfig.from_yaml(args.config) if args.config else AgentConfig()
    config = config.merge_cli_overrides(
        dry_run=args.dry_run if args.dry_run else None,
        plugin=args.plugin,
        llm_url=args.llm_url,
        model=args.model,
        max_steps=args.max_steps,
        profile=args.browser_profile,
    )

    # Env overrides — agent-runner.ts injects these so config.yaml is optional.
    if os.environ.get("OPENCLAW_BASE_URL"):
        config.openclaw.base_url = os.environ["OPENCLAW_BASE_URL"]
    if os.environ.get("OPENCLAW_AUTH_TOKEN"):
        config.openclaw.auth_token = os.environ["OPENCLAW_AUTH_TOKEN"]
    if os.environ.get("OPENCLAW_PROFILE"):
        config.openclaw.profile = os.environ["OPENCLAW_PROFILE"]
    if os.environ.get("LLM_BASE_URL"):
        config.llm.base_url = os.environ["LLM_BASE_URL"]
    if os.environ.get("LLM_MODEL"):
        config.llm.model = os.environ["LLM_MODEL"]
    if os.environ.get("BROWSER_AGENT_DATA_DIR"):
        config.data_dir = os.environ["BROWSER_AGENT_DATA_DIR"]

    # Send all human logs to stderr so stdout stays a pure NDJSON channel.
    # Browser Agent's setup_logging uses a module-level Rich console writing to
    # stdout; swap it for a stderr-bound one before configuring handlers.
    _redirect_logging_to_stderr()
    setup_logging(config.log_level)

    user_profile = None
    if args.profile:
        try:
            user_profile = UserProfile.from_yaml(f"config/profiles/{args.profile}.yaml")
        except FileNotFoundError:
            pass

    browser = OpenClawClient(config.openclaw)
    llm = AsyncLLMClient(config.llm)

    try:
        if not await llm.check_health():
            _emit({"type": "error", "run_id": run_id,
                   "message": f"LLM not reachable at {config.llm.base_url}"})
            return 3

        try:
            await browser.ensure_ready()
        except BrowserNotReadyError as e:
            _emit({"type": "error", "run_id": run_id,
                   "message": f"browser profile not ready: {e}"})
            return 4
        except Exception as e:  # noqa: BLE001
            _emit({"type": "error", "run_id": run_id,
                   "message": f"openclaw unreachable: {e}"})
            return 5

        registry = create_default_registry()
        plugin = registry.resolve(args.task, override=args.plugin)
        plugin = _make_emitting_plugin(plugin, run_id)

        session_mgr = SessionManager(config, browser)
        await session_mgr.restore_browser_state()

        task = Task(
            description=args.task,
            plugin_override=args.plugin,
            dry_run=args.dry_run or config.safety.dry_run,
            max_steps=args.max_steps or config.safety.max_loop_iterations,
        )

        _emit({
            "type": "run_started",
            "run_id": run_id,
            "task": task.description,
            "plugin": plugin.name,
            "dry_run": task.dry_run,
            "max_steps": task.max_steps,
            "model": config.llm.model,
            "openclaw": config.openclaw.base_url,
        })

        agent = AgentLoop(
            config=config, browser=browser, llm=llm,
            plugin=plugin, session_mgr=session_mgr, profile=user_profile,
        )
        result = await agent.run(task)

        _emit({
            "type": "run_complete",
            "run_id": run_id,
            "status": result.status.value,
            "steps": result.steps_taken,
            "final_url": result.final_url or "",
            "summary": (result.summary or "")[:1000],
            "error": result.error,
        })
        return 0 if result.status.value == "completed" else 1

    except Exception as e:  # noqa: BLE001
        _emit({"type": "error", "run_id": run_id, "message": str(e),
               "exception": type(e).__name__})
        return 10
    finally:
        try:
            await browser.close()
        except Exception:
            pass
        try:
            await llm.close()
        except Exception:
            pass


def _redirect_logging_to_stderr() -> None:
    """Force Browser Agent's Rich-backed console to stderr.

    Browser Agent's `utils.logging` instantiates a module-level Console() that
    defaults to stdout. We need stdout reserved for NDJSON, so we swap the
    underlying file before setup_logging() builds its RichHandler.
    """
    try:
        from rich.console import Console
        from browser_agent.utils import logging as ba_logging  # type: ignore
        ba_logging.console = Console(file=sys.stderr)
    except Exception:
        # Fallback — best-effort. Stray stdout writes from Browser Agent
        # would corrupt NDJSON; the agent-runner tolerates non-JSON lines
        # by logging them as `log` events.
        pass


def main() -> int:
    parser = argparse.ArgumentParser(prog="run_agent")
    parser.add_argument("task", help="Natural language task description")
    parser.add_argument("--run-id", default=os.environ.get("BROWSER_AGENT_RUN_ID") or str(uuid.uuid4()))
    parser.add_argument("--config", default=None)
    parser.add_argument("--plugin", default=None)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--profile", default="default", help="user profile name")
    parser.add_argument("--browser-profile", default=None)
    parser.add_argument("--llm-url", default=None)
    parser.add_argument("--model", default=None)
    parser.add_argument("--max-steps", type=int, default=None)
    args = parser.parse_args()

    try:
        return asyncio.run(_run(args))
    except KeyboardInterrupt:
        _emit({"type": "run_complete", "run_id": args.run_id,
               "status": "cancelled", "steps": 0, "final_url": "",
               "summary": "interrupted", "error": "SIGINT"})
        return 130


if __name__ == "__main__":
    sys.exit(main())
