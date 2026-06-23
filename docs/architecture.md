# System Architecture: Modular RAG-Based Profile Matching System

This document outlines the detailed system architecture, database design, modular components, and data flows for the RAG-Based Profile Matching System.

---

## 1. High-Level Architecture Overview

The system is designed around a **Retrieval-Augmented Generation (RAG)** pattern optimized for structured document ingestion and semantic match query retrieval. 

Instead of a single monolithic script, the system functions are split into modular files under the `src/` directory to separate concerns:
1.  **Ingestion & Indexing Pipeline**: Loads candidate resumes, parses them, partitions them into context-aware chunks, extracts metadata, embeds them, and saves the vectors alongside metadata filters into the vector database.
2.  **Job Matching & Retrieval Engine**: Accepts a Job Description (JD), converts it into a dense representation, executes a hybrid search, filters candidates, and uses Groq to generate ranking scores and match reasoning.

```mermaid
graph TB
    subgraph Data Layer
        DB[(Vector DB: Chroma)]
        FS[Local Storage: PDF/DOCX Resumes]
    end

    subgraph Modular Ingestion Components (src/)
        Parser[src/parser.js<br/>pdf-parse & mammoth] --> Chunker[src/chunker.js<br/>Section Chunker]
        Chunker --> MetadataExtractor[src/metadata.js<br/>Groq NER Extractor]
        Chunker --> Embedder[src/embedder.js<br/>BGE Local Embeddings]
        MetadataExtractor --> Database[src/database.js<br/>Chroma Client]
        Embedder --> Database
        Database --> DB
    end

    subgraph Modular Matching Components (src/)
        JD[Job Description Input] --> Engine[src/engine.js<br/>Scoring & Search Orchestrator]
        Engine --> Embedder
        Engine --> Database
        Database --> DB
        Engine --> Output[Output JSON Formatter]
    end

    FS --> Parser
```

---

## 2. Modular Component Walkthrough

### 2.1. Document Parser (`src/parser.js`)
*   **Functions**: `async parseDocument(filePath)`
*   **Purpose**: Extracts raw text content from PDF and DOCX files.
*   **Technologies**: `pdf-parse` for PDFs, `mammoth` for Word documents, and Node's `fs/promises` for local file system reading.

### 2.2. Section-Aware Chunker (`src/chunker.js`)
*   **Functions**: `chunkResume(text)`
*   **Purpose**: Splits documents into context-aware segments. Typical splitting by character counts can break lists and headers. This chunker groups text by identified section headings (e.g., *Education*, *Work Experience*, *Skills*, *Projects*).
*   **Synonym Dictionary**: Fuzzy regex mapping checks for variations (e.g. "Work History", "Professional Experience").

### 2.3. NER Metadata Extractor (`src/metadata.js`)
*   **Functions**: `async extractMetadata(resumeText)`
*   **Purpose**: Utilizes the Groq API (using the `llama-3.1-8b-instant` model) to extract structured candidate parameters.
*   **Extracted Fields**:
    *   `candidate_name`: String
    *   `skills`: Array of Strings
    *   `years_of_experience`: Number
    *   `highest_education`: String
*   **Method**: Enforces structured JSON output schema via Groq system prompt.

### 2.4. Local Embedding Generator (`src/embedder.js`)
*   **Functions**: `async getEmbeddings(textArray)`
*   **Purpose**: Generates vector representations of the text chunks.
*   **Models**: BAAI General Embedding model (`Xenova/bge-small-en-v1.5`, 384 dimensions) run locally in Node.js via `@xenova/transformers`.

### 2.5. Database Client (`src/database.js`)
*   **Functions**: `async initializeCollection()`, `async upsertCandidate()`, `async queryNearestNeighbors()`
*   **Purpose**: Serves as the wrapper interface for the ChromaDB vector database.
*   **Ingestion**: Indexes the embeddings alongside metadata filters (skills, years of experience, highest education, resume file path).

### 2.6. Match & Scoring Engine (`src/engine.js`)
*   **Functions**: `async matchJobDescription(jdText, filters)`
*   **Purpose**: Performs query routing, retrieval, re-ranking, and response generation.
*   **Workflow**:
    1.  Embeds incoming Job Description text using the local BGE model (`src/embedder.js`).
    2.  Queries ChromaDB (`src/database.js`) for the top candidates.
    3.  Filters candidates based on minimum experience constraints.
    4.  Performs keyword boosting on critical skills.
    5.  Passes retrieved chunks and JD to Groq LLM to compute a similarity score (0-100) and generate natural language reasoning.

---

## 3. Database Schema Design (Vector DB Metadata)

Every vector record saved in the ChromaDB collection will store the following metadata properties:

| Metadata Field | Type | Description | Example |
| :--- | :--- | :--- | :--- |
| `candidate_name` | String | Name of the candidate | `"Jane Doe"` |
| `resume_path` | String | Path to the candidate's resume | `"resumes/jane_doe.pdf"` |
| `section_type` | String | The parsed section of the resume | `"Work Experience"` |
| `skills` | String (JSON Array) | Serialized array of candidate skills | `"[\"React\", \"Node\", \"Docker\"]"` |
| `years_of_experience` | Integer | Total calculated years of industry experience | `6` |
| `highest_education` | String | Highest degree attained | `"M.S. in Software Engineering"` |

---

## 4. Ingestion and Retrieval Flow

```mermaid
sequenceDiagram
    autonumber
    actor CLI as entrypoints (resume_rag.js / job_matcher.js)
    participant Parser as src/parser.js
    participant Chunker as src/chunker.js
    participant Extractor as src/metadata.js
    participant Embedder as src/embedder.js
    participant DB as src/database.js
    participant Engine as src/engine.js
    participant Groq as Groq API

    Note over CLI, DB: Ingestion Phase (resume_rag.js)
    CLI->>Parser: parseDocument(resumePath)
    Parser-->>CLI: return rawText
    CLI->>Chunker: chunkResume(rawText)
    Chunker-->>CLI: return chunks[]
    CLI->>Extractor: extractMetadata(rawText)
    Extractor->>Groq: Prompt metadata extraction (Llama 3.1)
    Groq-->>Extractor: return structured JSON metadata
    Extractor-->>CLI: return metadata
    CLI->>Embedder: getEmbeddings(chunks[])
    Embedder-->>CLI: return embeddings[]
    CLI->>DB: upsertCandidate(chunks, embeddings, metadata)
    DB->>DB: Write to ChromaDB vector store
    
    Note over CLI, Engine: Search Phase (job_matcher.js)
    CLI->>Engine: matchJobDescription(jdText, filters)
    Engine->>Embedder: getEmbeddings([jdText])
    Embedder-->>Engine: return jdEmbedding
    Engine->>DB: queryNearestNeighbors(jdEmbedding, topK=10)
    DB-->>Engine: return matchedChunks & metadata
    Engine->>Engine: Apply experience years filters & keyword boosts
    Engine->>Groq: Request match reasoning & final scoring
    Groq-->>Engine: return matchReasoning & matchScore
    Engine-->>CLI: return JSON output
```
