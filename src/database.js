import { ChromaClient } from 'chromadb';
import dotenv from 'dotenv';

dotenv.config();

const chromaPath = process.env.CHROMADB_PATH || 'http://localhost:8000';
const client = new ChromaClient({ path: chromaPath });
const COLLECTION_NAME = 'resumes_collection';

/**
 * Initializes and returns the target ChromaDB collection.
 * Creates it if it does not already exist.
 * 
 * @returns {Promise<any>} ChromaDB collection instance.
 */
export async function getCollection() {
  try {
    return await client.getOrCreateCollection({
      name: COLLECTION_NAME
    });
  } catch (error) {
    console.error('Error connecting to ChromaDB server:', error.message);
    console.info('Ensure ChromaDB server is running (e.g., docker-compose or chromadb run).');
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

    chunks.forEach((chunk, index) => {
      const chunkId = `${candidateName.replace(/\s+/g, '_')}_chunk_${index}`;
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

    console.log(`Successfully indexed ${chunks.length} chunks for candidate: ${candidateName}`);
  } catch (error) {
    console.error(`Failed to upsert candidate ${candidateName}:`, error.message);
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
    console.error('Error querying ChromaDB:', error.message);
    throw error;
  }
}
