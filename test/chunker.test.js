import test from 'node:test';
import assert from 'node:assert/strict';
import { chunkResume } from '../src/chunker.js';

test('Chunker Module - Section aware splitting', async (t) => {
  await t.test('should correctly partition headers', () => {
    const resumeText = `EDUCATION\nB.S. in Computer Science\nWORK EXPERIENCE\nWeb developer at Tech Corp`;
    const chunks = chunkResume(resumeText);
    
    assert.equal(chunks.length, 2, 'Should divide into two section chunks');
    assert.equal(chunks[0].metadata.section_type, 'Education');
    assert.equal(chunks[1].metadata.section_type, 'Work Experience');
  });

  await t.test('should divide extra large sections by paragraphs', () => {
    const hugeParagraphs = 'Paragraph 1 '.repeat(150) + '\n\n' + 'Paragraph 2 '.repeat(150);
    const resumeText = `WORK EXPERIENCE\n${hugeParagraphs}`;
    const chunks = chunkResume(resumeText);
    
    assert.ok(chunks.length >= 2, 'Should sub-chunk large sections by paragraphs');
    assert.equal(chunks[0].metadata.section_type, 'Work Experience');
  });

  await t.test('should slice oversized single paragraphs exceeding MAX_CHUNK_LENGTH', () => {
    const hugeSingleParagraph = 'Word '.repeat(400); // 2000 chars (exceeds 1500 MAX_CHUNK_LENGTH)
    const resumeText = `SUMMARY\n${hugeSingleParagraph}`;
    const chunks = chunkResume(resumeText);
    
    assert.ok(chunks.length >= 2, 'Should slice single paragraphs exceeding MAX_CHUNK_LENGTH');
    assert.equal(chunks[0].metadata.section_type, 'Summary');
    assert.ok(chunks[0].text.length <= 1600, 'Chunk length should stay within bounds');
    assert.ok(chunks[1].text.length <= 1600, 'Chunk length should stay within bounds');
  });

  await t.test('should return empty list for invalid input', () => {
    assert.deepEqual(chunkResume(null), []);
    assert.deepEqual(chunkResume(undefined), []);
    assert.deepEqual(chunkResume({}), []);
  });
});
