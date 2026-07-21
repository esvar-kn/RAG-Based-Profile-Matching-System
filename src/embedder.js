import { log } from './logger.js';
import { pipeline } from '@xenova/transformers';

// Singleton extractor pipeline instance to avoid reloading model weights
let extractorInstance = null;

async function getExtractor() {
  if (!extractorInstance) {
    // Initialize feature-extraction pipeline with BGE model
    extractorInstance = await pipeline('feature-extraction', 'Xenova/bge-small-en-v1.5');
  }
  return extractorInstance;
}

/**
 * Generates vector representations of the input text strings.
 * Runs locally using the ONNX runtime in Node.js.
 * 
 * @param {string[]} textArray - Array of text strings to embed.
 * @returns {Promise<number[][]>} Resolves to a 2D array representing vectors.
 */
export async function getEmbeddings(textArray) {
  if (!textArray || textArray.length === 0) {
    return [];
  }
  try {
    const extractor = await getExtractor();
    const output = await extractor(textArray, { pooling: 'mean', normalize: true });
    return output.tolist();
  } catch (error) {
    log.error('Error generating BGE embeddings:', error.message);
    throw error;
  }
}
