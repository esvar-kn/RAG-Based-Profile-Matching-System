# Phase 1 Evaluation: Ingestion & Document Processing

This sheet covers the criteria for verifying the resume loaders and chunkers.

---

## 1. Metrics & Thresholds
*   **Parse Success Rate (PSR)**:
    *   *Metric*: Total parsed resumes / Total resumes in folder.
    *   *Target*: $\ge 95\%$ for mixed PDF and DOCX formats.
    *   *Failure Limit*: $< 90\%$.
*   **Chunk Section Preservation Rate**:
    *   *Metric*: Percentage of resumes where header boundaries are maintained.
    *   *Target*: $\ge 85\%$.

---

## 2. Test Cases
1.  **Standard PDF Parse**: Ingest a clean, multi-page vector PDF (e.g. exports from Google Docs). Verify extracted text is readable.
2.  **Scanned Image PDF Parse**: Ingest a PDF containing only images. Ensure the parser catches the empty text extraction, prints a warning, and prevents the script from crashing.
3.  **Section boundaries**: Ingest a resume with distinct headings ("Education", "Work Experience"). Check that chunks split at these boundaries and label the `section_type` metadata.
