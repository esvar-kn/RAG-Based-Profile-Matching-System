import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDocument } from '../src/parser.js';

test('Parser Module - Text Extraction', async (t) => {
  await t.test('should parse text files successfully', async () => {
    const text = await parseDocument('./resumes/alice_smith_resume.txt');
    assert.ok(text.length > 100, 'Parsed text should be non-empty and reasonably sized');
  });

  await t.test('should parse PDF files successfully', async () => {
    const text = await parseDocument('./resumes/peter_parker_resume.pdf');
    assert.ok(text.length > 50, 'Parsed PDF text should be non-empty');
  });

  await t.test('should parse DOCX files successfully', async () => {
    const text = await parseDocument('./resumes/zelda_fitzgerald_resume.docx');
    assert.ok(text.length > 5, 'Parsed DOCX text should be non-empty');
  });

  await t.test('should fail gracefully for unsupported extensions', async () => {
    await assert.rejects(
      async () => {
        await parseDocument('./package.json');
      },
      /Unsupported file type/,
      'Should reject unsupported extensions'
    );
  });

  await t.test('should fail gracefully for non-existent files', async () => {
    await assert.rejects(
      async () => {
        await parseDocument('./resumes/does_not_exist.txt');
      },
      'Should reject missing files'
    );
  });
});
