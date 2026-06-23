import test from 'node:test';
import assert from 'node:assert/strict';
import { getCollection, queryNearestNeighbors } from '../src/database.js';
import { getEmbeddings } from '../src/embedder.js';

test('Database Module - ChromaDB Interactions', async (t) => {
  await t.test('should get or create collection successfully', async () => {
    const collection = await getCollection();
    assert.ok(collection, 'ChromaDB collection should be initialized');
    assert.equal(typeof collection.count, 'function', 'Collection count method should exist');
  });

  await t.test('should query nearest neighbors successfully', async () => {
    const queryEmbed = await getEmbeddings(['React Developer']);
    const nearest = await queryNearestNeighbors(queryEmbed[0], 2);
    
    assert.ok(nearest, 'Query results should not be null/undefined');
    assert.ok(Array.isArray(nearest.ids), 'Query results ids should be an array');
  });
});
