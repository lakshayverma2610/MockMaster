"""
openrouter.py — Shared OpenRouter API client with Redis caching.

All LLM chat completions and text embeddings across the project are
routed through this module via direct httpx HTTP calls to OpenRouter.
Deterministic calls (temperature <= 0.1) are cached in Redis for 1 hour.
"""

import os
import json
import hashlib
import httpx
import redis
from dotenv import load_dotenv

load_dotenv()

# ── Model constants ────────────────────────────────────────────────────────────
FAST_MODEL  = "anthropic/claude-3-haiku"
EMBED_MODEL = "openai/text-embedding-3-small"    # 1536-dim — 6.5x cheaper than large

OPENROUTER_BASE = os.getenv("OPENROUTER_API_BASE", "https://openrouter.ai/api/v1")

# ── Redis cache for deterministic LLM responses ───────────────────────────────
_redis_url = os.getenv("CACHE_REDIS_URL", "redis://localhost:6379/0")
try:
    _cache = redis.from_url(_redis_url, decode_responses=True)
    _cache.ping()
except Exception:
    _cache = None
    print("[OpenRouter] Redis unavailable — LLM caching disabled.")

CACHE_TTL = int(os.getenv("LLM_CACHE_TTL", "3600"))  # 1 hour default

# ── Internal helpers ───────────────────────────────────────────────────────────

def _headers() -> dict:
    return {
        "Authorization": f"Bearer {os.getenv('OPENROUTER_API_KEY')}",
        "HTTP-Referer": "http://localhost:3000",
        "X-Title": "MockMaster AI",
        "Content-Type": "application/json",
    }


def _cache_key(prefix: str, data) -> str:
    return f"or:{prefix}:{hashlib.md5(json.dumps(data, sort_keys=True).encode()).hexdigest()}"


# ── Public API ─────────────────────────────────────────────────────────────────

def call_llm(
    messages: list[dict],
    model: str = FAST_MODEL,
    max_tokens: int = 150,
    temperature: float = 0.1,
    cache_ttl: int | None = None,
) -> str:
    """
    Call any OpenRouter chat model synchronously.
    Deterministic calls (temp <= 0.1) are cached in Redis.

    Args:
        messages:    OpenAI-format message list
        model:       OpenRouter model string
        max_tokens:  Max completion tokens
        temperature: Sampling temperature
        cache_ttl:   Override cache TTL (seconds). None = use default. 0 = skip cache.

    Returns:
        The model's reply as a plain string.
    """
    ttl = CACHE_TTL if cache_ttl is None else cache_ttl
    use_cache = _cache and temperature <= 0.1 and ttl > 0

    if use_cache:
        key = _cache_key("llm", {"m": messages, "model": model, "mt": max_tokens})
        cached = _cache.get(key)
        if cached:
            return cached

    response = httpx.post(
        f"{OPENROUTER_BASE}/chat/completions",
        headers=_headers(),
        json={
            "model": model,
            "messages": messages,
            "max_tokens": max_tokens,
            "temperature": temperature,
        },
        timeout=60.0,
    )
    response.raise_for_status()
    result = response.json()["choices"][0]["message"]["content"]

    if use_cache:
        _cache.setex(key, ttl, result)

    return result

async def call_llm_async(
    messages: list[dict],
    model: str = FAST_MODEL,
    max_tokens: int = 150,
    temperature: float = 0.1,
    cache_ttl: int | None = None,
) -> str:
    """
    Call any OpenRouter chat model asynchronously.
    """
    ttl = CACHE_TTL if cache_ttl is None else cache_ttl
    use_cache = _cache and temperature <= 0.1 and ttl > 0

    if use_cache:
        key = _cache_key("llm", {"m": messages, "model": model, "mt": max_tokens})
        cached = _cache.get(key)
        if cached:
            return cached

    async with httpx.AsyncClient() as client:
        response = await client.post(
            f"{OPENROUTER_BASE}/chat/completions",
            headers=_headers(),
            json={
                "model": model,
                "messages": messages,
                "max_tokens": max_tokens,
                "temperature": temperature,
            },
            timeout=60.0,
        )
        response.raise_for_status()
        result = response.json()["choices"][0]["message"]["content"]

    if use_cache:
        _cache.setex(key, ttl, result)

    return result


def get_embedding(text: str) -> list[float]:
    """
    Get a single text embedding vector (1536 dims, text-embedding-3-small).
    """
    response = httpx.post(
        f"{OPENROUTER_BASE}/embeddings",
        headers=_headers(),
        json={
            "model": EMBED_MODEL,
            "input": text[:8000],
        },
        timeout=30.0,
    )
    response.raise_for_status()
    return response.json()["data"][0]["embedding"]


def get_embeddings_batch(texts: list[str]) -> list[list[float]]:
    """
    Batch embed multiple texts in a SINGLE API call.
    Supports up to ~100 texts per call.

    Args:
        texts: List of strings to embed.

    Returns:
        List of embedding vectors (same order as input).
    """
    if not texts:
        return []

    # Process in batches of 50 to stay within limits
    all_embeddings = []
    for i in range(0, len(texts), 50):
        batch = [t[:8000] for t in texts[i:i + 50]]
        response = httpx.post(
            f"{OPENROUTER_BASE}/embeddings",
            headers=_headers(),
            json={
                "model": EMBED_MODEL,
                "input": batch,
            },
            timeout=60.0,
        )
        response.raise_for_status()
        data = response.json()["data"]
        # Sort by index to guarantee order
        data.sort(key=lambda x: x["index"])
        all_embeddings.extend([d["embedding"] for d in data])

    return all_embeddings
