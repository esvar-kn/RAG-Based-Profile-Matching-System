# Phase 5 Evaluation: Performance & Latency Benchmarks

This sheet details full systems benchmarks and performance checks.

---

## 1. Targets & Benchmarks
*   **Parser & Ingestion Time**: $\le 1.5$ seconds per file.
*   **Bulk Ingestion (30 Resumes)**: $\le 45$ seconds.
*   **ChromaDB Retrieval**: $\le 300$ ms.
*   **Reasoning Gen & Scoring**: $\le 1.2$ seconds.
*   **End-to-End Search Match API Execution**: $\le 1.5$ seconds.

---

## 2. Testing Procedure
*   Use `console.time()` and `console.timeEnd()` statements across ingestion and matching tasks.
*   Perform 10 consecutive searches and log the average response time.
