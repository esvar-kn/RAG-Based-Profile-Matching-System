# Implementation Plan: Modular RAG Profile Matching System (JS Stack)

This plan details the modular folder structure, splitting ingestion, parsing, embedding, storing, and matching functions across dedicated files.

---

## User Review Required

> [!IMPORTANT]
> **Modular Source Directory Structure**:
> We have split all functional operations into individual reusable files under a new `src/` folder. This ensures clean separation of concerns, testability, and maintainability.
>
> **Groq & BGE local ONNX execution**:
> - `src/metadata.js` handles LLM calls to Groq (`llama-3.1-8b-instant`).
> - `src/embedder.js` handles local BGE embedding execution (`Xenova/bge-small-en-v1.5`).

---

## Project Directory Layout

```text
RAG-Based-Profile-Matching/
├── package.json            # Configures dependencies & CLI script aliases
├── .env                    # Stores environment keys (e.g., GROQ_API_KEY)
├── resume_rag.js           # Ingestion orchestrator CLI entrypoint
├── job_matcher.js          # Profile matcher CLI entrypoint
├── docs/
│   ├── problemStatement.md
│   ├── architecture.md
│   ├── implementationPlan.md
│   ├── evaluation_criteria.md
│   └── eval/
│       ├── phase1.md
│       ├── phase2.md
│       ├── phase3.md
│       ├── phase4.md
│       └── phase5.md
├── notebooks/
│   └── rag-experimentation.ipynb # Jupyter Notebook with experimentation and performance analysis
└── src/
    ├── parser.js           # Document parser (wraps pdf-parse and mammoth)
    ├── chunker.js          # Section-aware resume splitter
    ├── metadata.js         # Groq client helper for metadata NER extraction
    ├── embedder.js         # BGE embedding generator (local ONNX pipeline)
    ├── database.js         # ChromaDB interface client
    └── engine.js           # Scoring, filtering, & Groq reasoning generator
```

---

## Phase-Wise Roadmap

### Phase 1: Setup & Initialization
*   Initialize npm project with `"type": "module"`.
*   Install package dependencies: `groq-sdk`, `@xenova/transformers`, `chromadb`, `pdf-parse`, `mammoth`, `dotenv`.
*   Configure project environment variables.

### Phase 2: Ingestion Modules Development (`src/` & `resume_rag.js`)
*   **src/parser.js**: Build `parseDocument(filePath)` using `pdf-parse` and `mammoth`.
*   **src/chunker.js**: Build `chunkResume(text)` parsing sections like Education, Work Experience, Skills, Projects.
*   **src/metadata.js**: Build `extractMetadata(text)` using Groq client to get structured Name, Skills, Exp years, and Education.
*   **src/embedder.js**: Build `getEmbeddings(textArray)` calling local BGE pipeline.
*   **src/database.js**: Build `upsertCandidate(name, path, chunks, embeddings, metadata)` talking to ChromaDB.
*   **resume_rag.js**: Ingests files under `resumes/` using the above modules.

### Phase 3: Matching Engine Modules Development (`src/` & `job_matcher.js`)
*   **src/engine.js**: Build `matchJobDescription(jdText, filters)` which:
    1.  Embeds JD using `src/embedder.js`.
    2.  Queries ChromaDB using `src/database.js`.
    3.  Filters candidates by experience years / education degree.
    4.  Performs keyword boosting on critical skills.
    5.  Asks Groq LLM to compute compatibility scores (0-100) and generate reasoning paragraphs.
*   **job_matcher.js**: CLI driver script formatting the engine response into the standard output JSON.

### Phase 4: Unit Testing
*   Verify logic for parsers, embedders, database connection, and chunkers.

### Phase 5: Verification & Latency Audits
*   Measure execution times across parser, embedder, metadata extraction, database queries, and LLM scoring.
*   Verify accuracy metrics using phase evaluation sheets in the `docs/eval/` folder.

---

## Verification Plan

### Automated Testing
*   **Ingestion run**:
    ```bash
    npm run ingest
    ```
*   **Matcher query**:
    ```bash
    npm run match -- --jd "./job_descriptions/senior_web_dev.txt" --exp 5
    ```
    *Matches will be formatted and output directly to console.*
