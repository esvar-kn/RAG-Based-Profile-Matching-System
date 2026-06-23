import test from 'node:test';
import assert from 'node:assert/strict';
import { getEmbeddings } from '../src/embedder.js';

test('Embedder Module - BGE Batch Embeddings', async (t) => {
  await t.test('should batch embed texts successfully with Xenova', async () => {
    const inputTexts = ['Software developer with Python experience', 'Cloud and infrastructure devops specialist'];
    const embeddings = await getEmbeddings(inputTexts);
    
    assert.equal(embeddings.length, 2, 'Should return exactly two embedding vectors');
    assert.equal(embeddings[0].length, 384, 'BGE-small vector dimensions should be 384');
    assert.equal(embeddings[1].length, 384, 'BGE-small vector dimensions should be 384');
  });

  await t.test('should return empty list for empty text arrays', async () => {
    const embeddings = await getEmbeddings([]);
    assert.deepEqual(embeddings, [], 'Should handle empty array gracefully');
  });
});
