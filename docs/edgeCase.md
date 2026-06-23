# Edge Case Analysis & Mitigation Strategy

This document outlines the potential edge cases, system vulnerabilities, and mitigation strategies for the **RAG-Based Profile Matching System** (JS-based Node.js application utilizing Groq LLM, local BGE embeddings, and ChromaDB).

---

## 1. Document Ingestion & Parsing Edge Cases (`src/parser.js`, `src/chunker.js`)

### 1.1. Non-Selectable or Scanned PDFs (Image Only)
*   **The Issue**: If a candidate uploads a resume created as a scanned image or screenshot saved as a PDF, basic text extraction via `pdf-parse` returns an empty string or garbled spacing.
*   **Impact**: Embeddings cannot be computed, and metadata extraction will fail, rendering the resume invisible to the matching engine.
*   **Mitigation Strategy**: 
    1.  Inspect the length of the parsed text. If the length is less than a small threshold (e.g., 200 characters) for a PDF file, log a warning: `Warning: PDF appears to be a scanned image and contains no selectable text.`
    2.  Write a placeholder entry in ChromaDB with metadata flagging `is_unparseable: true`, allowing recruiters to see that a file exists but needs human review.

### 1.2. Non-Standard Section Titles
*   **The Issue**: Candidates use creative headings instead of standard titles (e.g., "Where I've Been" instead of "Professional Experience", "My Toolkit" instead of "Skills", "Academic Background" instead of "Education").
*   **Impact**: Section-aware chunking fails to identify these sections, leading to poor chunk separation.
*   **Mitigation Strategy**: 
    1.  Use fuzzy regex mapping to group header synonyms:
        *   *Education*: `/education|academic|studies|university|degrees/i`
        *   *Experience*: `/experience|employment|work history|career|past roles/i`
        *   *Skills*: `/skills|technologies|tools|competencies|expertise/i`
    2.  Provide a fallback block splitter (e.g. splitting into paragraphs of ~400 characters) if no distinct major sections are discovered.

### 1.3. Extravagantly Long Resumes / Academic CVs
*   **The Issue**: A candidate uploads a multi-page academic curriculum vitae containing pages of publication lists, exceeding reasonable token limits.
*   **Impact**: Blows past local BGE token limits (usually 512 tokens) and consumes high Groq token quotas.
*   **Mitigation Strategy**:
    1.  Enforce a hard ceiling on resume processing (e.g. parse only the first 5 pages, or truncate text to 12,000 characters).
    2.  Place emphasis on the first few pages, where crucial info (Name, Summary, Work History, Education) is historically situated.

---

## 2. LLM Metadata Extraction Edge Cases (`src/metadata.js`)

### 2.1. Groq API Failures and Rate Limits
*   **The Issue**: When bulk processing 30+ resumes, the system may exceed Groq's RPM (Requests Per Minute) or TPM (Tokens Per Minute) limit, resulting in `429 Too Many Requests` or network timeouts.
*   **Impact**: Ingestion crashes midway, leaving the database partially populated.
*   **Mitigation Strategy**:
    1.  **Retry with Exponential Backoff**: Implement helper wrappers for Groq API calls that capture `429` status codes, wait, and retry.
    2.  **State Cache / Resume Functionality**: Maintain a local JSON index file of successfully indexed files (`indexed_files.json`). Skip files that are already indexed in ChromaDB during execution.

### 2.2. Inconsistent Experience Calculations
*   **The Issue**: Groq extraction counts academic years, overlap years, or internships in total years of experience, incorrectly elevating a junior candidate to "5+ years of experience".
*   **Impact**: Hard filters fail to accurately filter candidates.
*   **Mitigation Strategy**:
    *   Include few-shot prompts with strict arithmetic rules for Groq:
        *   *Rule*: "Only calculate years of experience for full-time professional roles. Do not add educational program durations or overlap multiple concurrent roles."

### 2.3. Skill Synonym Normalization
*   **The Issue**: Recruiters query "JavaScript", but candidates list "JS", "ES6", or "VanillaJS" on resumes.
*   **Impact**: Keyword boosting fails to reward direct matches.
*   **Mitigation Strategy**:
    *   Instruct the Groq Metadata Extractor to return a normalized list of skills: e.g. mapping "JS" -> "JavaScript", "ReactJS" -> "React", "Docker Container" -> "Docker".

---

## 3. Vector Database Search & Retrieval Edge Cases (`src/database.js`)

### 3.1. Zero Candidates in Database
*   **The Issue**: The matching query is executed before any ingestion script has run.
*   **Impact**: Vector database returns null or error responses.
*   **Mitigation Strategy**:
    *   Add a pre-check query to verify if the collection exists and contains document count > 0. Return a JSON structure indicating zero candidates matched.

### 3.2. Semantic Similarity vs. True Competence
*   **The Issue**: A resume utilizes highly descriptive semantic jargon matching the style of the Job Description (e.g., describing leadership, synergy, software lifecycles) but lists no relevant technology skills.
*   **Impact**: Candidate scores highly on raw vector cosine similarity but has zero technical alignment.
*   **Mitigation Strategy**:
    *   **Hybrid Search Formula**: Use a weighted formula where semantic score forms only a part of the total score. Add a mandatory skill match multiplier:
        $$\text{Final Score} = (\text{Semantic Score} \times 0.4) + (\text{Skill Overlap Ratio} \times 0.4) + (\text{Experience Match} \times 0.2)$$

### 3.3. Must-Have Hard Filters: The "Close-But-No-Sigar" Filter
*   **The Issue**: The JD requires "5 years of experience". A perfect candidate lists 4.8 years of experience.
*   **Impact**: The candidate is filtered out completely.
*   **Mitigation Strategy**:
    *   Implement **Soft-Filtering**: Instead of outright deleting a candidate for missing a threshold, apply a deduction penalty:
        $$\text{Penalty} = \max\left(0, 1 - \frac{\text{Candidate Exp}}{\text{Required Exp}}\right)$$
        If the penalty exceeds a tolerance threshold (e.g. candidate has < 80% of required experience), *then* drop the candidate.

---

## 4. Output Formatting & LLM Scoring Validation (`src/engine.js`)

### 4.1. Out of Range Matching Scores
*   **The Issue**: Mathematical weight calculations or LLM responses return values like `112` or `-15`.
*   **Impact**: Violates client display guidelines (0-100 scale).
*   **Mitigation Strategy**:
    *   Clamp the final score explicitly using bounding code:
        ```javascript
        const finalScore = Math.max(0, Math.min(100, calculatedScore));
        ```

### 4.2. Invalid JSON Responses from Groq Scorer
*   **The Issue**: Groq LLM includes markdown backticks (e.g., ` ```json `) or extra conversational text in its response, causing `JSON.parse` to crash.
*   **Impact**: Script fails to output the matched list.
*   **Mitigation Strategy**:
    1.  Use Groq's native **JSON mode** by configuring `response_format: { type: "json_object" }` in the API call.
    2.  Write a robust parser helper that uses regex to extract JSON boundaries if Groq appends conversational text.
        ```javascript
        function cleanAndParseJSON(responseText) {
          const jsonMatch = responseText.match(/\{[\s\S]*\}/);
          return JSON.parse(jsonMatch ? jsonMatch[0] : responseText);
        }
        ```
