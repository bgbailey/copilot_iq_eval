"""Pluggable targets for deployed M365 Copilot declarative agents (wiqd / runevals) and saved CLI results."""

from __future__ import annotations

import hashlib
import importlib.util
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import uuid
from collections import Counter
from collections.abc import Callable, Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from ..chat import AskResult, ChatTurn
from ..clock import SystemClock, iso, parse_iso
from ..interfaces import TargetTurn
from ..interop import (
    M365_EVAL_SCHEMA_VERSION,
    _format_expected_response,
    _m365_eval_item,
    bundle_m365_custom_evaluator,
    load_m365_copilot_eval_results,
    write_m365_copilot_eval_document,
)
from ..personas import PersonaSpec, is_synthetic_upn, load_personas, normalize_persona_name, resolve_persona_upn
from ..trace import FabricQuery, InMemoryMonitoringSource
from .transcript_import import _citation_url

_SEMVER_RE = re.compile(r"v?(\d+)\.(\d+)\.(\d+)")


@dataclass(frozen=True)
class PlannedBatch:
    """One scheduled Evaluations CLI invocation covering a persona and attempt."""

    persona: str
    attempt: int
    questions: tuple[Any, ...]
    expected_upn: str
    batch_index: int
    one_prompt_per_call: bool = False


@dataclass
class _M365Turn(TargetTurn):
    """TargetTurn carrying verbatim upstream Evaluations CLI scores."""

    external_scores: dict[str, Any] | None = None


def _norm_q_key(text: str) -> str:
    return " ".join(str(text or "").strip().lower().split())


def _safe_load_personas(personas_config: str | Path | None) -> dict[str, PersonaSpec]:
    try:
        return load_personas(personas_config)
    except FileNotFoundError:
        if personas_config is not None:
            raise
        return {}


def plan_m365_agent_batches(
    questions: Sequence[Any],
    *,
    repeats: int = 1,
    persona: str = "",
    personas_map: Mapping[str, PersonaSpec] | None = None,
    shard: tuple[int, int] = (0, 1),
    max_questions: int | None = None,
    resume_existing: Collection[tuple[str, int]] | None = None,
    one_prompt_per_call: bool = False,
) -> list[PlannedBatch]:
    """Plan deterministic per-persona, per-attempt Evaluations CLI batches."""
    shard_idx, shard_total = int(shard[0]), int(shard[1])
    if shard_total < 1 or not (0 <= shard_idx < shard_total):
        raise ValueError(f"invalid shard ({shard_idx}, {shard_total}): expected 0 <= index < total and total >= 1")

    filtered = list(questions)
    persona_filter = normalize_persona_name(persona)
    if persona_filter:
        filtered = [
            q
            for q in filtered
            if (normalize_persona_name(str(getattr(q, "persona", "") or "")) or "default") == persona_filter
        ]

    filtered = [q for idx, q in enumerate(filtered) if idx % shard_total == shard_idx]
    if max_questions is not None:
        filtered = filtered[: max(0, int(max_questions))]

    grouped: dict[str, list[Any]] = {}
    for q in filtered:
        p_key = normalize_persona_name(str(getattr(q, "persona", "") or "")) or "default"
        grouped.setdefault(p_key, []).append(q)

    resume_set = {(str(qid), int(att)) for qid, att in (resume_existing or ())}
    eff_repeats = max(1, int(repeats))
    batches: list[PlannedBatch] = []

    for p_key, p_questions in grouped.items():
        expected_upn = ""
        if personas_map and p_key in personas_map:
            try:
                expected_upn = resolve_persona_upn(personas_map[p_key], allow_synthetic_default=True)
            except ValueError:
                expected_upn = personas_map[p_key].default_upn

        for attempt in range(1, eff_repeats + 1):
            remaining = [q for q in p_questions if (str(getattr(q, "id", "")), attempt) not in resume_set]
            if not remaining:
                continue
            if one_prompt_per_call:
                for q in remaining:
                    batches.append(
                        PlannedBatch(
                            persona=p_key,
                            attempt=attempt,
                            questions=(q,),
                            expected_upn=expected_upn,
                            batch_index=len(batches),
                            one_prompt_per_call=True,
                        )
                    )
            else:
                batches.append(
                    PlannedBatch(
                        persona=p_key,
                        attempt=attempt,
                        questions=tuple(remaining),
                        expected_upn=expected_upn,
                        batch_index=len(batches),
                        one_prompt_per_call=False,
                    )
                )

    return batches


def _parse_semver(raw: str) -> tuple[int, int, int] | None:
    match = _SEMVER_RE.search(str(raw or ""))
    if not match:
        return None
    return (int(match.group(1)), int(match.group(2)), int(match.group(3)))


def _probe_version(cmd: Sequence[str], timeout_s: float = 5.0) -> str:
    try:
        proc = subprocess.run(
            list(cmd),
            capture_output=True,
            text=True,
            timeout=timeout_s,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return ""
    combined = (proc.stdout or "") + "\n" + (proc.stderr or "")
    for line in combined.splitlines():
        cleaned = line.strip()
        if cleaned:
            return cleaned
    return ""


def check_evals_toolchain() -> dict[str, Any]:
    """Inspect local Node.js, Work IQ Dev Tools (wiqd), and npx availability offline."""
    node_path = shutil.which("node") or ""
    node_version = _probe_version([node_path, "-v"]) if node_path else ""
    node_semver = _parse_semver(node_version)
    node_ok_runevals = bool(node_semver is not None and node_semver >= (24, 12, 0))
    node_ok_wiqd = bool(node_semver is not None and node_semver >= (24, 15, 0))

    wiqd_path = shutil.which("wiqd") or ""
    wiqd_version = _probe_version([wiqd_path, "--version"]) if wiqd_path else ""
    npx_path = shutil.which("npx") or ""

    return {
        "node_path": node_path,
        "node_version": node_version,
        "node_semver": node_semver,
        "node_ok_runevals": node_ok_runevals,
        "node_ok_wiqd": node_ok_wiqd,
        "wiqd_path": wiqd_path,
        "wiqd_version": wiqd_version,
        "wiqd_available": bool(wiqd_path),
        "npx_path": npx_path,
        "npx_available": bool(npx_path),
    }


def resolve_evals_driver(configured: str = "auto", *, toolchain: Mapping[str, Any] | None = None) -> str:
    """Resolve the active Evaluations CLI driver ('wiqd' or 'runevals')."""
    mode = (configured or "auto").strip().lower()
    if mode not in ("auto", "wiqd", "runevals"):
        raise ValueError(f"Unsupported evals CLI driver {configured!r}; expected 'auto', 'wiqd', or 'runevals'")
    tc = dict(toolchain) if toolchain is not None else check_evals_toolchain()
    if mode == "wiqd":
        if not tc.get("wiqd_available"):
            raise RuntimeError(
                "Evaluations CLI driver 'wiqd' requested, but 'wiqd' was not found on PATH. "
                "Install Work IQ Dev Tools (Node.js >= 24.15.0) or pass --evals-driver runevals."
            )
        return "wiqd"
    if mode == "runevals":
        if not tc.get("npx_available"):
            raise RuntimeError(
                "Evaluations CLI driver 'runevals' requested, but 'npx' was not found on PATH. "
                "Install Node.js >= 24.12.0 or pass --evals-driver wiqd."
            )
        return "runevals"
    return "wiqd" if tc.get("wiqd_available") else "runevals"


def resolve_evals_judge_backend(
    configured: str = "auto",
    *,
    driver: str = "wiqd",
    settings: Any = None,
) -> str:
    """Resolve the Evaluations CLI judge backend ('github-copilot' or 'azure')."""
    mode = (configured or "auto").strip().lower()
    if mode in ("github-copilot", "azure"):
        return mode
    if mode != "auto":
        raise ValueError(
            f"Unsupported evals judge backend {configured!r}; expected 'auto', 'github-copilot', or 'azure'"
        )
    has_foundry = bool(
        settings is not None
        and (getattr(settings, "foundry_project_endpoint", "") or getattr(settings, "foundry_resource_endpoint", ""))
    )
    if driver == "runevals" and has_foundry:
        return "azure"
    return "github-copilot"


def _project_relative_posix(path: str | Path, project_dir_abs: Path) -> str:
    """Return a project-relative POSIX path for `wiqd` without duplicating project_dir prefixes."""
    p = Path(path)
    if p.is_absolute():
        p_res = p.resolve()
        if p_res.is_relative_to(project_dir_abs):
            return p_res.relative_to(project_dir_abs).as_posix()
        return Path(os.path.relpath(p_res, project_dir_abs)).as_posix()
    p_res = p.resolve()
    if p_res.is_relative_to(project_dir_abs):
        return p_res.relative_to(project_dir_abs).as_posix()
    return p.as_posix()


def build_wiqd_command(
    *,
    project_dir: str | Path,
    agent_id: str,
    prompts_file: str | Path,
    output_file: str | Path,
    account: str = "",
    concurrency: int = 1,
    judge_backend: str = "github-copilot",
    log_level: str = "info",
    env_name: str = "dev",
    executable: str | None = None,
) -> list[str]:
    """Build the Work IQ Dev Tools (`wiqd agent eval`) command line with resolved executable and paths."""
    exe = str(executable).strip() if executable is not None else (shutil.which("wiqd") or "wiqd")
    proj_abs = Path(project_dir).resolve()
    rel_prompts = _project_relative_posix(prompts_file, proj_abs)
    rel_output = _project_relative_posix(output_file, proj_abs)
    cmd = [
        exe,
        "agent",
        "eval",
        "--path",
        str(proj_abs),
        "--agent-id",
        str(agent_id),
        "-c",
        rel_prompts,
        "-o",
        rel_output,
    ]
    if account:
        cmd.extend(["--account", str(account)])
    cmd.extend(
        [
            "--concurrency",
            str(max(1, int(concurrency))),
            "--judge-backend",
            str(judge_backend),
            "--eval-log-level",
            str(log_level),
            "--env",
            str(env_name),
            "--json",
        ]
    )
    return cmd


def build_runevals_command(
    *,
    prompts_file: str | Path,
    agent_id: str,
    output_file: str | Path,
    cli_version: str = "1.19.0",
    account: str = "",
    concurrency: int = 1,
    judge_backend: str = "github-copilot",
    log_level: str = "info",
    executable: str | None = None,
) -> list[str]:
    """Build the pinned standalone `@microsoft/m365-copilot-eval` (`runevals`) command line."""
    exe = str(executable).strip() if executable is not None else (shutil.which("npx") or "npx")
    abs_prompts = str(Path(prompts_file).resolve())
    abs_output = str(Path(output_file).resolve())
    cmd = [
        exe,
        "-y",
        "--package",
        f"@microsoft/m365-copilot-eval@{cli_version}",
        "runevals",
        "--prompts-file",
        abs_prompts,
        "--m365-agent-id",
        str(agent_id),
        "--output",
        abs_output,
    ]
    if account:
        cmd.extend(["--account", str(account)])
    cmd.extend(
        [
            "--concurrency",
            str(max(1, int(concurrency))),
            "--judge-backend",
            str(judge_backend),
            "--log-level",
            str(log_level),
        ]
    )
    return cmd


def default_evals_token_cache_path() -> Path:
    """Default MSAL token cache path used by `@microsoft/m365-copilot-eval`."""
    return Path.home() / ".m365-copilot-agent-evals" / "token_cache.bin"


def _unprotect_dpapi_bytes(raw: bytes) -> bytes | None:
    if sys.platform != "win32" or os.name != "nt":
        return None
    import ctypes
    from ctypes import wintypes

    class _DataBlob(ctypes.Structure):
        _fields_ = [
            ("cbData", wintypes.DWORD),
            ("pbData", ctypes.POINTER(ctypes.c_char)),
        ]

    crypt32 = ctypes.WinDLL("crypt32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    crypt32.CryptUnprotectData.argtypes = [
        ctypes.POINTER(_DataBlob),
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.POINTER(_DataBlob),
    ]
    crypt32.CryptUnprotectData.restype = wintypes.BOOL
    kernel32.LocalFree.argtypes = [ctypes.c_void_p]
    kernel32.LocalFree.restype = ctypes.c_void_p

    buf = ctypes.create_string_buffer(raw, len(raw))
    in_blob = _DataBlob(len(raw), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char)))
    out_blob = _DataBlob()
    if not crypt32.CryptUnprotectData(ctypes.byref(in_blob), None, None, None, None, 0, ctypes.byref(out_blob)):
        return None
    try:
        return ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        kernel32.LocalFree(out_blob.pbData)


