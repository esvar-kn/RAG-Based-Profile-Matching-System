import { getEmbeddings } from './embedder.js';
import { queryNearestNeighbors } from './database.js';
import Groq from 'groq-sdk';
import dotenv from 'dotenv';

dotenv.config();

const groq = new Groq({
  apiKey: process.env.GROQ_API_KEY || ''
});

/**
 * Executes a hybrid matching query against the vector database.
 * Computes scores and generates match reasoning via Groq LLM.
 * 
 * @param {string} jdText - Job description raw text.
 * @param {Object} [filters] - Hard constraints for filtering.
 * @param {number} [filters.minExperience=0] - Minimum years of experience.
 * @param {string[]} [filters.mandatorySkills=[]] - List of skills that are strictly required.
 * @param {number} [topK=10] - Number of top matches to return.
 * @returns {Promise<Object>} Formatted JSON containing top matched profiles.
 */
export async function matchJobDescription(jdText, filters = {}, topK = 10) {
  const minExperience = Number(filters.minExperience) || 0;
  const mandatorySkills = Array.isArray(filters.mandatorySkills) 
    ? filters.mandatorySkills.map(s => s.toLowerCase().trim()) 
    : [];

  try {
    // 1. Generate query embedding for Job Description
    console.log('Generating vector embedding for Job Description...');
    const jdEmbeddings = await getEmbeddings([jdText]);
    const jdVector = jdEmbeddings[0];

    // 2. Query ChromaDB for candidate chunks (retrieve a larger set since we group them by candidate)
    console.log('Retrieving nearest document chunks from ChromaDB...');
    const queryResults = await queryNearestNeighbors(jdVector, 50);

    if (!queryResults || !queryResults.ids || queryResults.ids.length === 0 || queryResults.ids[0].length === 0) {
      console.warn('No resume chunks retrieved from vector store.');
      return { job_description: jdText, top_matches: [] };
    }

    // 3. Group retrieved chunks by candidate
    const candidates = {};
    const ids = queryResults.ids[0];
    const metadatas = queryResults.metadatas[0];
    const documents = queryResults.documents[0];
    const distances = queryResults.distances[0];

    for (let i = 0; i < ids.length; i++) {
      const meta = metadatas[i];
      const doc = documents[i];
      const dist = distances[i];
      const name = meta.candidate_name;

      if (!candidates[name]) {
        candidates[name] = {
          candidate_name: name,
          resume_path: meta.resume_path,
          years_of_experience: Number(meta.years_of_experience) || 0,
          highest_education: meta.highest_education || 'Unknown',
          skills: JSON.parse(meta.skills || '[]'),
          excerpts: [],
          bestDistance: dist
        };
      }

      candidates[name].excerpts.push(doc);
      if (dist < candidates[name].bestDistance) {
        candidates[name].bestDistance = dist;
      }
    }

    // 4. Apply filters (Strict minimum experience & mandatory skills checks)
    const candidateList = Object.values(candidates);
    console.log(`Retrieved ${candidateList.length} unique candidates. Applying filters...`);

    const filteredCandidates = candidateList.filter(candidate => {
      // Experience filter
      if (candidate.years_of_experience < minExperience) {
        console.log(`   Filtered out ${candidate.candidate_name} (Exp: ${candidate.years_of_experience} yrs < Min: ${minExperience} yrs)`);
        return false;
      }

      // Mandatory skills filter
      const candidateSkillsLower = candidate.skills.map(s => s.toLowerCase());
      for (const skill of mandatorySkills) {
        if (!candidateSkillsLower.includes(skill)) {
          console.log(`   Filtered out ${candidate.candidate_name} (Missing mandatory skill: ${skill})`);
          return false;
        }
      }

      return true;
    });

    if (filteredCandidates.length === 0) {
      console.log('No candidates passed the filters.');
      return { job_description: jdText, top_matches: [] };
    }

    // 5. Compute pre-rank score for ordering before calling the LLM
    // Pre-rank uses semantic distance + keyword skill overlaps
    const preRankedCandidates = filteredCandidates.map(candidate => {
      const skillsInJd = candidate.skills.filter(s => 
        jdText.toLowerCase().includes(s.toLowerCase())
      );
      const skillScore = candidate.skills.length > 0 
        ? (skillsInJd.length / candidate.skills.length) 
        : 0;

      // Chroma distances are typically cosine distances [0, 2] where 0 is identical.
      // Convert to similarity score [0, 1] where 1 is identical.
      const semanticSimilarity = Math.max(0, 1 - (candidate.bestDistance / 2));
      const preRankScore = (semanticSimilarity * 0.6) + (skillScore * 0.4);

      return {
        ...candidate,
        preRankScore,
        skillsInJd
      };
    }).sort((a, b) => b.preRankScore - a.preRankScore);

    // Limit candidate evaluation to topK to optimize API cost & response time
    const topCandidates = preRankedCandidates.slice(0, topK);
    console.log(`Evaluating top ${topCandidates.length} candidate profiles with Groq LLM...`);

    // 6. Generate final match score and reasoning in parallel using a retry wrapper to prevent rate limits
    const matchedProfiles = await Promise.all(
      topCandidates.map(async (candidate, index) => {
        try {
          // Introduce a tiny initial stagger (e.g. 150ms * index) to spread concurrent requests slightly
          await new Promise(resolve => setTimeout(resolve, 150 * index));
          const result = await scoreCandidateWithGroqWithRetry(jdText, candidate);
          return {
            candidate_name: candidate.candidate_name,
            resume_path: candidate.resume_path,
            match_score: Math.max(0, Math.min(100, Math.round(result.match_score))),
            matched_skills: result.matched_skills,
            relevant_excerpts: candidate.excerpts.slice(0, 3), // Return up to top 3 matching chunks
            reasoning: result.reasoning
          };
        } catch (err) {
          console.error(`Error scoring ${candidate.candidate_name} after retries:`, err.message);
          // Fallback scoring logic if Groq call fails
          const fallbackScore = Math.round(candidate.preRankScore * 100);
          return {
            candidate_name: candidate.candidate_name,
            resume_path: candidate.resume_path,
            match_score: fallbackScore,
            matched_skills: candidate.skillsInJd,
            relevant_excerpts: candidate.excerpts.slice(0, 3),
            reasoning: `Matched semantically. Experiencing Groq API issues for detailed evaluation.`
          };
        }
      })
    );

    // Final sorting based on LLM match_score
    const sortedProfiles = matchedProfiles.sort((a, b) => b.match_score - a.match_score);

    return {
      job_description: jdText,
      top_matches: sortedProfiles
    };
  } catch (error) {
    console.error('Fatal error during profile matching engine run:', error.message);
    throw error;
  }
}

