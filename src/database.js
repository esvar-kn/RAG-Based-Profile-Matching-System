import { log } from './logger.js';
import { ChromaClient } from 'chromadb';
import { createHash } from 'crypto';
import path from 'path';
import { loadConfig } from './config.js';

const COLLECTION_NAME = 'resumes_collection';

let cachedClient = null;
let chromaPath = null;

function client() {
  if (!cachedClient) {
    chromaPath = loadConfig({ requireGroqKey: false }).chromaPath;
    cachedClient = new ChromaClient({ path: chromaPath });
  }
  return cachedClient;
}

/**
 * Raised when the vector store is unreachable, so entrypoints can print remediation steps
 * instead of a connection stack trace.
 */
export class VectorStoreUnavailableError extends Error {
  constructor(cause) {
    super(
      `Cannot reach ChromaDB at ${chromaPath}.\n` +
      `  Start it with:  chroma run --path "$PWD/chroma" --port 8000\n` +
      `  Or via Docker:  docker run -p 8000:8000 chromadb/chroma\n` +
      `  Override the address with CHROMADB_PATH in .env`
    );
    this.name = 'VectorStoreUnavailableError';
    this.cause = cause;
  }
}

function isConnectionFailure(error) {
  const text = `${error?.name || ''} ${error?.message || ''} ${error?.cause?.code || ''}`;
  return /ChromaConnectionError|ECONNREFUSED|fetch failed|ENOTFOUND|EAI_AGAIN/i.test(text);
}

/**
 * Initializes and returns the target ChromaDB collection.
 * Creates it if it does not already exist.
 * 
 * @returns {Promise<any>} ChromaDB collection instance.
 */
export async function getCollection() {
  try {
    return await client().getOrCreateCollection({
      name: COLLECTION_NAME
    });
  } catch (error) {
    if (isConnectionFailure(error)) throw new VectorStoreUnavailableError(error);
    log.error(`Error opening ChromaDB collection: ${error.message}`);
    throw error;
  }
}

/**
 * Inserts candidate resume chunks, embeddings, and metadata filters into the vector database.
 * 
 * @param {string} candidateName - Extracted candidate name.
 * @param {string} resumePath - Path to original resume document file.
 * @param {Array<{text: string, metadata: {section_type: string}}>} chunks - Segmented resume sections.
 * @param {number[][]} embeddings - 2D array of vectors.
 * @param {Object} metadata - Structured metadata properties.
 */
export async function upsertCandidate(candidateName, resumePath, chunks, embeddings, metadata) {
  try {
    const collection = await getCollection();

    const ids = [];
    const metadatas = [];
    const documents = [];
    const vectors = [];

    // Stringify array elements since ChromaDB metadata only supports primitive types (string, number, boolean)
    const skillsString = JSON.stringify(metadata.skills);

    // Identity is the source document, not the extracted name. Two different people sharing a
    // name would otherwise overwrite each other's vectors, and re-ingesting one file after the
    // LLM returned a different name casing ("Alice Smith" vs "ALICE SMITH") would duplicate it.
    const documentKey = createHash('sha1')
      .update(path.resolve(resumePath))
      .digest('hex')
      .slice(0, 16);

    chunks.forEach((chunk, index) => {
      const chunkId = `${documentKey}_chunk_${index}`;
      ids.push(chunkId);
      documents.push(chunk.text);
      vectors.push(embeddings[index]);
      metadatas.push({
        candidate_name: candidateName,
        resume_path: resumePath,
        section_type: chunk.metadata.section_type,
        skills: skillsString,
        years_of_experience: Number(metadata.years_of_experience) || 0,
        highest_education: metadata.highest_education || 'Unknown'
      });
    });

    await collection.upsert({
      ids,
      embeddings: vectors,
      metadatas,
      documents
    });

    log.info(`Successfully indexed ${chunks.length} chunks for candidate: ${candidateName}`);
  } catch (error) {
    log.error(`Failed to upsert candidate ${candidateName}:`, error.message);
    throw error;
  }
}

/**
 * Queries nearest vector neighbors from ChromaDB.
 * 
 * @param {number[]} embedding - Query vector.
 * @param {number} topK - Number of results to return.
 * @param {Object} [where] - Optional ChromaDB metadata filter object.
 * @returns {Promise<any>} Results containing IDs, documents, metadatas, and distances.
 */
export async function queryNearestNeighbors(embedding, topK = 10, where = null) {
  try {
    const collection = await getCollection();
    const queryConfig = {
      queryEmbeddings: [embedding],
      nResults: topK
    };

    if (where) {
      queryConfig.where = where;
    }

    return await collection.query(queryConfig);
  } catch (error) {
    log.error('Error querying ChromaDB:', error.message);
    throw error;
  }
}
