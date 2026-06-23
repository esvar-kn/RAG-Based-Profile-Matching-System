# Phase 3 Evaluation: Hybrid Search Retrieval

This sheet covers vector lookup correctness and hybrid skill-boosting logic.

---

## 1. Metrics & Thresholds
*   **Recall @ 10**:
    *   *Target*: $\ge 90\%$ for relevant matches.
*   **Keyword Boosting Accuracy**:
    *   *Target*: $100\%$. Search queries demanding mandatory skills must always rank matching candidates higher.

---

## 2. Test Cases
1.  **Exact Skill Query**: Search for a role requiring "Rust". Verify that any candidate matching "Rust" in metadata is boosted above high-scoring generic Web Developers.
2.  **Semantic Match**: Search for "cloud architect". Verify that candidates with experience in AWS, GCP, and Kubernetes are retrieved even if they do not list the word "architect".
3.  **Null Vector Search**: Query with empty input. Ensure it fails gracefully or returns empty matches with zero crash errors.