def _decode_msal_cache_json(raw: bytes) -> dict[str, Any] | None:
    for blob in (raw, _unprotect_dpapi_bytes(raw)):
        if not blob:
            continue
        try:
            parsed = json.loads(blob.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            continue
        if isinstance(parsed, dict):
            return parsed
    return None


def _parse_epoch_seconds(raw: Any) -> float | None:
    if raw is None or isinstance(raw, bool):
        return None
    try:
        val = float(str(raw).strip())
    except (TypeError, ValueError):
        return None
    return val if math.isfinite(val) else None


def _hash_token_entry(section: str, key: str, entry: Mapping[str, Any]) -> str:
    payload = {
        "section": section,
        "key": key,
        "home_account_id": str(entry.get("home_account_id") or "").strip(),
        "realm": str(entry.get("realm") or "").strip(),
        "target": str(entry.get("target") or "").strip(),
        "cached_at": str(entry.get("cached_at") or "").strip(),
        "expires_on": str(entry.get("expires_on") or "").strip(),
        "extended_expires_on": str(entry.get("extended_expires_on") or "").strip(),
        "last_modification_time": str(entry.get("last_modification_time") or "").strip(),
        "secret": str(entry.get("secret") or entry.get("credential") or ""),
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()


def _snapshot_msal_cache(cache_obj: Mapping[str, Any]) -> dict[str, Any]:
    """Capture a secret-free snapshot of MSAL accounts and hashed token fingerprints."""
    accounts_by_id: dict[str, dict[str, str]] = {}
    raw_accounts = cache_obj.get("Account")
    if isinstance(raw_accounts, Mapping):
        for acc_key, entry in raw_accounts.items():
            if not isinstance(entry, Mapping):
                continue
            hid = str(entry.get("home_account_id") or "").strip() or f"key:{acc_key}"
            accounts_by_id[hid] = {
                "username": str(entry.get("username") or "").strip(),
                "realm": str(entry.get("realm") or "").strip(),
            }

    token_fingerprints: dict[str, dict[str, str]] = {}
    for section in ("AccessToken", "RefreshToken", "IdToken"):
        raw_section = cache_obj.get(section)
        if not isinstance(raw_section, Mapping):
            continue
        for tok_key, entry in raw_section.items():
            if not isinstance(entry, Mapping):
                continue
            token_fingerprints[f"{section}:{tok_key}"] = {
                "section": section,
                "home_account_id": str(entry.get("home_account_id") or "").strip(),
                "realm": str(entry.get("realm") or "").strip(),
                "fingerprint": _hash_token_entry(section, str(tok_key), entry),
            }

    return {
        "accounts_by_id": accounts_by_id,
        "token_fingerprints": token_fingerprints,
    }


def verify_evals_cli_account(
    expected_upn: str,
    tenant_id: str,
    *,
    cache_path: str | Path | None = None,
    now_ts: float | None = None,
) -> dict[str, Any]:
    """Fail-closed check that the Evaluations CLI MSAL cache has a verified account and usable token.

    `runevals` 1.18/1.19 treats `--account` as a cache filter plus WAM `login_hint` without validating
    the post-interactive JWT UPN. `cfeval` therefore enforces BOTH:
      1. Pre-run verification that `Account` (`username == expected_upn`, `realm == tenant_id`) AND an
         unexpired `AccessToken` (`expires_on > now + 60`) or valid `RefreshToken` for that exact
         `home_account_id` exist in the MSAL cache before spawning the subprocess.
      2. Post-run MSAL cache-mutation audit confirming no other account acquired or refreshed tokens
         during the invocation window (fail-closed if mutated).

    Returns a secret-free structured snapshot (`verified`, `ok`, `home_account_id`, `accounts_by_id`,
    `token_fingerprints`) — raw token secrets are never returned.
    """
    upn = str(expected_upn or "").strip()
    tid = str(tenant_id or "").strip()
    if not upn or "@" not in upn or any(ch.isspace() for ch in upn):
        raise RuntimeError(
            f"Refusing live m365-agent execution with invalid expected_upn {expected_upn!r}. "
            "Configure a real tenant UPN via the persona's sign_in_env variable."
        )
    if is_synthetic_upn(upn):
        raise RuntimeError(
            f"Refusing live m365-agent execution with synthetic UPN {upn!r}. "
            "Configure a real demo-tenant test account via the persona's sign_in_env variable."
        )
    if not tid:
        raise RuntimeError(
            "Refusing live m365-agent execution without TENANT_ID / CFEVAL_TENANT_ID. "
            "Explicit tenant binding is required to verify the signed-in account."
        )

    path = Path(cache_path) if cache_path is not None else default_evals_token_cache_path()
    if not path.is_file():
        raise RuntimeError(
            f"Evaluations CLI MSAL token cache not found at {path}. "
            f"Sign in explicitly as {upn} in tenant {tid} with a persistent labelled browser context "
            "before running live m365-agent evaluations; refusing to fall back to an ambient account."
        )

    try:
        raw = path.read_bytes()
    except OSError as exc:
        raise RuntimeError(
            f"Unable to read Evaluations CLI token cache at {path} ({exc}). "
            f"Sign in explicitly as {upn} in tenant {tid} and retry."
        ) from exc

    cache_obj = _decode_msal_cache_json(raw)
    if cache_obj is None:
        raise RuntimeError(
            f"Unable to parse Evaluations CLI MSAL token cache at {path} to verify account {upn} in tenant {tid}. "
            f"Sign in explicitly as {upn} in tenant {tid} with a persistent labelled browser context."
        )

    matched_user = ""
    matched_realm = ""
    matched_hid = ""
    accounts = cache_obj.get("Account")
    if isinstance(accounts, Mapping):
        for entry in accounts.values():
            if not isinstance(entry, Mapping):
                continue
            acc_user = str(entry.get("username") or "").strip()
            acc_realm = str(entry.get("realm") or "").strip()
            acc_hid = str(entry.get("home_account_id") or "").strip()
            if acc_user.casefold() == upn.casefold() and acc_realm.casefold() == tid.casefold() and acc_hid:
                matched_user = acc_user
                matched_realm = acc_realm
                matched_hid = acc_hid
                break

    if not matched_hid:
        raise RuntimeError(
            f"Evaluations CLI token cache at {path} does not contain verified account {upn} for tenant {tid}. "
            "Note: runevals 1.18/1.19 treats --account as a cache filter + WAM login_hint without validating "
            "post-interactive JWT UPNs. Sign in explicitly as the target account with a persistent labelled "
            "browser context; refusing to run under an unverified or ambient account."
        )

    now_epoch = float(now_ts) if now_ts is not None else time.time()
    hid_cf = matched_hid.casefold()
    tid_cf = tid.casefold()

    has_unexpired_at = False
    raw_access_tokens = cache_obj.get("AccessToken")
    if isinstance(raw_access_tokens, Mapping):
        for entry in raw_access_tokens.values():
            if not isinstance(entry, Mapping):
                continue
            tok_hid = str(entry.get("home_account_id") or "").strip()
            tok_realm = str(entry.get("realm") or "").strip()
            tok_secret = str(entry.get("secret") or entry.get("credential") or "").strip()
            exp_val = _parse_epoch_seconds(entry.get("expires_on"))
            if (
                tok_hid.casefold() == hid_cf
                and tok_secret
                and (not tok_realm or tok_realm.casefold() == tid_cf)
                and exp_val is not None
                and exp_val > (now_epoch + 60.0)
            ):
                has_unexpired_at = True
                break

    has_valid_rt = False
    raw_refresh_tokens = cache_obj.get("RefreshToken")
    if isinstance(raw_refresh_tokens, Mapping):
        for entry in raw_refresh_tokens.values():
            if not isinstance(entry, Mapping):
                continue
            tok_hid = str(entry.get("home_account_id") or "").strip()
            tok_realm = str(entry.get("realm") or "").strip()
            tok_secret = str(entry.get("secret") or entry.get("credential") or "").strip()
            if tok_hid.casefold() == hid_cf and tok_secret and (not tok_realm or tok_realm.casefold() == tid_cf):
                has_valid_rt = True
                break

    if not (has_unexpired_at or has_valid_rt):
        raise RuntimeError(
            f"Evaluations CLI MSAL cache at {path} has Account {upn} (home_account_id={matched_hid}) "
            f"for tenant {tid}, but no unexpired AccessToken (expires_on > now + 60) or valid RefreshToken. "
            "Because runevals 1.18/1.19 treats --account as a cache filter + WAM login_hint without validating "
            "post-interactive JWT UPNs, cfeval refuses to launch without a cached usable token for this account."
        )

    snapshot = _snapshot_msal_cache(cache_obj)
    return {
        "ok": True,
        "verified": True,
        "username": matched_user,
        "realm": matched_realm,
        "home_account_id": matched_hid,
        "has_unexpired_access_token": has_unexpired_at,
        "has_refresh_token": has_valid_rt,
        "accounts_by_id": snapshot["accounts_by_id"],
        "token_fingerprints": snapshot["token_fingerprints"],
    }


def audit_evals_cli_cache_mutation(
    before_snapshot: Mapping[str, Any],
    after_snapshot: Mapping[str, Any],
    expected_upn: str,
    tenant_id: str,
) -> list[str]:
    """Compare pre- and post-invocation MSAL snapshots; return violations if another account mutated tokens."""
    if not isinstance(after_snapshot, Mapping) or not bool(
        after_snapshot.get("verified", after_snapshot.get("ok", False))
    ):
        return ["post-run MSAL cache verification did not return a verified snapshot"]

    upn_cf = str(expected_upn or "").strip().casefold()
    tid_cf = str(tenant_id or "").strip().casefold()
    expected_hid_cf = str(before_snapshot.get("home_account_id") or "").strip().casefold()

    before_accounts_raw = before_snapshot.get("accounts_by_id")
    after_accounts_raw = after_snapshot.get("accounts_by_id")
    before_accounts: Mapping[str, Any] = before_accounts_raw if isinstance(before_accounts_raw, Mapping) else {}
    after_accounts: Mapping[str, Any] = after_accounts_raw if isinstance(after_accounts_raw, Mapping) else {}

    accounts_cf: dict[str, Mapping[str, Any]] = {}
    for src_map in (before_accounts, after_accounts):
        for hid, info in src_map.items():
            if isinstance(info, Mapping):
                accounts_cf[str(hid).strip().casefold()] = info

    def _is_expected_account(hid: str, realm: str = "") -> bool:
        hid_k = str(hid or "").strip().casefold()
        realm_k = str(realm or "").strip().casefold()
        if realm_k and realm_k != tid_cf:
            return False
        acc_info = accounts_cf.get(hid_k)
        if acc_info is not None:
            acc_u = str(acc_info.get("username") or "").strip().casefold()
            acc_r = str(acc_info.get("realm") or "").strip().casefold()
            return acc_u == upn_cf and acc_r == tid_cf
        return bool(expected_hid_cf and hid_k == expected_hid_cf)

    violations: list[str] = []

    for hid, info in after_accounts.items():
        if not isinstance(info, Mapping):
            continue
        prev_info = before_accounts.get(hid)
        if prev_info == info:
            continue
        acc_u = str(info.get("username") or "").strip()
        acc_r = str(info.get("realm") or "").strip()
        if acc_u.casefold() != upn_cf or acc_r.casefold() != tid_cf:
            violations.append(f"unexpected account entry {acc_u or hid} (realm={acc_r or 'unknown'})")

    before_fps_raw = before_snapshot.get("token_fingerprints")
    after_fps_raw = after_snapshot.get("token_fingerprints")
    before_fps: Mapping[str, Any] = before_fps_raw if isinstance(before_fps_raw, Mapping) else {}
    after_fps: Mapping[str, Any] = after_fps_raw if isinstance(after_fps_raw, Mapping) else {}

    for tok_key, tok_val in after_fps.items():
        if before_fps.get(tok_key) == tok_val:
            continue
        if isinstance(tok_val, Mapping):
            tok_hid = str(tok_val.get("home_account_id") or "").strip()
            tok_realm = str(tok_val.get("realm") or "").strip()
        else:
            tok_hid = ""
            tok_realm = ""
        if not _is_expected_account(tok_hid, tok_realm):
            acc_meta = accounts_cf.get(tok_hid.casefold())
            acc_label = str(acc_meta.get("username") or "").strip() if acc_meta else (tok_hid or str(tok_key))
            violations.append(f"unexpected token mutation for {acc_label} (realm={tok_realm or 'unknown'})")

    return violations


def _attributions_from_citations(citations: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    attributions: list[dict[str, Any]] = []
    for cite in citations:
        if not isinstance(cite, Mapping):
            continue
        name = str(cite.get("name") or cite.get("title") or "").strip()
        url = _citation_url(cite)
        att: dict[str, Any] = {
            "attributionType": "citation",
            "attributionSource": "model",
            "providerDisplayName": name,
            "seeMoreWebUrl": url,
        }
        if cite.get("kind"):
            att["kind"] = str(cite["kind"])
        if cite.get("id"):
            att["id"] = str(cite["id"])
        attributions.append(att)
    return attributions


def _parse_record_timestamps(
    rec: Mapping[str, Any],
    *,
    fallback_start: datetime,
    fallback_end: datetime,
) -> tuple[datetime, datetime]:
    raw_start = rec.get("started_utc")
    raw_end = rec.get("ended_utc")
    start_dt = parse_iso(str(raw_start)) if raw_start else fallback_start
    end_dt = parse_iso(str(raw_end)) if raw_end else fallback_end
    if end_dt < start_dt:
        end_dt = start_dt
    return start_dt, end_dt


def _load_bundled_evaluator_class(eval_py_path: Path) -> type[Any]:
    mod_name = f"_cfeval_bundled_det_{abs(hash(str(eval_py_path.resolve())))}"
    spec = importlib.util.spec_from_file_location(mod_name, eval_py_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Could not load bundled evaluator from {eval_py_path}")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[mod_name] = mod
    spec.loader.exec_module(mod)
    cls: type[Any] = mod.CfevalDeterministicEvaluator
    return cls


def _build_ask_row_from_record(
    *,
    run_id: str,
    ask_id: str,
    q: Any,
    attempt: int,
    rec: Mapping[str, Any],
    explain_mode: str,
    test_user: str,
    target_name: str,
    persona: str,
    fallback_start: datetime,
    fallback_end: datetime,
) -> dict[str, Any]:
    from ..pipeline import ask_row

    started, ended = _parse_record_timestamps(rec, fallback_start=fallback_start, fallback_end=fallback_end)
    acquisition_ok = bool(rec.get("acquisition_ok", True))
    http_status = int(rec.get("http_status") or (200 if acquisition_ok else 502))
    error = "" if acquisition_ok else str(rec.get("error") or "M365 agent request failed")
    answer_text = str(rec.get("answer") or "") if acquisition_ok else ""
    attributions = _attributions_from_citations(rec.get("citations") or []) if acquisition_ok else []
    lat = rec.get("latency_ms")
    latency_ms = float(lat) if lat is not None else round(max(0.0, (ended - started).total_seconds() * 1000.0), 1)
    ext_scores = rec.get("external_scores")
    external_scores = dict(ext_scores) if isinstance(ext_scores, Mapping) and ext_scores else None

    turn = _M365Turn(
        question=str(getattr(q, "question", "") or rec.get("question") or ""),
        answer_text=answer_text,
        attributions=attributions,
        conversation_id=str(rec.get("conversation_id") or f"{target_name}-{q.id}-{attempt}"),
        started=started,
        ended=ended,
        latency_ms=latency_ms,
        why_text=str(rec.get("why") or ""),
        why_json=dict(rec["why_json"]) if isinstance(rec.get("why_json"), Mapping) else None,
        http_status=http_status,
        error=error,
        tool_calls=list(rec.get("tool_calls") or []),
        external_scores=external_scores,
    )
    return ask_row(
        run_id,
        ask_id,
        q,
        attempt,
        turn,
        explain_mode,
        test_user,
        target=target_name,
        persona=persona,
    )


def _build_error_ask_row(
    *,
    run_id: str,
    ask_id: str,
    q: Any,
    attempt: int,
    explain_mode: str,
    test_user: str,
    target_name: str,
    persona: str,
    started: datetime,
    ended: datetime,
    http_status: int,
    error: str,
) -> dict[str, Any]:
    from ..pipeline import ask_row

    turn = _M365Turn(
        question=str(getattr(q, "question", "") or ""),
        answer_text="",
        attributions=[],
        conversation_id="",
        started=started,
        ended=ended,
        latency_ms=round(max(0.0, (ended - started).total_seconds() * 1000.0), 1),
        http_status=http_status,
        error=error,
        external_scores=None,
    )
    return ask_row(
        run_id,
        ask_id,
        q,
        attempt,
        turn,
        explain_mode,
        test_user,
        target=target_name,
        persona=persona,
    )


def _atomic_write_json(path: Path, payload: Mapping[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=str(path.parent),
            prefix=f".{path.name}.",
            suffix=".tmp",
            delete=False,
        ) as fh:
            fh.write(json.dumps(payload, indent=2, ensure_ascii=False) + "\n")
            fh.flush()
            os.fsync(fh.fileno())
            tmp_path = Path(fh.name)
        os.replace(tmp_path, path)
    except Exception:
        if tmp_path is not None and tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass
        raise


def _atomic_copy_file(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    data = src.read_bytes()
    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="wb",
            dir=str(dst.parent),
            prefix=f".{dst.name}.",
            suffix=".tmp",
            delete=False,
        ) as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
            tmp_path = Path(fh.name)
        os.replace(tmp_path, dst)
    except Exception:
        if tmp_path is not None and tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass
        raise


def _load_batch_state(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {"version": 1, "batches": {}}
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(raw, dict) and isinstance(raw.get("batches"), dict):
            return raw
    except Exception:
        pass
    return {"version": 1, "batches": {}}


def _find_reconcilable_checkpoints(
    batch_state: Mapping[str, Any],
    *,
    project_dir: Path,
    persona: str,
    attempt: int,
    question_ids: Sequence[str],
) -> list[tuple[Mapping[str, Any], Path]]:
    batches_map = batch_state.get("batches")
    if not isinstance(batches_map, Mapping):
        return []
    wanted_persona = normalize_persona_name(persona) or "default"
    needed_ids = set(question_ids)
    found: list[tuple[Mapping[str, Any], Path]] = []
    for entry in batches_map.values():
        if not isinstance(entry, Mapping):
            continue
        status = str(entry.get("status") or "").strip().lower()
        if status not in ("completed", "partial"):
            continue
        entry_persona = normalize_persona_name(str(entry.get("persona") or "")) or "default"
        if entry_persona != wanted_persona:
            continue
        if int(entry.get("attempt") or 0) != int(attempt):
            continue
        raw_completed = entry.get("completed_question_ids")
        if isinstance(raw_completed, list):
            entry_ok_ids = {str(x) for x in raw_completed if str(x)}
        elif status == "completed":
            entry_ok_ids = {str(x) for x in (entry.get("question_ids") or []) if str(x)}
        else:
            entry_ok_ids = set()
        if not (needed_ids & entry_ok_ids):
            continue
        raw_res = str(entry.get("result_file") or "").strip()
        if not raw_res:
            continue
        res_path = Path(raw_res)
        if not res_path.is_absolute():
            res_path = (project_dir / res_path).resolve()
        if res_path.is_file() and res_path.stat().st_size > 0:
            found.append((entry, res_path))
    return found


def _match_batch_records(
    loaded: Sequence[Mapping[str, Any]],
    batch_questions: Sequence[Any],
) -> dict[str, Mapping[str, Any]]:
    """Strictly match loaded CLI records to questions without letting explicit IDs fall back to prompt text."""
    prompt_counts = Counter(_norm_q_key(str(getattr(q, "question", "") or "")) for q in batch_questions)
    consumed: set[int] = set()
    matched: dict[str, Mapping[str, Any]] = {}

    for q in batch_questions:
        for idx, rec in enumerate(loaded):
            if idx in consumed:
                continue
            rqid = str(rec.get("question_id") or "").strip()
            if rqid and rqid == q.id:
                matched[q.id] = rec
                consumed.add(idx)
                break

    for q in batch_questions:
        if q.id in matched:
            continue
        q_prompt = _norm_q_key(str(getattr(q, "question", "") or ""))
        if not q_prompt or prompt_counts[q_prompt] != 1:
            continue
        for idx, rec in enumerate(loaded):
            if idx in consumed:
                continue
            rqid = str(rec.get("question_id") or "").strip()
            has_explicit = bool(rec.get("has_explicit_question_id", bool(rqid)))
            if has_explicit or rqid:
                continue
            if _norm_q_key(str(rec.get("question") or "")) == q_prompt:
                matched[q.id] = rec
                consumed.add(idx)
                break

    return matched


class M365AgentTarget:
    """Evaluates deployed M365 Copilot declarative agents by agent ID via Work IQ Dev Tools (wiqd) or pinned runevals."""  # noqa: E501

    name: str = "m365-agent"
    surface: str = "m365-agent-eval"
    supports_engine_trace: bool = True
    experimental: bool = False

    def __init__(
        self,
        *,
        agent_id: str = "",
        tenant_id: str = "",
        driver: str = "auto",
        cli_version: str = "1.19.0",
        judge_backend: str = "auto",
        personas_config: str | Path | None = None,
        one_prompt_per_call: bool = False,
        mock: bool = False,
        profile: str = "baseline",
        seed: int = 7,
        questions: Sequence[Any] = (),
        clock: Any = None,
        settings: Any = None,
        subprocess_runner: Callable[..., Any] | None = None,
        account_verifier: Callable[[str, str], Any] | None = None,
        post_account_verifier: Callable[[str, str], Any] | None = None,
        token_cache_path: str | Path | None = None,
        subprocess_timeout_s: float = 600.0,
        env_name: str = "dev",
        monitoring: Any = None,
        test_user: str = "",
    ) -> None:
        self.agent_id = str(agent_id or "").strip()
        self.tenant_id = str(tenant_id or "").strip()
        self.driver = str(driver or "auto").strip()
        self.cli_version = str(cli_version or "1.19.0").strip()
        self.judge_backend = str(judge_backend or "auto").strip()
        self.personas_config = personas_config
        self.one_prompt_per_call = bool(one_prompt_per_call)
        self.mock = bool(mock)
        self.profile = str(profile or "baseline")
        self.seed = int(seed)
        self.questions = list(questions)
        self.clock = clock or SystemClock()
        self.settings = settings
        self.subprocess_runner = subprocess_runner
        self.account_verifier = account_verifier
        self.post_account_verifier = post_account_verifier
        self.token_cache_path = token_cache_path
        self.subprocess_timeout_s = float(subprocess_timeout_s)
        self.env_name = str(env_name or "dev")
        self.test_user = str(test_user or "").strip()
        self.monitoring = (
            monitoring
            if monitoring is not None
            else (InMemoryMonitoringSource(clock=self.clock) if self.mock else None)
        )
        self.last_timing_granularity: dict[str, str] = {}
        self._recorded: list[FabricQuery] = []
        self._mock_world: Any = None

    def ask(
        self,
        question: str | Any,
        explain_mode: str = "followup",
        *,
        attempt: int = 1,
        persona: str = "",
    ) -> AskResult:
        if not self.mock:
            raise RuntimeError(
                "M365AgentTarget runs via EvalHarness batch collection; use cfeval run --target m365-agent"
            )
        from ..mock import MockWorld

        if self._mock_world is None:
            self._mock_world = MockWorld(
                self.clock,
                self.questions,
                profile=self.profile,
                seed=self.seed,
                test_user=self.test_user or "eval.tester@contoso.com",
            )
        raw_prompt = str(getattr(question, "question", question) or "")
        before_logs = len(self._mock_world.logs)
        res: AskResult = self._mock_world.ask(raw_prompt, explain_mode="off")
        if isinstance(self.monitoring, InMemoryMonitoringSource):
            for entry in self._mock_world.logs[before_logs:]:
                fq = entry["query"]
                self._recorded.append(fq)
                self.monitoring.record(fq)
        return res

    def recorded_queries(self) -> list[FabricQuery]:
        return list(self._recorded)

    def collect_batch(
        self,
        *,
        run_id: str,
        run_folder: Path,
        questions: Sequence[Any],
        repeats: int = 1,
        explain_mode: str = "off",
        resume_existing: Mapping[tuple[str, int], dict[str, Any]] | None = None,
        max_wall_seconds: float | None = None,
        clock: Any = None,
        telemetry: Any = None,
        sink: Any = None,
        log: Callable[[str], Any] = print,
        persona_filter: str = "",
        resume: bool = False,
    ) -> list[dict[str, Any]]:
        clk = clock or self.clock
        self.last_timing_granularity = {}
        personas_map = _safe_load_personas(self.personas_config)
        resumed_map = dict(resume_existing or {})
        batches = plan_m365_agent_batches(
            questions,
            repeats=repeats,
            persona=persona_filter,
            personas_map=personas_map,
            resume_existing=set(resumed_map.keys()),
            one_prompt_per_call=self.one_prompt_per_call,
        )

        project_dir = (Path(run_folder) / "m365-evals").resolve()
        (project_dir / "evals").mkdir(parents=True, exist_ok=True)
        (project_dir / "results").mkdir(parents=True, exist_ok=True)
        bundled_dir = bundle_m365_custom_evaluator(project_dir / "custom-evaluators")

        asks: list[dict[str, Any]] = []
        # Emit already-completed resumed asks first so the run stays complete.
        for att in range(1, max(1, int(repeats)) + 1):
            for q in questions:
                prev = resumed_map.get((q.id, att))
                if prev is not None:
                    asks.append(prev)

        if self.mock:
            asks.extend(
                self._collect_mock_batches(
                    run_id=run_id,
                    evals_dir=project_dir,
                    bundled_dir=bundled_dir,
                    batches=batches,
                    questions=questions,
                    personas_map=personas_map,
                    explain_mode=explain_mode,
                    max_wall_seconds=max_wall_seconds,
                    clock=clk,
                    telemetry=telemetry,
                    sink=sink,
                    log=log,
                )
            )
            return asks

        asks.extend(
            self._collect_live_batches(
                run_id=run_id,
                evals_dir=project_dir,
                batches=batches,
                personas_map=personas_map,
                explain_mode=explain_mode,
                max_wall_seconds=max_wall_seconds,
                clock=clk,
                telemetry=telemetry,
                sink=sink,
                log=log,
                resume=bool(resume),
            )
        )
        return asks

    def _collect_mock_batches(
        self,
        *,
        run_id: str,
        evals_dir: Path,
        bundled_dir: Path,
        batches: Sequence[PlannedBatch],
        questions: Sequence[Any],
        personas_map: Mapping[str, PersonaSpec],
        explain_mode: str,
        max_wall_seconds: float | None,
        clock: Any,
        telemetry: Any,
        sink: Any,
        log: Callable[[str], Any],
    ) -> list[dict[str, Any]]:
        from ..mock import MockWorld

        project_dir = evals_dir.resolve()
        datasets_dir = project_dir / "evals"
        results_dir = project_dir / "results"
        datasets_dir.mkdir(parents=True, exist_ok=True)
        results_dir.mkdir(parents=True, exist_ok=True)

        eval_cls = _load_bundled_evaluator_class(bundled_dir / "cfeval_deterministic.py")
        world = MockWorld(
            clock,
            questions,
            profile=self.profile,
            seed=self.seed,
            test_user=self.test_user or "eval.tester@contoso.com",
        )
        collected: list[dict[str, Any]] = []
        t0 = clock.monotonic()

        for batch_idx, batch in enumerate(batches):
            if batch_idx > 0 and hasattr(clock, "advance"):
                clock.advance(15.0)
            if max_wall_seconds is not None and (clock.monotonic() - t0) >= max_wall_seconds:
                log(
                    "Stopping m365-agent collection: elapsed %.1fs reached max_wall_seconds (%.1fs)."
                    % (clock.monotonic() - t0, max_wall_seconds)
                )
                break

            spec = personas_map.get(batch.persona)
            eff_upn = (
                (spec.default_upn if spec and spec.default_upn else "")
                or batch.expected_upn
                or self.test_user
                or f"eval.{batch.persona}@contoso.com"
            )
            world.test_user = eff_upn

            suffix = f"-{batch.questions[0].id}" if batch.one_prompt_per_call else ""
            dataset_file = datasets_dir / f"evals.{batch.persona}-run{batch.attempt}{suffix}.json"
            result_file = results_dir / f"{batch.persona}-run{batch.attempt}{suffix}.json"
            write_m365_copilot_eval_document(
                batch.questions,
                dataset_file,
                golden_name=f"{batch.persona}.yaml",
                persona=batch.persona,
            )

            batch_start = clock.now()
            result_items: list[dict[str, Any]] = []
            for q in batch.questions:
                before_logs = len(world.logs)
                res = world.ask(q.question, explain_mode="off")
                if isinstance(self.monitoring, InMemoryMonitoringSource):
                    for log_entry in world.logs[before_logs:]:
                        fq = log_entry["query"]
                        self._recorded.append(fq)
                        self.monitoring.record(fq)

                item_def = _m365_eval_item(q, batch.persona)
                opts = item_def["evaluators"]["cfeval_deterministic"]["options"]
                exp_resp = _format_expected_response(q)
                answer_text = res.answer.text if (res.ok and res.answer is not None) else ""
                attributions = list(res.answer.attributions or []) if (res.ok and res.answer is not None) else []
                item_citations = [
                    {
                        "title": str(att.get("providerDisplayName") or ""),
                        "url": str(att.get("seeMoreWebUrl") or ""),
                    }
                    for att in attributions
                    if att.get("providerDisplayName") or att.get("seeMoreWebUrl")
                ]

                item_payload: dict[str, Any] = {
                    "prompt": q.question,
                    "response": answer_text,
                    "tags": item_def["tags"],
                    "extensions": item_def["extensions"],
                    "diagnostics": {
                        "conversationId": res.conversation_id,
                        "latencyMs": res.answer.latency_ms if res.answer is not None else 0.0,
                    },
                }
                if exp_resp:
                    item_payload["expected_response"] = exp_resp

                if not res.ok:
                    item_payload["status"] = "error"
                    item_payload["error"] = {"code": "agentRequestFailed", "message": res.error}
                    item_payload["scores"] = {}
                else:
                    evaluator = eval_cls(threshold=1, options=opts)
                    det_out = evaluator(prompt=q.question, response=answer_text, expected_response=exp_resp)
                    scores_obj: dict[str, Any] = {}
                    if "error" in det_out:
                        scores_obj["cfeval_deterministic"] = {"error": str(det_out["error"])}
                        item_payload["status"] = "error"
                        item_payload["error"] = {"code": "evaluatorsFailed", "message": str(det_out["error"])}
                    else:
                        sc_num = float(det_out.get("score", 0.0))
                        scores_obj["cfeval_deterministic"] = {
                            "score": sc_num,
                            "result": "pass" if sc_num >= 1.0 else "fail",
                            "reason": str(det_out.get("reason") or ""),
                        }
                        item_payload["status"] = "completed"
                    scores_obj["Citations"] = {
                        "score": 1.0 if item_citations else 0.0,
                        "result": "pass" if item_citations else "fail",
                        "citations": item_citations,
                    }
                    item_payload["scores"] = scores_obj

                result_items.append(item_payload)

            batch_end = clock.now()
            results_doc = {
                "schemaVersion": M365_EVAL_SCHEMA_VERSION,
                "metadata": {
                    "evaluatedAt": iso(batch_end),
                    "agentId": self.agent_id or "T_contoso-mock.declarativeAgent",
                    "cliVersion": self.cli_version,
                    "account": eff_upn,
                    "extensions": {"com.cfeval": {"persona": batch.persona}},
                },
                "items": result_items,
            }
            result_file.write_text(json.dumps(results_doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

            gran = "per_ask" if (batch.one_prompt_per_call or len(batch.questions) == 1) else "batch_window"
            parsed = load_m365_copilot_eval_results(
                result_file,
                persona=batch.persona,
                attempt=batch.attempt,
                window_start=iso(batch_start),
                window_end=iso(batch_end),
                questions=batch.questions,
                timing_granularity=gran,
            )
            matched_by_qid = _match_batch_records(parsed, batch.questions)

            for q in batch.questions:
                ask_id = f"{run_id}-{q.id}-{batch.attempt}"
                rec = matched_by_qid.get(q.id)
                if rec is None:
                    row = _build_error_ask_row(
                        run_id=run_id,
                        ask_id=ask_id,
                        q=q,
                        attempt=batch.attempt,
                        explain_mode=explain_mode,
                        test_user=eff_upn,
                        target_name=self.name,
                        persona=batch.persona,
                        started=batch_start,
                        ended=batch_end,
                        http_status=500,
                        error="Missing result item from simulated m365-agent batch",
                    )
                    self.last_timing_granularity[ask_id] = gran
                else:
                    row = _build_ask_row_from_record(
                        run_id=run_id,
                        ask_id=ask_id,
                        q=q,
                        attempt=batch.attempt,
                        rec=rec,
                        explain_mode=explain_mode,
                        test_user=eff_upn,
                        target_name=self.name,
                        persona=batch.persona,
                        fallback_start=batch_start,
                        fallback_end=batch_end,
                    )
                    self.last_timing_granularity[ask_id] = str(rec.get("timing_granularity") or gran)
                if sink is not None:
                    sink.write("EvalAsk", [row])
                collected.append(row)
                log(
                    "[m365-agent mock] %s (persona=%s try=%d) %s  %s"
                    % (
                        q.id,
                        batch.persona,
                        batch.attempt,
                        "ok " if row["Status"] == "ok" else "ERR",
                        (row["ArtifactNames"] or row["Error"] or "(no citations)")[:70],
                    )
                )

        return collected

    def _collect_live_batches(
        self,
        *,
        run_id: str,
        evals_dir: Path,
        batches: Sequence[PlannedBatch],
        personas_map: Mapping[str, PersonaSpec],
        explain_mode: str,
        max_wall_seconds: float | None,
        clock: Any,
        telemetry: Any,
        sink: Any,
        log: Callable[[str], Any],
        resume: bool = False,
    ) -> list[dict[str, Any]]:
        project_dir = evals_dir.resolve()
        datasets_dir = project_dir / "evals"
        results_dir = project_dir / "results"
        datasets_dir.mkdir(parents=True, exist_ok=True)
        results_dir.mkdir(parents=True, exist_ok=True)
        batch_state_path = project_dir / "batch_state.json"
        batch_state = _load_batch_state(batch_state_path)

        collected: list[dict[str, Any]] = []
        pending_batches: list[PlannedBatch] = []

        # On --resume, reconcile already-succeeded per-ask acquisitions from durable checkpoints;
        # leave failed/missing acquisitions eligible for explicit resume without resending succeeded asks.
        for batch in batches:
            if resume:
                q_ids = [q.id for q in batch.questions]
                ckpts = _find_reconcilable_checkpoints(
                    batch_state,
                    project_dir=project_dir,
                    persona=batch.persona,
                    attempt=batch.attempt,
                    question_ids=q_ids,
                )
                reconciled_qids: set[str] = set()
                for entry, res_path in ckpts:
                    remaining_for_ckpt = [q for q in batch.questions if q.id not in reconciled_qids]
                    if not remaining_for_ckpt:
                        break
                    gran_ckpt = str(
                        entry.get("timing_granularity")
                        or ("per_ask" if (batch.one_prompt_per_call or len(batch.questions) == 1) else "batch_window")
                    )
                    w_start_str = str(entry.get("window_start") or "")
                    w_end_str = str(entry.get("window_end") or "")
                    try:
                        loaded_ckpt = load_m365_copilot_eval_results(
                            res_path,
                            persona=batch.persona,
                            attempt=batch.attempt,
                            window_start=w_start_str or None,
                            window_end=w_end_str or None,
                            questions=batch.questions,
                            timing_granularity=gran_ckpt,
                        )
                        matched_ckpt = _match_batch_records(loaded_ckpt, remaining_for_ckpt)
                    except Exception:
                        matched_ckpt = {}
                    ok_ckpt = {qid: rec for qid, rec in matched_ckpt.items() if bool(rec.get("acquisition_ok", True))}
                    if not ok_ckpt:
                        continue
                    fb_start = parse_iso(w_start_str) or clock.now()
                    fb_end = parse_iso(w_end_str) or fb_start
                    spec = personas_map.get(batch.persona)
                    ckpt_user = str(entry.get("account") or "").strip()
                    if not ckpt_user and spec is not None:
                        try:
                            ckpt_user = resolve_persona_upn(spec, allow_synthetic_default=False)
                        except ValueError:
                            ckpt_user = spec.default_upn
                    ckpt_user = ckpt_user or batch.expected_upn or self.test_user
                    for q in remaining_for_ckpt:
                        rec = ok_ckpt.get(q.id)
                        if rec is None:
                            continue
                        ask_id = f"{run_id}-{q.id}-{batch.attempt}"
                        row = _build_ask_row_from_record(
                            run_id=run_id,
                            ask_id=ask_id,
                            q=q,
                            attempt=batch.attempt,
                            rec=rec,
                            explain_mode=explain_mode,
                            test_user=str(rec.get("user") or "").strip() or ckpt_user,
                            target_name=self.name,
                            persona=batch.persona,
                            fallback_start=fb_start,
                            fallback_end=fb_end,
                        )
                        self.last_timing_granularity[ask_id] = str(rec.get("timing_granularity") or gran_ckpt)
                        if sink is not None:
                            sink.write("EvalAsk", [row])
                        collected.append(row)
                        reconciled_qids.add(q.id)
                    log(
                        "[m365-agent resume] reconciled %s try=%d (%d/%d succeeded questions) from %s"
                        % (batch.persona, batch.attempt, len(ok_ckpt), len(batch.questions), res_path.name)
                    )
                remaining_qs = [q for q in batch.questions if q.id not in reconciled_qids]
                if not remaining_qs:
                    continue
                if len(remaining_qs) < len(batch.questions):
                    pending_batches.append(
                        PlannedBatch(
                            persona=batch.persona,
                            attempt=batch.attempt,
                            questions=tuple(remaining_qs),
                            expected_upn=batch.expected_upn,
                            batch_index=batch.batch_index,
                            one_prompt_per_call=batch.one_prompt_per_call,
                        )
                    )
                    continue
            pending_batches.append(batch)

        if not pending_batches:
            return collected

        if not self.agent_id:
            raise RuntimeError(
                "M365AgentTarget live execution requires CFEVAL_M365_AGENT_ID "
                "(for example T_contoso-sales.declarativeAgent or U_<guid>)."
            )
        if not self.tenant_id:
            raise RuntimeError("M365AgentTarget live execution requires TENANT_ID / CFEVAL_TENANT_ID.")

        eff_driver = resolve_evals_driver(self.driver)
        eff_judge = resolve_evals_judge_backend(self.judge_backend, driver=eff_driver, settings=self.settings)

        def _default_cache_verifier(upn_arg: str, tid_arg: str) -> dict[str, Any]:
            return verify_evals_cli_account(upn_arg, tid_arg, cache_path=self.token_cache_path)

        base_verifier: Callable[[str, str], Any] = self.account_verifier or _default_cache_verifier

        # Fail-closed per-persona identity resolution and MSAL cache verification BEFORE any subprocess runs.
        verified_upns: dict[str, str] = {}
        pre_snapshots: dict[str, Any] = {}
        for batch in pending_batches:
            if batch.persona in verified_upns:
                continue
            spec = personas_map.get(batch.persona)
            if spec is None:
                cfg_label = self.personas_config or "config/personas.yaml"
                raise RuntimeError(
                    f"Persona {batch.persona!r} is not defined in personas config ({cfg_label}). "
                    "Define it with a real sign_in_env variable before live m365-agent execution."
                )
            upn = resolve_persona_upn(spec, allow_synthetic_default=False)
            pre_snapshots[batch.persona] = base_verifier(upn, self.tenant_id)
            verified_upns[batch.persona] = upn

        def _has_cache_snapshot(snap: Any) -> bool:
            return isinstance(snap, Mapping) and ("token_fingerprints" in snap or "accounts_by_id" in snap)

        post_verifier: Callable[[str, str], Any] | None = None
        if self.post_account_verifier is not None:
            post_verifier = self.post_account_verifier
        elif self.account_verifier is None or any(_has_cache_snapshot(s) for s in pre_snapshots.values()):
            post_verifier = base_verifier

        runner = self.subprocess_runner or subprocess.run
        t0 = clock.monotonic()
        subprocs_run = 0

        for batch in pending_batches:
            elapsed = clock.monotonic() - t0
            if max_wall_seconds is not None and elapsed >= max_wall_seconds:
                log(
                    "Stopping m365-agent collection: elapsed %.1fs reached max_wall_seconds (%.1fs)."
                    % (elapsed, max_wall_seconds)
                )
                break

            eff_upn = verified_upns[batch.persona]
            suffix = f"-{batch.questions[0].id}" if batch.one_prompt_per_call else ""
            batch_key = f"{batch.persona}:run{batch.attempt}{suffix}"
            prompts_file = datasets_dir / f"evals.{batch.persona}-run{batch.attempt}{suffix}.json"
            canonical_output = results_dir / f"{batch.persona}-run{batch.attempt}{suffix}.json"
            inv_token = uuid.uuid4().hex[:8]
            invocation_output = results_dir / f"{batch.persona}-run{batch.attempt}{suffix}-inv-{inv_token}.json"
            while invocation_output.exists():
                inv_token = uuid.uuid4().hex[:8]
                invocation_output = results_dir / f"{batch.persona}-run{batch.attempt}{suffix}-inv-{inv_token}.json"

            write_m365_copilot_eval_document(
                batch.questions,
                prompts_file,
                golden_name=f"{batch.persona}.yaml",
                persona=batch.persona,
            )

            if eff_driver == "wiqd":
                cmd = build_wiqd_command(
                    project_dir=project_dir,
                    agent_id=self.agent_id,
                    prompts_file=prompts_file,
                    output_file=invocation_output,
                    account=eff_upn,
                    concurrency=1,
                    judge_backend=eff_judge,
                    env_name=self.env_name,
                )
            else:
                cmd = build_runevals_command(
                    prompts_file=prompts_file,
                    agent_id=self.agent_id,
                    output_file=invocation_output,
                    cli_version=self.cli_version,
                    account=eff_upn,
                    concurrency=1,
                    judge_backend=eff_judge,
                )

            env = dict(os.environ)
            env["TENANT_ID"] = self.tenant_id
            env["M365_AGENT_ID"] = self.agent_id
            if eff_judge == "azure" and self.settings is not None:
                proj_ep = getattr(self.settings, "foundry_project_endpoint", "") or getattr(
                    self.settings, "foundry_resource_endpoint", ""
                )
                model_name = getattr(self.settings, "foundry_eval_deployment", "") or getattr(
                    self.settings, "judge_deployment", ""
                )
                if proj_ep:
                    env.setdefault("AZURE_AI_PROJECT_ENDPOINT", str(proj_ep))
                if model_name:
                    env.setdefault("AZURE_AI_MODEL_NAME", str(model_name))

            remaining_timeout = self.subprocess_timeout_s
            if max_wall_seconds is not None:
                remaining_timeout = min(self.subprocess_timeout_s, max(1.0, max_wall_seconds - elapsed))

            pre_snap = pre_snapshots.get(batch.persona)
            if post_verifier is not None and subprocs_run > 0:
                pre_snap = base_verifier(eff_upn, self.tenant_id)
                pre_snapshots[batch.persona] = pre_snap

            window_start = clock.now()
            returncode = 0
            proc_err = ""
            http_err_status = 500
            # Zero automatic retries: each CLI call spends real Copilot credits.
            try:
                proc = runner(
                    cmd,
                    capture_output=True,
                    text=True,
                    timeout=remaining_timeout,
                    env=env,
                    cwd=str(project_dir),
                )
                returncode = int(getattr(proc, "returncode", 0))
                if returncode != 0:
                    stderr_snippet = str(getattr(proc, "stderr", "") or getattr(proc, "stdout", "") or "").strip()[:500]
                    proc_err = f"{eff_driver} exited with code {returncode}" + (
                        f": {stderr_snippet}" if stderr_snippet else ""
                    )
            except subprocess.TimeoutExpired:
                returncode = -1
                http_err_status = 504
                proc_err = f"{eff_driver} timed out after {remaining_timeout:.1f}s"
            except Exception as exc:
                returncode = -1
                proc_err = f"{eff_driver} invocation failed: {exc}"
            subprocs_run += 1
            window_end = clock.now()

            gran = "per_ask" if (batch.one_prompt_per_call or len(batch.questions) == 1) else "batch_window"

            identity_err = ""
            if post_verifier is not None:
                try:
                    post_snap = post_verifier(eff_upn, self.tenant_id)
                    violations = audit_evals_cli_cache_mutation(
                        pre_snap if isinstance(pre_snap, Mapping) else {},
                        post_snap if isinstance(post_snap, Mapping) else {},
                        eff_upn,
                        self.tenant_id,
                    )
                    if violations:
                        identity_err = (
                            "Identity verification failed: MSAL cache modified for unexpected account during batch; "
                            f"refusing to attribute answers to {batch.persona} ({'; '.join(violations)})"
                        )
                    else:
                        pre_snapshots[batch.persona] = post_snap
                except Exception as exc:
                    identity_err = (
                        "Identity verification failed: MSAL cache modified for unexpected account during batch; "
                        f"refusing to attribute answers to {batch.persona} (post-run cache check error: {exc})"
                    )

            matched_by_qid: dict[str, Mapping[str, Any]] = {}
            parse_err = ""
            if identity_err:
                http_err_status = 401
                batch_state.setdefault("batches", {})[batch_key] = {
                    "persona": batch.persona,
                    "attempt": batch.attempt,
                    "status": "failed",
                    "result_file": "",
                    "window_start": iso(window_start),
                    "window_end": iso(window_end),
                    "question_ids": [q.id for q in batch.questions],
                    "timing_granularity": gran,
                    "account": eff_upn,
                    "error": identity_err,
                }
                _atomic_write_json(batch_state_path, batch_state)
            else:
                # Only read the fresh invocation_output file; never fall back to a pre-existing canonical_output.
                if invocation_output.is_file() and invocation_output.stat().st_size > 0:
                    try:
                        loaded = load_m365_copilot_eval_results(
                            invocation_output,
                            persona=batch.persona,
                            attempt=batch.attempt,
                            window_start=iso(window_start),
                            window_end=iso(window_end),
                            questions=batch.questions,
                            timing_granularity=gran,
                        )
                        matched_by_qid = _match_batch_records(loaded, batch.questions)
                    except Exception as exc:
                        parse_err = f"Failed to parse {eff_driver} results file {invocation_output.name}: {exc}"
                        if not proc_err:
                            proc_err = parse_err

                ok_qids = [
                    q.id
                    for q in batch.questions
                    if q.id in matched_by_qid and bool(matched_by_qid[q.id].get("acquisition_ok", True))
                ]
                failed_qids = [q.id for q in batch.questions if q.id not in set(ok_qids)]
                if not parse_err and ok_qids and not failed_qids:
                    _atomic_copy_file(invocation_output, canonical_output)
                    batch_state.setdefault("batches", {})[batch_key] = {
                        "persona": batch.persona,
                        "attempt": batch.attempt,
                        "status": "completed",
                        "result_file": canonical_output.relative_to(project_dir).as_posix(),
                        "window_start": iso(window_start),
                        "window_end": iso(window_end),
                        "question_ids": [q.id for q in batch.questions],
                        "completed_question_ids": ok_qids,
                        "failed_question_ids": [],
                        "timing_granularity": gran,
                        "account": eff_upn,
                    }
                    _atomic_write_json(batch_state_path, batch_state)
                elif not parse_err and ok_qids:
                    partial_ckpt = results_dir / f"{batch.persona}-run{batch.attempt}{suffix}-partial-{inv_token}.json"
                    _atomic_copy_file(invocation_output, partial_ckpt)
                    batch_state.setdefault("batches", {})[f"{batch_key}:inv-{inv_token}"] = {
                        "persona": batch.persona,
                        "attempt": batch.attempt,
                        "status": "partial",
                        "result_file": partial_ckpt.relative_to(project_dir).as_posix(),
                        "window_start": iso(window_start),
                        "window_end": iso(window_end),
                        "question_ids": [q.id for q in batch.questions],
                        "completed_question_ids": ok_qids,
                        "failed_question_ids": failed_qids,
                        "timing_granularity": gran,
                        "account": eff_upn,
                        "error": proc_err or f"failed acquisition for {', '.join(failed_qids)}",
                    }
                    _atomic_write_json(batch_state_path, batch_state)
                else:
                    batch_state.setdefault("batches", {})[batch_key] = {
                        "persona": batch.persona,
                        "attempt": batch.attempt,
                        "status": "failed",
                        "result_file": "",
                        "window_start": iso(window_start),
                        "window_end": iso(window_end),
                        "question_ids": [q.id for q in batch.questions],
                        "completed_question_ids": [],
                        "failed_question_ids": [q.id for q in batch.questions],
                        "timing_granularity": gran,
                        "account": eff_upn,
                        "error": proc_err or parse_err or "all batch acquisitions failed",
                    }
                    _atomic_write_json(batch_state_path, batch_state)

            for q in batch.questions:
                ask_id = f"{run_id}-{q.id}-{batch.attempt}"
                matched_rec = None if identity_err else matched_by_qid.get(q.id)
                if matched_rec is not None:
                    row = _build_ask_row_from_record(
                        run_id=run_id,
                        ask_id=ask_id,
                        q=q,
                        attempt=batch.attempt,
                        rec=matched_rec,
                        explain_mode=explain_mode,
                        test_user=eff_upn,
                        target_name=self.name,
                        persona=batch.persona,
                        fallback_start=window_start,
                        fallback_end=window_end,
                    )
                    self.last_timing_granularity[ask_id] = str(matched_rec.get("timing_granularity") or gran)
                else:
                    err_msg = identity_err or proc_err or f"{eff_driver} did not produce a result for question {q.id}"
                    row = _build_error_ask_row(
                        run_id=run_id,
                        ask_id=ask_id,
                        q=q,
                        attempt=batch.attempt,
                        explain_mode=explain_mode,
                        test_user=eff_upn,
                        target_name=self.name,
                        persona=batch.persona,
                        started=window_start,
                        ended=window_end,
                        http_status=http_err_status,
                        error=err_msg,
                    )
                    self.last_timing_granularity[ask_id] = gran

                if sink is not None:
                    sink.write("EvalAsk", [row])
                collected.append(row)
                log(
                    "[m365-agent %s] %s (persona=%s try=%d) %s  %s"
                    % (
                        eff_driver,
                        q.id,
                        batch.persona,
                        batch.attempt,
                        "ok " if row["Status"] == "ok" else "ERR",
                        (row["ArtifactNames"] or row["Error"] or "(no citations)")[:70],
                    )
                )

        return collected


class M365EvalImportTarget:
    """Non-executing importer for saved Microsoft 365 Copilot Evaluations CLI results files or folders."""

    name: str = "m365-eval-import"
    surface: str = "m365-agent-eval"
    supports_engine_trace: bool = True
    experimental: bool = False

    def __init__(
        self,
        results_path: str | Path,
        *,
        questions: Sequence[Any] = (),
        all_questions: Sequence[Any] | None = None,
        persona: str = "",
        personas_config: str | Path | None = None,
        clock: Any = None,
        test_user: str = "",
        monitoring: Any = None,
    ) -> None:
        self.results_path = Path(results_path)
        self.questions = list(questions)
        self.all_questions = list(all_questions) if all_questions is not None else list(questions)
        self.persona = normalize_persona_name(persona)
        self.personas_config = personas_config
        self.clock = clock or SystemClock()
        self.test_user = str(test_user or "").strip()
        self.monitoring = monitoring
        self.last_timing_granularity: dict[str, str] = {}
        self._ask_claims: dict[tuple[str, str, int], int] = {}
        self._records: list[dict[str, Any]] = load_m365_copilot_eval_results(
            self.results_path,
            persona=(self.persona if (self.persona and self.results_path.is_dir()) else None),
            questions=self.all_questions or None,
        )

    def detected_repeats(self) -> int:
        """Return the highest attempt number observed across loaded results (at least 1)."""
        return max((int(r.get("attempt") or 1) for r in self._records), default=1)

    @staticmethod
    def _golden_uniqueness_maps(
        all_golden: Sequence[Any],
    ) -> tuple[dict[str, set[str]], Counter[str], Counter[tuple[str, str]]]:
        personas_per_qid: dict[str, set[str]] = {}
        prompt_counts_all: Counter[str] = Counter()
        persona_prompt_counts: Counter[tuple[str, str]] = Counter()
        for q in all_golden:
            qid = str(getattr(q, "id", "") or "").strip()
            qp = normalize_persona_name(str(getattr(q, "persona", "") or ""))
            qprompt = _norm_q_key(str(getattr(q, "question", "") or ""))
            if qid:
                personas_per_qid.setdefault(qid, set()).add(qp)
            if qprompt:
                prompt_counts_all[qprompt] += 1
                persona_prompt_counts[(qp, qprompt)] += 1
        return personas_per_qid, prompt_counts_all, persona_prompt_counts

    @staticmethod
    def _match_record_index(
        records: Sequence[Mapping[str, Any]],
        *,
        q_id: str,
        q_prompt: str,
        q_persona: str,
        attempt: int,
        consumed: set[int],
        personas_per_qid: Mapping[str, set[str]],
        prompt_counts_all: Counter[str],
        persona_prompt_counts: Counter[tuple[str, str]],
    ) -> int | None:
        norm_prompt = _norm_q_key(q_prompt)

        # 1. Exact (persona, question_id, attempt) match (handles scoped-to-scoped and unscoped-to-unscoped).
        if q_id:
            for idx, rec in enumerate(records):
                if idx in consumed:
                    continue
                if int(rec.get("attempt") or 1) != attempt:
                    continue
                rp = normalize_persona_name(str(rec.get("persona") or ""))
                rqid = str(rec.get("question_id") or "").strip()
                if rp == q_persona and rqid == q_id:
                    return idx

            # 2. Unscoped record (persona == "") with matching question_id (never reused across two questions).
            if q_persona and len(personas_per_qid.get(q_id, set())) <= 1:
                for idx, rec in enumerate(records):
                    if idx in consumed:
                        continue
                    if int(rec.get("attempt") or 1) != attempt:
                        continue
                    rp = normalize_persona_name(str(rec.get("persona") or ""))
                    rqid = str(rec.get("question_id") or "").strip()
                    if not rp and rqid == q_id:
                        return idx

        # 3. Prompt fallback ONLY for records carrying NO explicit case ID and NO resolved question_id.
        if norm_prompt:
            if q_persona and persona_prompt_counts[(q_persona, norm_prompt)] == 1:
                for idx, rec in enumerate(records):
                    if idx in consumed:
                        continue
                    if int(rec.get("attempt") or 1) != attempt:
                        continue
                    rp = normalize_persona_name(str(rec.get("persona") or ""))
                    rqid = str(rec.get("question_id") or "").strip()
                    has_explicit = bool(rec.get("has_explicit_question_id", bool(rqid)))
                    if rp == q_persona and not has_explicit and not rqid:
                        if _norm_q_key(str(rec.get("question") or "")) == norm_prompt:
                            return idx

            if prompt_counts_all[norm_prompt] == 1:
                for idx, rec in enumerate(records):
                    if idx in consumed:
                        continue
                    if int(rec.get("attempt") or 1) != attempt:
                        continue
                    rp = normalize_persona_name(str(rec.get("persona") or ""))
                    rqid = str(rec.get("question_id") or "").strip()
                    has_explicit = bool(rec.get("has_explicit_question_id", bool(rqid)))
                    if not rp and not has_explicit and not rqid:
                        if _norm_q_key(str(rec.get("question") or "")) == norm_prompt:
                            return idx

        return None

    def ask(
        self,
        question: str | Any,
        explain_mode: str = "off",
        *,
        attempt: int = 1,
        persona: str = "",
    ) -> AskResult:
        q_id = str(getattr(question, "id", "") or "").strip()
        q_text = str(getattr(question, "question", question) or "")
        q_persona = normalize_persona_name(persona or str(getattr(question, "persona", "") or "") or self.persona)
        claim_key = (q_id or _norm_q_key(q_text), q_persona, int(attempt))

        rec: Mapping[str, Any] | None = None
        if claim_key in self._ask_claims:
            rec = self._records[self._ask_claims[claim_key]]
        else:
            golden_pool = (
                self.all_questions if self.all_questions else (self.questions if self.questions else [question])
            )
            personas_per_qid, prompt_counts_all, persona_prompt_counts = self._golden_uniqueness_maps(golden_pool)
            consumed = set(self._ask_claims.values())
            matched_idx = self._match_record_index(
                self._records,
                q_id=q_id,
                q_prompt=q_text,
                q_persona=q_persona,
                attempt=int(attempt),
                consumed=consumed,
                personas_per_qid=personas_per_qid,
                prompt_counts_all=prompt_counts_all,
                persona_prompt_counts=persona_prompt_counts,
            )
            if matched_idx is not None:
                self._ask_claims[claim_key] = matched_idx
                rec = self._records[matched_idx]

        now = self.clock.now()
        if rec is None:
            return AskResult(
                question=q_text,
                conversation_id="",
                http_status=404,
                error="Missing imported result for question/attempt",
                started=now,
                ended=now,
            )

        started, ended = _parse_record_timestamps(
            rec, fallback_start=now, fallback_end=now + timedelta(milliseconds=50)
        )
        if not bool(rec.get("acquisition_ok", True)):
            return AskResult(
                question=q_text,
                conversation_id=str(rec.get("conversation_id") or ""),
                http_status=int(rec.get("http_status") or 502),
                error=str(rec.get("error") or "M365 agent request failed"),
                started=started,
                ended=ended,
            )

        attributions = _attributions_from_citations(rec.get("citations") or [])
        lat = float(rec["latency_ms"]) if rec.get("latency_ms") is not None else 50.0
        turn = ChatTurn(
            text=str(rec.get("answer") or ""),
            attributions=attributions,
            started=started,
            ended=ended,
            latency_ms=lat,
        )
        return AskResult(
            question=q_text,
            conversation_id=str(rec.get("conversation_id") or f"m365-eval-import-{q_id or 'item'}-{attempt}"),
            answer=turn,
            why_text=str(rec.get("why") or ""),
            why_json=dict(rec["why_json"]) if isinstance(rec.get("why_json"), Mapping) else None,
            http_status=200,
            started=started,
            ended=ended,
        )

    def collect_batch(
        self,
        *,
        run_id: str,
        run_folder: Path,
        questions: Sequence[Any],
        repeats: int = 1,
        explain_mode: str = "off",
        resume_existing: Mapping[tuple[str, int], dict[str, Any]] | None = None,
        max_wall_seconds: float | None = None,
        clock: Any = None,
        telemetry: Any = None,
        sink: Any = None,
        log: Callable[[str], Any] = print,
        persona_filter: str = "",
        resume: bool = False,
    ) -> list[dict[str, Any]]:
        _ = (run_folder, max_wall_seconds, telemetry, resume)
        clk = clock or self.clock
        self.last_timing_granularity = {}
        personas_map = _safe_load_personas(self.personas_config)
        eff_filter = normalize_persona_name(persona_filter or self.persona)

        all_golden = (
            list(self.all_questions)
            if len(self.all_questions) >= len(questions)
            else (list(self.questions) if len(self.questions) >= len(questions) else list(questions))
        )
        records = load_m365_copilot_eval_results(
            self.results_path,
            persona=(eff_filter if (eff_filter and self.results_path.is_dir()) else None),
            questions=all_golden or None,
        )
        self._records = records

        filtered_qs = list(questions)
        if eff_filter:
            filtered_qs = [
                q
                for q in filtered_qs
                if (normalize_persona_name(str(getattr(q, "persona", "") or "")) or "default") == eff_filter
            ]

        personas_per_qid, prompt_counts_all, persona_prompt_counts = self._golden_uniqueness_maps(
            all_golden or filtered_qs
        )
        consumed: set[int] = set()
        resumed_map = dict(resume_existing or {})
        eff_repeats = max(1, int(repeats))
        asks: list[dict[str, Any]] = []

        for attempt in range(1, eff_repeats + 1):
            for q in filtered_qs:
                prev = resumed_map.get((q.id, attempt))
                if prev is not None:
                    asks.append(prev)
                    continue

                ask_id = f"{run_id}-{q.id}-{attempt}"
                q_persona = normalize_persona_name(str(getattr(q, "persona", "") or ""))
                matched_idx = self._match_record_index(
                    records,
                    q_id=str(getattr(q, "id", "") or "").strip(),
                    q_prompt=str(getattr(q, "question", "") or ""),
                    q_persona=q_persona,
                    attempt=attempt,
                    consumed=consumed,
                    personas_per_qid=personas_per_qid,
                    prompt_counts_all=prompt_counts_all,
                    persona_prompt_counts=persona_prompt_counts,
                )
                rec: Mapping[str, Any] | None = None
                if matched_idx is not None:
                    consumed.add(matched_idx)
                    rec = records[matched_idx]

                spec = personas_map.get(q_persona)
                default_user = (spec.default_upn if spec and spec.default_upn else "") or self.test_user
                now = clk.now()

                if rec is None:
                    row = _build_error_ask_row(
                        run_id=run_id,
                        ask_id=ask_id,
                        q=q,
                        attempt=attempt,
                        explain_mode=explain_mode,
                        test_user=default_user,
                        target_name=self.name,
                        persona=q_persona or eff_filter,
                        started=now,
                        ended=now,
                        http_status=404,
                        error="Missing imported result for question/attempt",
                    )
                    self.last_timing_granularity[ask_id] = "batch_window"
                else:
                    eff_user = str(rec.get("user") or "").strip() or default_user
                    eff_persona = str(rec.get("persona") or "").strip() or q_persona
                    row = _build_ask_row_from_record(
                        run_id=run_id,
                        ask_id=ask_id,
                        q=q,
                        attempt=attempt,
                        rec=rec,
                        explain_mode=explain_mode,
                        test_user=eff_user,
                        target_name=self.name,
                        persona=eff_persona,
                        fallback_start=now,
                        fallback_end=now,
                    )
                    self.last_timing_granularity[ask_id] = str(rec.get("timing_granularity") or "batch_window")

                if sink is not None:
                    sink.write("EvalAsk", [row])
                asks.append(row)
                log(
                    "[m365-eval-import] %s (persona=%s try=%d) %s  %s"
                    % (
                        q.id,
                        row["Persona"] or "default",
                        attempt,
                        "ok " if row["Status"] == "ok" else "ERR",
                        (row["ArtifactNames"] or row["Error"] or "(no citations)")[:70],
                    )
                )

        return asks
