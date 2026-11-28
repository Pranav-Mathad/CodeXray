"""The one client every AI call goes through (spec.md §8.6, §8.8).

It sends a request to the gateway, caches the answer so a re-run is free and returns the
same text, and logs tokens and cost to the usage file for the submission.

Request shape, as verified against the gateway by `probes/gateway_check.py`:
`POST <base_url>/v1/messages` with a Bearer key and `anthropic-version`, the system text
as one block marked for prompt caching, structured output through
`output_config.format`, and `output_config.effort` only when the job sets one. No
sampling settings, no prefilled answer and no forced tool choice are ever sent.

Cache: `cache_dir/<cache_key>.json` holds `{"responses": {"<sample>": {...}}}`, so the
votes on one finding share a key and differ by sample. Only a complete answer (normal
end, valid JSON) is cached; errors, refusals and cut-off answers are returned but not
cached. With `use_cache=False` the cache is neither read nor written, so a fresh run for
measuring agreement never replaces the cached text.

Usage: `usage_path` is rewritten after every call with this client's calls, sorted by
(job, subject, cache_key). A cache hit is logged with zero tokens and zero cost. Billed
input is fresh input plus tokens written to the prompt cache; tokens read from the
prompt cache are reported apart and not priced.

The key comes from `api_key` or the environment variable named in settings. It is sent
as a header only and never written to the cache, the usage file, an error or a log.
"""

from __future__ import annotations

import hashlib
import json
import os
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from codexray.core.contracts import UsageEntry, UsageFile
from codexray.core.errors import CodeXrayError
from codexray.core.runs import write_json

ANTHROPIC_VERSION = "2023-06-01"
NORMAL_STOP = "end_turn"
# Room for the model's thinking, which is billed as output and cannot be switched off.
# A `max_tokens` under `request` or under a job in the settings replaces it.
DEFAULT_MAX_TOKENS = 8000
TIMEOUT_SECONDS = 180

Transport = Callable[[str, dict, dict], tuple[int, dict]]


@dataclass(frozen=True)
class Completion:
    data: dict | None  # parsed structured output; None if the model declined or was cut off
    stop_reason: str
    input_tokens: int
    output_tokens: int
    cached_input_tokens: int
    served_from_cache: bool
    cache_key: str


def cache_key(prompt_version: str, model_id: str, effort: str | None, canonical_packet: str) -> str:
    """sha256 of "prompt_version|model_id|effort|canonical_packet"; no effort is ""."""
    text = f"{prompt_version}|{model_id}|{effort or ''}|{canonical_packet}"
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


