# Phase 4 Evaluation: Scoring, Filters, & Reasoning Scorer

This sheet validates the compatibility scores, filter boundaries, and LLM-generated explanations.

---

## 1. Metrics & Thresholds
*   **Hard Filter Error Rate**:
    *   *Target*: $0\%$ error (Strict adherence).
*   **Output Score Clamping**:
    *   *Target*: $100\%$ of scores lie in $[0, 100]$.
*   **Hallucination Check**:
    *   *Target*: $0$ unsupported claims in match reasoning.

---

## 2. Test Cases
1.  **Experience Years Threshold**: Apply a filter `years_of_experience >= 3`. Verify that candidates with 2 years of experience are strictly excluded from the match results.
2.  **Clamping Verification**: Test a candidate who exceeds all skills and experience requirements. Ensure their calculated score is capped exactly at `100`.
3.  **Factual Reasoning**: Manually review 5 generated reasons. Verify that every stated claim (e.g., "Led team at Google") can be traced to a parsed resume excerpt.
