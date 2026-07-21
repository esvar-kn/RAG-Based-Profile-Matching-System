# Modular RAG-Based Profile Matching System

A production-ready Retrieval-Augmented Generation (RAG) profile matching engine built on **Node.js (ESM)**. The system parses resumes, chunks them into section-aware blocks, embeds them locally using **BGE-small** (`Xenova/bge-small-en-v1.5`), stores them in a **ChromaDB** vector database, and applies hybrid keyword filters and **Groq Llama 3.1** models for candidate scoring and reasoning.

---

## Key Features

- **Document Ingestion & Parsing:** Supports `.pdf`, `.docx`, `.txt`, and `.md` file extraction.
- **Section-Aware Chunker:** Intelligently isolates resumes into logical headings (Work Experience, Skills, Education, Projects) with char-slicing boundary checks to prevent context overflow.
- **Local Embeddings (ONNX):** Generates `384`-dimension vectors locally using the BGE-small embedding pipeline, optimized with **batch processing** for high performance.
- **Deterministic Evaluation:** Uses deterministic `temperature: 0` prompts for Groq NER metadata extraction and profile compatibility scoring.
- **Rate-Limit Resilience:** Employs a sliding-window stagger combined with exponential backoff retries to stabilize matching pipelines under tight API rate constraints.
- **Interactive CLI & CLI Scripting:** Features a rich interactive terminal console (`npm start`) as well as parameterized commands (`npm run match`).
- **Comprehensive Unit Testing:** Organized as a modular test suite using Node's native test runner (`node --test`).

---

## System Architecture

```mermaid
graph TD
    A[Resumes: PDF/DOCX/TXT] --> B(Document Parser)
    B --> C(Section-Aware Chunker)
    C --> D(BGE-small Local Embedding)
    C --> E(Groq Metadata Extraction)
    D --> F[(ChromaDB Vector Store)]
    E --> F
    
    G[Job Description] --> H(Embed JD)
    H --> I(Vector Query Nearest Neighbors)
    I --> J{Experience & Skill Filters}
    J -- Passed --> K(Groq LLM Scoring & Reasoning)
    K --> L[Structured JSON Output]
```

---

## Prerequisites

Ensure you have the following installed on your system:
- **Node.js** (v18.x or above, preferably v20+)
- **ChromaDB Server** (Running locally on port 8000, or a remote production server)
- **Groq API Key** (Get yours from the [Groq Console](https://console.groq.com/))

---

## Setup & Installation

1. **Clone and Install Dependencies:**
   ```bash
   npm install
   ```

2. **Configure Environment Variables:**
   Copy the environment template and insert your Groq API Key:
   ```bash
   cp .env.example .env
   ```
   Open `.env` and fill in the values:
   ```env
   GROQ_API_KEY=gsk_your_key_here
   CHROMADB_PATH=http://localhost:8000
   ```

3. **Start ChromaDB Vector Database:**
   - **Using Chroma CLI:**
     ```bash
     chroma run --path ./chroma
     ```
   - **Using Docker:**
     ```bash
     docker run -p 8000:8000 chromadb/chroma
     ```

---

## Operational Commands

### 1. The Interactive Console (Recommended)
Start the unified terminal interface to manage the ingestion pipeline and interactive job matching queries in one place:
```bash
npm start
```

### 2. Ingestion Pipeline
Parse, chunk, embed, and index all resume files inside the `./resumes/` folder directly to ChromaDB:
```bash
npm run ingest
```
*Note: To ingest a custom folder, run `node resume_rag.js --dir ./my_resumes`.*

### 3. Parameterized Job Matcher CLI
Execute matching queries with strict experience thresholds and mandatory skill filtering:
```bash
npm run match -- --jd "./job_descriptions/senior_web_dev.txt" --exp 5 --skills "React,Node.js"
```
#### Options:
- `--jd <path>`: Path to a job description text file.
- `--jd-text <string>`: Raw text of the job description (alternative to `--jd`).
- `--exp <number>`: Minimum years of experience required (strict filter).
- `--skills <csv>`: Comma-separated list of mandatory skills.
- `--top-k <number>`: Limit of top matching profiles returned (default: 10).
- `--output <path>`: Write structured JSON results directly to a file.

**Output streams:** results go to stdout as bare JSON; all progress and diagnostics go to
stderr. This means `npm run match -- --jd ./jd.txt > matches.json` and
`node job_matcher.js --jd ./jd.txt | jq '.top_matches[0]'` both work. Set `LOG_LEVEL=silent`
to suppress diagnostics entirely, or `debug` for rate-limiter detail.

**Exit codes:** `0` success, `1` runtime failure (bad config, ChromaDB unreachable),
`2` invalid arguments.

### Detecting degraded results

When a Groq call cannot be completed even after retries, the engine falls back to
keyword/semantic scoring rather than dropping the candidate. Those results are labelled so
degradation is never silent:

```jsonc
{
  "scoring_summary": { "total": 5, "llm_scored": 4, "fallback_scored": 1 },
  "top_matches": [
    { "candidate_name": "...", "match_score": 82, "scoring_mode": "llm" },
    { "candidate_name": "...", "match_score": 61, "scoring_mode": "fallback" }
  ]
}
```

Check `scoring_summary.fallback_scored` before trusting scores in an automated pipeline.

---

## Running Test Suites

Tests are split by what they require, so a fresh clone is green without any external setup.

**Unit tests** — pure functions, no network, no API key:
```bash
npm test
```

**Integration tests** — require a running ChromaDB server *and* a valid `GROQ_API_KEY`:
```bash
npm run test:integration
```

**Everything:**
```bash
npm run test:all
```

---

## Experimentation Notebook

A Jupyter Notebook is included to document system queries, parameter tuning (such as chunk size vs retrieval precision), and latency benchmarking:
- **Path:** [rag-experimentation.ipynb](notebooks/rag-experimentation.ipynb)
- Open it via Jupyter Lab / Jupyter Notebook in your Python environment.

---

## Production Readiness Checklist

When moving this pipeline to staging/production, configure the following:

1. **Production Vector Database:**
   Update the `CHROMADB_PATH` in `.env` to point to a production-secured instance of ChromaDB (e.g., using AWS ECS, GCP Cloud Run, or a hosted service).
2. **Groq Rate Limits:**
   Groq calls are paced by a token-per-minute budget (`src/rateLimiter.js`) rather than a
   fixed delay. Set `GROQ_TPM` to match your plan's actual allowance — the free tier's 6000
   TPM default admits roughly two `topK=5` queries per minute, after which requests queue.
   Under-declaring wastes throughput; over-declaring produces 429s and fallback scoring.
3. **Model Weights Caching:**
   The embedding module downloads the BGE-small ONNX model weights on first run. In serverless/containerized deployments (e.g. AWS Lambda, Docker), preload these weights into the container image by calling `getEmbeddings` during the build phase to avoid cold start delays.
4. **Environment Verification:**
   The codebase includes fail-early checks to ensure `GROQ_API_KEY` is present before committing LLM operations, protecting pipeline runs from returning empty metadata segments.
