"""Persona registry loading, normalization, and live-safe UPN resolution."""

from __future__ import annotations

import os
import re
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

_SYNTHETIC_DOMAINS = frozenset({"contoso.com", "example.com", "example.org", "example.net"})
_SYNTHETIC_SUFFIXES = (".contoso.com", ".example", ".invalid", ".test")


@dataclass(frozen=True)
class PersonaSpec:
    """Configuration for an evaluation persona's identity, cache, and expected access scope."""

    name: str
    sign_in_env: str
    default_upn: str = ""
    token_cache: str = ""
    access_scope: str = ""
    notes: str = ""


def normalize_persona_name(raw: str) -> str:
    """Normalize a persona identifier to canonical snake_case."""
    cleaned = str(raw or "").strip()
    if not cleaned:
        return ""
    return re.sub(r"[-\s]+", "_", cleaned).lower()


def default_personas_path() -> Path:
    """Resolve repo config/personas.yaml when present, else the bundled wheel resource."""
    repo_candidate = Path(__file__).resolve().parents[2] / "config" / "personas.yaml"
    if repo_candidate.is_file():
        return repo_candidate
    return Path(__file__).resolve().parent / "resources" / "personas.yaml"


def is_synthetic_upn(upn: str) -> bool:
    """Return True when a UPN belongs to a synthetic or RFC 2606 example domain."""
    cleaned = str(upn or "").strip().lower()
    if "@" not in cleaned:
        return False
    domain = cleaned.rsplit("@", 1)[1].strip()
    return domain in _SYNTHETIC_DOMAINS or any(domain.endswith(suffix) for suffix in _SYNTHETIC_SUFFIXES)


def load_personas(path: str | Path | None = None) -> dict[str, PersonaSpec]:
    """Load persona definitions from YAML into a snake_case-keyed mapping."""
    resolved = Path(path) if path is not None else default_personas_path()
    if not resolved.is_file():
        raise FileNotFoundError(f"Personas configuration file not found: {resolved}")

    raw_data: Any = yaml.safe_load(resolved.read_text(encoding="utf-8"))
    if not isinstance(raw_data, Mapping) or not isinstance(raw_data.get("personas"), Mapping):
        raise ValueError(f"Invalid personas configuration in {resolved}: expected top-level 'personas' mapping")

    raw_personas: Mapping[str, Any] = raw_data["personas"]
    specs: dict[str, PersonaSpec] = {}
    for raw_name, raw_entry in raw_personas.items():
        name = normalize_persona_name(str(raw_name))
        if not name:
            raise ValueError(f"Invalid empty persona name in {resolved}")
        if not isinstance(raw_entry, Mapping):
            raise ValueError(f"Invalid persona entry for {name!r} in {resolved}: expected mapping")
        specs[name] = PersonaSpec(
            name=name,
            sign_in_env=str(raw_entry.get("sign_in_env") or "").strip(),
            default_upn=str(raw_entry.get("default_upn") or "").strip(),
            token_cache=str(raw_entry.get("token_cache") or "").strip(),
            access_scope=str(raw_entry.get("access_scope") or "").strip(),
            notes=str(raw_entry.get("notes") or "").strip(),
        )
    return specs


def resolve_persona_upn(
    spec: PersonaSpec,
    *,
    environ: Mapping[str, str] | None = None,
    dotenv: Mapping[str, str] | None = None,
    allow_synthetic_default: bool = False,
) -> str:
    """Resolve the sign-in UPN for a persona, failing closed on missing or synthetic UPNs in live mode."""
    env = os.environ if environ is None else environ
    env_key = spec.sign_in_env.strip()

    candidate = ""
    if env_key:
        candidate = str(env.get(env_key) or "").strip()
        if not candidate and dotenv is not None:
            candidate = str(dotenv.get(env_key) or "").strip()

    if not candidate:
        if allow_synthetic_default and spec.default_upn.strip():
            return spec.default_upn.strip()
        env_hint = env_key or "<sign_in_env>"
        raise ValueError(
            f"Persona {spec.name!r} has no live UPN configured; set environment variable {env_hint} to a real account"
        )

    if "@" not in candidate or any(ch.isspace() for ch in candidate):
        raise ValueError(f"Persona {spec.name!r} resolved to an invalid UPN: {candidate!r}")

    if not allow_synthetic_default and is_synthetic_upn(candidate):
        env_hint = env_key or "<sign_in_env>"
        raise ValueError(
            f"Persona {spec.name!r} resolved to synthetic UPN {candidate!r}; "
            f"set {env_hint} to a real tenant account for live execution"
        )

    return candidate
