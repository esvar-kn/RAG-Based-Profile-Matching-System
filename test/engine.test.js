import test from 'node:test';
import assert from 'node:assert/strict';
import { matchJobDescription } from '../src/engine.js';

test('Matching Engine - Retrieval and Ranking', async (t) => {
  await t.test('should match profiles with hard filters applied', async () => {
    const jdText = 'Looking for a developer with 5+ years of experience.';
    const results = await matchJobDescription(jdText, { minExperience: 5 }, 5);
    
    assert.ok(results.job_description, 'Response should contain original JD');
    assert.ok(Array.isArray(results.top_matches), 'Response matches should be an array');
    
    const belowExpFound = results.top_matches.some(m => m.candidate_name === 'PETER PARKER');
    assert.ok(!belowExpFound, 'Peter Parker (2 years) should be excluded by 5-year filter');
  });

  await t.test('should generate structured JSON matching the output schema', async () => {
    const jdText = 'Looking for a Senior Software Developer.';
    const results = await matchJobDescription(jdText, { minExperience: 0 }, 1);
    
    if (results.top_matches.length > 0) {
      const match = results.top_matches[0];
      assert.ok(match.candidate_name, 'Match should contain candidate_name');
      assert.ok(match.resume_path, 'Match should contain resume_path');
      assert.ok(typeof match.match_score === 'number', 'match_score should be a number');
      assert.ok(Array.isArray(match.matched_skills), 'matched_skills should be an array');
      assert.ok(Array.isArray(match.relevant_excerpts), 'relevant_excerpts should be an array');
      assert.ok(typeof match.reasoning === 'string', 'reasoning should be a string');
    }
  });
});
