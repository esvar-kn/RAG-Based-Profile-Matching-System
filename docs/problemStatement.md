# RAG-Based Profile Matching System

## Overview
The goal of this project is to build a **Retrieval-Augmented Generation (RAG) Based Profile Matching System**. The system will automate the parsing, ingestion, indexing, and matching of candidate resumes against specific job descriptions. By leveraging intelligent document chunking, semantic embeddings, vector databases, and hybrid search pipelines, this project aims to create a highly accurate and scalable talent acquisition tool.

---

## Architectural Workflow

```mermaid
graph TD
    subgraph Part A: RAG Ingestion Pipeline
        Resumes[30+ Candidate Resumes] --> Loader[Document Loader]
        Loader --> Chunker[Intelligent Chunker<br/>Preserving Education/Experience]
        Chunker --> Metadata[Metadata Extractor<br/>Name, Skills, Exp, Education]
        Chunker --> Embedder[Embedding Generator<br/>BGE Local ONNX]
        Metadata --> DB[(Vector Database<br/>Chroma/Pinecone/Weaviate)]
        Embedder --> DB
    end
    
    subgraph Part B: Job Matching Engine
        JD[Job Description Input] --> JDEmbedder[Embedding Generator]
        JDEmbedder --> HybridSearch[Hybrid Search Pipeline<br/>Semantic + Keyword Filtering]
        DB --> HybridSearch
        HybridSearch --> Scorer[Scoring & Ranking Engine<br/>Scale: 0-100]
        Scorer --> MatchReasoning[Reasoning Generator]
        MatchReasoning --> Output[JSON Structured Matches]
    end
```

---

## Learning Objectives
By completing this assignment, you will:
- Implement robust document loading, chunking, and embedding workflows.
- Set up and query vector databases.
- Construct complex hybrid retrieval pipelines combining semantic search and keyword constraints.
- Understand metadata filtering to refine search results.
- Implement scoring, ranking, and explainable AI generation.

---

## Detailed Requirements

### Part A: RAG System Setup (50% weight)
Create the module `resume_rag.js` to handle ingestion and storage of resume documents.

#### 1. Document Processing Pipeline
*   **Loading**: Load candidate resumes using file system utility tools (referencing tools/APIs established in Milestone 1). Support formats such as PDF, DOCX, or text files.
*   **Intelligent Chunking**: Do not split text blindly. Implement chunking strategies that respect and preserve document sections (e.g., *Education*, *Professional Experience*, *Projects*, and *Skills*).
*   **Embeddings**: Generate dense vectors locally using BAAI General Embedding models (e.g., `Xenova/bge-small-en-v1.5` running locally via `@xenova/transformers`).
*   **Vector Database**: Store the generated embeddings in a vector database (e.g., ChromaDB, Pinecone, or Weaviate).

#### 2. Metadata Extraction
*   Extract key structural metadata fields from each resume:
    *   **Candidate Name**
    *   **Extracted Skills**
    *   **Years of Experience**
    *   **Highest Education Level**
*   Store these metadata fields alongside the vector embeddings in the database to enable deterministic filtering (e.g., checking if the candidate has `5+ years` or a `B.S. in Computer Science`).

---

### Part B: Job Matching Engine (50% weight)
Create the module `job_matcher.js` to execute queries and match profiles.

#### 1. Semantic & Hybrid Search
*   **Input**: Accept a detailed Job Description (JD) text as input.
*   **Embedding**: Convert the input JD to the same embedding space as the resumes.
*   **Top-K Retrieval**: Query the vector database to retrieve the top $K$ similar candidates (default $K=10$).
*   **Hybrid Search**: Combine dense semantic retrieval with sparse keyword matching for critical mandatory skills (e.g., must contain "Rust" or "Kubernetes").

#### 2. Ranking, Scoring, & Explainability
*   **Match Score**: Compute a unified compatibility score on a scale of `0-100` based on embedding similarity, skill overlap, and experience criteria.
*   **Filtering**: Filter out candidates who do not meet strict must-have filters (e.g., "minimum 5 years of Python").
*   **Match Reasoning**: For each matched candidate, output natural language reasoning describing why they are a good fit and which sections (e.g., specific past roles or projects) matched the job description requirements.

---

## Structured Output Format
The job matching engine must output a JSON response matching the schema below:

```json
{
  "job_description": "We are looking for a Senior Python Developer with 5+ years of experience and background in Machine Learning...",
  "top_matches": [
    {
      "candidate_name": "John Doe",
      "resume_path": "resumes/john_doe.pdf",
      "match_score": 92,
      "matched_skills": [
        "Python",
        "Machine Learning"
      ],
      "relevant_excerpts": [
        "Led a team of engineers to build a ML pipeline using Python and scikit-learn...",
        "5 years of experience building Python applications in cloud environments."
      ],
      "reasoning": "Strong match for Python and ML experience. Exceeds the 5 years Python requirement with relevant team leadership experience."
    }
  ]
}
```

---

## Deliverables & Submission Guidelines
To complete the assignment, you must deliver:
1.  **Codebase**: 
    *   `resume_rag.js`: Responsible for document loading, chunking, embedding generation, and vector DB insertion.
    *   `job_matcher.js`: Responsible for processing JDs, executing hybrid queries, scoring, and outputting JSON results.
2.  **Dataset**:
    *   A test set of **30+ diverse candidate resumes** (mock/anonymized resumes representing various levels and fields).
    *   At least **5 different Job Descriptions** representing different tech roles.
3.  **Experimentation Notebook**:
    *   A Jupyter Notebook demonstrating system queries, parameter tuning (e.g., chunk size, top-K value), and analysis.
4.  **Metrics Report**:
    *   Latency logs (average time to index a resume, average query retrieval time).
    *   Precision/Accuracy analysis of the top-K matches.
5.  **Demo Video**:
    *   A **3 to 4-minute** video walk-through demonstrating system architecture, showing the ingestion pipeline in action, running a match query, and reviewing the output JSON.
