# AI services

## AI gateway (one door for all AI calls)
All apps call `http://ai-gateway:4000` on the private network; none hold provider keys themselves. Options: **LiteLLM proxy** (OpenAI-compatible, supports Anthropic, OpenAI, Gemini, Ollama, vLLM; budgets, fallbacks, logging) or a thin custom Node/Python service. Recommended: LiteLLM, pinned version, backed by the platform Postgres + Redis.

Gateway responsibilities:
- **Virtual keys per product** (`sk-forex-…`, `sk-vidora-…`) so spend and usage are tracked separately.
- **Routing + fallback:** primary model → fallback on error/timeout (e.g. Claude → GPT for Forex AI).
- **Budgets:** monthly cap per product; alert at 80% (email/Telegram), hard stop at 100% until an Admin raises it.
- **PII redaction:** before any cloud call, strip BVN/NIN/account numbers/phone/email (Presidio or regex rules). Requests tagged `private: true` route only to self-hosted models.
- **Logging:** prompts/responses kept 30 days, redacted; metrics to Prometheus (requests, tokens, cost, p95 latency, fallbacks).

## Models
| Model | Where | Used for |
|---|---|---|
| Claude (Anthropic) | Cloud | Reasoning: Vidora Director plans, FraudShield summaries, Forex explanations |
| GPT (OpenAI) | Cloud | Fallback, image understanding |
| Gemini (Google) | Cloud | Long documents, cheaper bulk |
| Llama 3.1 8B | Self-hosted (Ollama or vLLM) | Private data — Inventra, FraudShield |
| Whisper large-v3 | Self-hosted (faster-whisper) | Vidora captions |
| bge-m3 | Self-hosted (text-embeddings-inference) | Search/similarity (pgvector in Postgres) |
| Video generation | Cloud (current provider + backup) | Vidora |
Check current model versions and pricing at implementation time; pick per task, don't hard-code model names in apps (use gateway aliases like `reasoning`, `cheap`, `private`).

## GPU node
Self-hosted models need a GPU. Use a separate node (`vidora-gpu-worker` in the VPS screen — e.g. a rented GPU server with 24 GB VRAM) joined to the platform over WireGuard. No public ports. NVIDIA driver + `nvidia-container-toolkit`; containers: `ollama` (or `vllm`), `faster-whisper`, `tei` (embeddings). If no GPU is affordable yet, skip self-hosted and route `private` tasks to a cloud model **only after** redaction and owner approval.

## Queues
Long AI work runs through BullMQ (Node) or Celery/RQ (Python) on Redis: `vidora:render`, `vidora:transcribe`, `forex:signals`, `fraud:score`, `embed:index`. Jobs are persistent, retried with backoff, and visible in the dashboard.

## Rules
- AI never trades, moves money, or deletes data by itself.
- Provider keys only in the gateway's encrypted env; apps get gateway virtual keys.
- Keep each product's existing AI integration working; move it behind the gateway one product at a time with approval.

## compose snippet (adapt after Phase 0)
```yaml
  ai-gateway:
    image: ghcr.io/berriai/litellm:main-stable   # pin a specific tag at install time
    env_file: ../env/ai-gateway.env              # provider keys, LITELLM_MASTER_KEY, DATABASE_URL
    volumes: ["./ai/litellm.yaml:/app/config.yaml:ro"]
    command: ["--config", "/app/config.yaml", "--port", "4000"]
    networks: [ai, data]
    restart: unless-stopped
```

## Phase
14. AI services: gateway + one product (Forex AI) → budgets/alerts → redaction → GPU node + self-hosted models → move remaining products.
