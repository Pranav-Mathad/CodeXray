#!/usr/bin/env python3
"""Minimal capability check of the hackathon LLM gateway (Anthropic interface).
Reads the key from the LLM_API_KEY environment variable; never prints or stores it.
Makes a handful of very small requests (fractions of a cent in total).
"""
import json
import os
import sys
import urllib.error
import urllib.request

BASE = "https://llm.hackatum.check24.de/api/v1/proxy/anthropic/auto"
KEY = os.environ.get("LLM_API_KEY", "")
if not KEY:
    sys.exit("LLM_API_KEY not set")


def call(method, path, body=None, extra=None):
    req = urllib.request.Request(BASE + path, method=method,
                                 data=json.dumps(body).encode() if body is not None else None)
    req.add_header("Authorization", "Bearer " + KEY)
    req.add_header("anthropic-version", "2023-06-01")
    req.add_header("Content-Type", "application/json")
    for k, v in (extra or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=90) as r:
            return r.status, json.loads(r.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "replace")
        try:
            return e.code, json.loads(raw)
        except Exception:  # noqa: BLE001
            return e.code, {"raw": raw[:300]}
    except Exception as e:  # noqa: BLE001
        return 0, {"error": repr(e)[:200]}


RUBRIC = ("You annotate ONE architecture finding that deterministic analysis has already detected and ranked. "
          "Facts are ground truth: never count, never re-rank, never invent line numbers. "
          "Every number in the claim must appear in the facts or be a line number inside a cited slice. "
          "If the slices do not show the concern, answer insufficient_evidence. ") * 14
SCHEMA = {"type": "object", "additionalProperties": False, "required": ["verdict", "claim"],
          "properties": {"verdict": {"enum": ["misplaced_type", "missing_api", "legitimate_wiring", "insufficient_evidence"]},
                         "claim": {"type": "string"}}}
USER = ("Facts: weak_links=1, reverse_links=216, imported_symbol=HttpMethod (enum of HTTP verbs). "
        "[E1] foundation/service/base-api-http.service.ts L1: import { HttpMethod } from 'app/admin/metrics/metrics.model'; "
        "Give the verdict and a one-sentence claim.")


def msg(model, **kw):
    body = {"model": model, "max_tokens": 600,
            "system": [{"type": "text", "text": RUBRIC, "cache_control": {"type": "ephemeral"}}],
            "messages": [{"role": "user", "content": USER}],
            "output_config": {"effort": "low", "format": {"type": "json_schema", "schema": SCHEMA}}}
    body.update(kw)
    return call("POST", "/v1/messages", body)


def show(label, status, data):
    if status == 200 and "content" in data:
        text = "".join(b.get("text", "") for b in data["content"] if b.get("type") == "text")
        try:
            parsed = json.loads(text); ok = isinstance(parsed, dict) and "verdict" in parsed
        except Exception:  # noqa: BLE001
            parsed, ok = text[:120], False
        u = data.get("usage", {})
        print(f"{label}: HTTP 200 | stop={data.get('stop_reason')} | valid JSON for schema={ok} | verdict={parsed.get('verdict') if ok else '-'}"
              f" | in={u.get('input_tokens')} cache_write={u.get('cache_creation_input_tokens')} cache_read={u.get('cache_read_input_tokens')} out={u.get('output_tokens')}"
              f" | blocks={[b.get('type') for b in data['content']]}")
    else:
        err = data.get("error", data)
        print(f"{label}: HTTP {status} | {json.dumps(err)[:260]}")


s, d = call("GET", "/v1/models?limit=5")
print("models endpoint:", s, [m.get("id") for m in d.get("data", [])][:5] if s == 200 else json.dumps(d)[:200])
s, d = msg("claude-haiku-5-5"); show("haiku 5.5, structured output, call 1", s, d)
s, d = msg("claude-haiku-5-5"); show("haiku 5.5, same request again     ", s, d)
s, d = msg("claude-haiku-5-5", temperature=0); show("haiku 5.5 with temperature=0      ", s, d)
s, d = msg("claude-opus-5-5"); show("opus 5.5, structured output       ", s, d)
s, d = msg("claude-opus-5-5"); show("opus 5.5, same request again      ", s, d)
s, d = call("GET", "/v1/messages/batches?limit=1")
print("batch endpoint:", s, json.dumps(d)[:200])
s, d = call("POST", "/v1/messages/count_tokens", {"model": "claude-opus-5-5", "messages": [{"role": "user", "content": USER}]})
print("token counting endpoint:", s, json.dumps(d)[:160])
