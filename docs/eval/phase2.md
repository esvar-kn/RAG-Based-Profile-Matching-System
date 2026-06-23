# Phase 2 Evaluation: Metadata Extraction Integrity

This sheet evaluates the performance of the Groq NER Metadata Extractor.

---

## 1. Metrics & Thresholds
*   **Mean Absolute Error (MAE) on Experience Years**:
    *   *Target*: $\le 0.5$ years difference from manual labels.
*   **Skill Tag Precision & Recall**:
    *   *Precision Target*: $\ge 90\%$.
    *   *Recall Target*: $\ge 85\%$.
*   **JSON Conformance**:
    *   *Target*: $100\%$ valid JSON syntax conforming to schema models.

---

## 2. Validation Test Cases
1.  **Overlapping Jobs**: Test a candidate with concurrent jobs (e.g. working two part-time roles from 2022 to 2024). Verify that Groq calculates 2 years, not 4.
2.  **Skill Normalization**: Test a resume containing "ReactJS, react.js, and JS". Verify that the output lists `["React", "JavaScript"]`.
3.  **Missing Degree**: Test a resume containing no formal education section. Verify that the extractor returns `null` or `N/A` for highest education without failing.