/**
 * Helper to run scoreCandidateWithGroq with automatic retries and exponential backoff
 */
async function scoreCandidateWithGroqWithRetry(jdText, candidate, retries = 3, delay = 400) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await scoreCandidateWithGroq(jdText, candidate);
    } catch (err) {
      if (attempt === retries) throw err;
      const backoffDelay = delay * Math.pow(2, attempt - 1);
      console.warn(`Attempt ${attempt} for candidate ${candidate.candidate_name} failed. Retrying in ${backoffDelay}ms...`);
      await new Promise(resolve => setTimeout(resolve, backoffDelay));
    }
  }
}

/**
 * Queries Groq LLM to compute a structured match score and evaluation reasoning.
 */
async function scoreCandidateWithGroq(jdText, candidate) {
  if (!process.env.GROQ_API_KEY) {
    throw new Error('GROQ_API_KEY not defined.');
  }

  const systemPrompt = `You are a professional HR evaluator comparing a Candidate Profile against a Job Description.
Evaluate the alignment and return a valid JSON object matching this schema exactly:
{
  "match_score": 85, // Integer from 0 to 100 representing overall compatibility
  "matched_skills": ["Skill1", "Skill2"], // List of skills from the candidate profile that matched requirements
  "reasoning": "A concise, factual 2-3 sentence paragraph explaining why they fit, highlighting specific accomplishments from their excerpts, and noting any experience gaps."
}

Do not include any conversational preamble or markdown formatting. Only output the JSON object.`;

  const userPrompt = `Job Description:
${jdText}

Candidate Name: ${candidate.candidate_name}
Years of Experience: ${candidate.years_of_experience} years
Highest Education: ${candidate.highest_education}
Skills: ${candidate.skills.join(', ')}

Relevant Resume Excerpts:
${candidate.excerpts.map(e => `- "${e}"`).join('\n')}`;

  const completion = await groq.chat.completions.create({
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ],
    model: 'llama-3.1-8b-instant',
    response_format: { type: 'json_object' },
    temperature: 0
  });

  const content = completion.choices[0]?.message?.content || '{}';
  const cleanContent = cleanAndParseGroqOutput(content);
  return cleanContent;
}

function cleanAndParseGroqOutput(text) {
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  const jsonString = jsonMatch ? jsonMatch[0] : text;
  const parsed = JSON.parse(jsonString);

  return {
    match_score: typeof parsed.match_score === 'number' ? parsed.match_score : 50,
    matched_skills: Array.isArray(parsed.matched_skills) ? parsed.matched_skills : [],
    reasoning: parsed.reasoning || 'Semantic similarity match.'
  };
}