class Gateway:
    def __init__(
        self,
        settings: dict,
        cache_dir: Path,
        usage_path: Path,
        *,
        api_key: str | None = None,
        transport: Transport | None = None,
    ) -> None:
        self._settings = settings
        self._cache_dir = cache_dir
        self._usage_path = usage_path
        self._key_env = settings["gateway"]["api_key_env"]
        self._key = api_key or os.environ.get(self._key_env) or None
        self._transport = transport or _urllib_transport
        self._url = settings["gateway"]["base_url"].rstrip("/") + "/v1/messages"
        self._calls: list[UsageEntry] = []

    def __repr__(self) -> str:
        return f"Gateway(url={self._url!r}, calls={len(self._calls)})"

    def complete(
        self,
        *,
        job: str,
        subject: str,
        system: str,
        user: str,
        schema: dict,
        prompt_version: str,
        sample: int = 0,
        use_cache: bool = True,
    ) -> Completion:
        """One answer for `user` (the canonical packet text), from the cache when possible."""
        settings = self._settings["jobs"][job]
        model = settings["model"]
        effort = settings.get("effort")
        key = cache_key(prompt_version, model, effort, user)
        path = self._cache_dir / f"{key}.json"

        if use_cache:
            cached = _read_cache(path).get(str(sample))
            if cached is not None:
                result = Completion(cached["data"], cached["stop_reason"], 0, 0, 0, True, key)
                self._log(job, model, subject, result, settings)
                return result

        if not self._key:
            raise CodeXrayError(f"{self._key_env} is not set")

        body = self._body(model, effort, system, user, schema, settings)
        headers = {
            "Authorization": f"Bearer {self._key}",
            "anthropic-version": ANTHROPIC_VERSION,
            "Content-Type": "application/json",
        }
        try:
            status, answer = self._transport(self._url, headers, body)
        except Exception:  # any transport failure is an unanswered call
            status, answer = 0, {}

        result = _completion(status, answer, key)
        if use_cache and result.data is not None:
            responses = _read_cache(path)
            responses[str(sample)] = {
                "data": result.data,
                "stop_reason": result.stop_reason,
                "input_tokens": result.input_tokens,
                "output_tokens": result.output_tokens,
                "cached_input_tokens": result.cached_input_tokens,
            }
            write_json(
                path,
                {
                    "prompt_version": prompt_version,
                    "model": model,
                    "effort": effort,
                    "responses": responses,
                },
            )
        self._log(job, model, subject, result, settings)
        return result

    def _body(
        self, model: str, effort: str | None, system: str, user: str, schema: dict, job: dict
    ) -> dict[str, Any]:
        request = self._settings.get("request") or {}
        output: dict[str, Any] = {"format": {"type": "json_schema", "schema": schema}}
        if effort:
            output["effort"] = effort
        return {
            "model": model,
            "max_tokens": int(job.get("max_tokens", request.get("max_tokens", DEFAULT_MAX_TOKENS))),
            "system": [{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
            "messages": [{"role": "user", "content": user}],
            "output_config": output,
        }

    def _log(self, job: str, model: str, subject: str, result: Completion, prices: dict) -> None:
        cost = (
            result.input_tokens / 1e6 * float(prices["price_in"])
            + result.output_tokens / 1e6 * float(prices["price_out"])
        )
        self._calls.append(
            UsageEntry(
                job=job,
                model=model,
                subject=subject,
                cache_key=result.cache_key,
                served_from_cache=result.served_from_cache,
                input_tokens=result.input_tokens,
                output_tokens=result.output_tokens,
                cached_input_tokens=result.cached_input_tokens,
                cost_usd=round(cost, 6),
            )
        )
        calls = sorted(self._calls, key=lambda c: (c.job, c.subject, c.cache_key))
        write_json(self._usage_path, UsageFile(calls=calls).model_dump(mode="json", by_alias=True))


def _completion(status: int, answer: Any, key: str) -> Completion:
    if status != 200 or not isinstance(answer, dict):
        return Completion(None, "error", 0, 0, 0, False, key)
    usage = answer.get("usage") or {}
    input_tokens = int(usage.get("input_tokens") or 0) + int(
        usage.get("cache_creation_input_tokens") or 0
    )
    output_tokens = int(usage.get("output_tokens") or 0)
    cached = int(usage.get("cache_read_input_tokens") or 0)
    stop = str(answer.get("stop_reason") or "error")

    data = None
    if stop == NORMAL_STOP:
        text = "".join(
            block.get("text", "")
            for block in answer.get("content") or []
            if block.get("type") == "text"
        )
        try:
            parsed = json.loads(text)
        except ValueError:
            parsed = None
        data = parsed if isinstance(parsed, dict) else None
    return Completion(data, stop, input_tokens, output_tokens, cached, False, key)


def _read_cache(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    return dict(json.loads(path.read_text(encoding="utf-8")).get("responses") or {})


def _urllib_transport(url: str, headers: dict, body: dict) -> tuple[int, dict]:
    request = urllib.request.Request(
        url, data=json.dumps(body).encode("utf-8"), headers=headers, method="POST"
    )
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
            return response.status, json.loads(response.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as error:
        try:
            return error.code, json.loads(error.read().decode("utf-8") or "{}")
        except ValueError:
            return error.code, {}
