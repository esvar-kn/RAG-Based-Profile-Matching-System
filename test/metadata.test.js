import test from 'node:test';
import assert from 'node:assert/strict';
import { extractMetadata } from '../src/metadata.js';

test('Metadata Extraction - Groq NER', async (t) => {
  await t.test('should extract basic candidate details', async () => {
    const resumeText = `JANE SMITH\nExperience: 5 years at Cloud Ltd\nSkills: Python, Go`;
    const meta = await extractMetadata(resumeText);
    
    assert.ok(meta.candidate_name, 'Name should not be empty');
    assert.equal(meta.years_of_experience, 5, 'Should parse experience year correctly');
    assert.ok(meta.skills.includes('Python'), 'Should extract python skill');
  });

  await t.test('should handle missing degree metadata gracefully', async () => {
    const noEduText = `CANDIDATE JANE\nSkills: C++, Linux\nExperience: 3 years at Cloud Corp`;
    const meta = await extractMetadata(noEduText);
    
    assert.ok(meta.highest_education, 'Education property should exist');
  });
});
