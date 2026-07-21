import { getEmbeddings } from './embedder.js';
import { queryNearestNeighbors } from './database.js';
import Groq from 'groq-sdk';
import { loadConfig } from './config.js';
import { getTokenBudget, TokenBudget } from './rateLimiter.js';
import { log } from './logger.js';

// Config is resolved lazily so that importing this module never throws; entrypoints decide
// how to surface a bad environment.
let cachedConfig = null;
let cachedClient = null;

function groqClient() {
  if (!cachedClient) {
    cachedConfig = cachedConfig || loadConfig();
    cachedClient = new Groq({ apiKey: cachedConfig.groqApiKey });
  }
  return cachedClient;
}

function config() {
  cachedConfig = cachedConfig || loadConfig();
  return cachedConfig;
}

// Retrieval budget tuning. Section-aware chunking yields roughly one chunk per resume section,
// so the chunk budget must be several times the number of candidates we want to consider.
const ESTIMATED_CHUNKS_PER_RESUME = 6;
const CANDIDATE_POOL_MULTIPLIER = 5;
const MIN_CANDIDATE_POOL = 30;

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
    ? filters.mandatorySkills.map(normalizeSkill).filter(Boolean)
    : [];

  try {
    // 1. Generate query embedding for Job Description
    log.info('Generating vector embedding for Job Description...');
    const jdEmbeddings = await getEmbeddings([jdText]);
    const jdVector = jdEmbeddings[0];

    // 2. Query ChromaDB for candidate chunks (retrieve a larger set since we group them by candidate).
    // Push the experience constraint down into the vector store so the retrieval budget is spent
    // only on eligible candidates -- filtering it in JS afterwards silently discarded qualified
    // profiles that ranked outside the window.
    log.info('Retrieving nearest document chunks from ChromaDB...');
    const where = minExperience > 0
      ? { years_of_experience: { $gte: minExperience } }
      : null;

    // The budget is in chunks, but ranking happens per candidate, so it must scale with how
    // many chunks each resume contributes. A flat 50 was sized for the era when every resume
    // collapsed to a single chunk; with section-aware chunking it left most of the corpus
    // unreachable no matter how well a candidate fit. Over-requesting is safe -- Chroma
    // returns at most the collection size, and the LLM call count is still capped by topK.
    const candidatePoolTarget = Math.max(MIN_CANDIDATE_POOL, topK * CANDIDATE_POOL_MULTIPLIER);
    const retrievalBudget = candidatePoolTarget * ESTIMATED_CHUNKS_PER_RESUME;
    const queryResults = await queryNearestNeighbors(jdVector, retrievalBudget, where);

    if (!queryResults || !queryResults.ids || queryResults.ids.length === 0 || queryResults.ids[0].length === 0) {
      log.warn('No resume chunks retrieved from vector store.');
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

      // Group by source document, not by extracted name: two distinct people sharing a name
      // would otherwise be merged into a single profile with interleaved excerpts.
      const key = meta.resume_path || meta.candidate_name;

      if (!candidates[key]) {
        candidates[key] = {
          candidate_name: meta.candidate_name,
          resume_path: meta.resume_path,
          years_of_experience: Number(meta.years_of_experience) || 0,
          highest_education: meta.highest_education || 'Unknown',
          skills: parseSkills(meta.skills),
          excerpts: [],
          bestDistance: dist
        };
      }

      candidates[key].excerpts.push(doc);
      if (dist < candidates[key].bestDistance) {
        candidates[key].bestDistance = dist;
      }
    }

    // 4. Apply filters (Strict minimum experience & mandatory skills checks)
    const candidateList = Object.values(candidates);
    log.info(`Retrieved ${candidateList.length} unique candidates. Applying filters...`);

    const filteredCandidates = candidateList.filter(candidate => {
      // Experience filter
      if (candidate.years_of_experience < minExperience) {
        log.info(`   Filtered out ${candidate.candidate_name} (Exp: ${candidate.years_of_experience} yrs < Min: ${minExperience} yrs)`);
        return false;
      }

      // Mandatory skills filter
      const candidateSkillsNormalized = candidate.skills.map(normalizeSkill);
      for (const skill of mandatorySkills) {
        if (!candidateSkillsNormalized.some(cs => skillsEquivalent(cs, skill))) {
          log.info(`   Filtered out ${candidate.candidate_name} (Missing mandatory skill: ${skill})`);
          return false;
        }
      }

      return true;
    });

    if (filteredCandidates.length === 0) {
      log.info('No candidates passed the filters.');
      return { job_description: jdText, top_matches: [] };
    }

    // 5. Compute pre-rank score for ordering before calling the LLM
    // Pre-rank uses semantic distance + keyword skill overlaps.
    //
    // The skill component measures how much of what the JD asks for the candidate covers.
    // Normalising by the candidate's own skill count instead would penalise breadth: a senior
    // listing 10 skills and matching all 3 requirements would score below a junior listing
    // exactly those 3.
    const requiredSkills = collectSkillsMentionedInJd(jdText, filteredCandidates);
    log.info(`Detected ${requiredSkills.length} JD-relevant skill terms for pre-ranking.`);

    const preRankedCandidates = filteredCandidates.map(candidate => {
      const skillsInJd = candidate.skills.filter(s => skillMentionedInText(s, jdText));
      const skillScore = requiredSkills.length > 0
        ? (countCoveredSkills(candidate.skills, requiredSkills) / requiredSkills.length)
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
    log.info(`Evaluating top ${topCandidates.length} candidate profiles with Groq LLM...`);

    // 6. Generate final match score and reasoning. Concurrency and pacing are handled by the
    // shared token budget inside scoreCandidateWithGroq, so no artificial stagger is needed.
    const matchedProfiles = await Promise.all(
      topCandidates.map(async (candidate) => {
        try {
          const result = await scoreCandidateWithGroqWithRetry(jdText, candidate);
          return {
            candidate_name: candidate.candidate_name,
            resume_path: candidate.resume_path,
            match_score: Math.max(0, Math.min(100, Math.round(result.match_score))),
            matched_skills: result.matched_skills,
            relevant_excerpts: candidate.excerpts.slice(0, 3), // Return up to top 3 matching chunks
            reasoning: result.reasoning,
            scoring_mode: 'llm'
          };
        } catch (err) {
          log.error(`Error scoring ${candidate.candidate_name} after retries: ${err.message}`);
          // Fallback scoring logic if Groq call fails. Callers must be able to tell these
          // apart from real evaluations -- see scoring_mode.
          const fallbackScore = Math.round(candidate.preRankScore * 100);
          return {
            candidate_name: candidate.candidate_name,
            resume_path: candidate.resume_path,
            match_score: fallbackScore,
            matched_skills: candidate.skillsInJd,
            relevant_excerpts: candidate.excerpts.slice(0, 3),
            reasoning: 'Keyword and semantic similarity only -- LLM evaluation unavailable for this candidate.',
            scoring_mode: 'fallback'
          };
        }
      })
    );

    // Final sorting based on LLM match_score
    const sortedProfiles = matchedProfiles.sort((a, b) => b.match_score - a.match_score);

    const degraded = sortedProfiles.filter(p => p.scoring_mode === 'fallback').length;
    if (degraded > 0) {
      log.warn(`${degraded}/${sortedProfiles.length} results used fallback scoring; their match_score is not LLM-derived.`);
    }

    return {
      job_description: jdText,
      // Surfaced so a caller can detect silent degradation without inspecting every result.
      scoring_summary: {
        total: sortedProfiles.length,
        llm_scored: sortedProfiles.length - degraded,
        fallback_scored: degraded
      },
      top_matches: sortedProfiles
    };
  } catch (error) {
    log.error(`Fatal error during profile matching engine run: ${error.message}`);
    throw error;
  }
}

/**
 * Tests whether a skill is mentioned in free text as a whole term.
 *
 * A plain substring test produces severe false positives on short labels: 'R' and 'C' occur
 * inside almost any prose, so nearly every candidate appeared to match them. Boundaries are
 * defined against alphanumerics rather than \b so that '+' and '#' terminated labels
 * (C++, C#) still match correctly.
 */
function skillMentionedInText(skill, text) {
  const raw = String(skill ?? '').trim();
  if (!raw) return false;

  const haystack = String(text ?? '').toLowerCase();

  // Also try the label without a decorative '.js'/'js' suffix, so a JD saying "Node"
  // still matches a candidate skill recorded as "Node.js".
  const variants = new Set([raw.toLowerCase()]);
  const deSuffixed = raw.toLowerCase().replace(/\.?js$/, '').trim();
  if (deSuffixed.length > 1) variants.add(deSuffixed);

  for (const variant of variants) {
    const escaped = variant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i').test(haystack)) {
      return true;
    }
  }
  return false;
}

/**
 * Derives the set of skill terms the JD actually asks for, using the skills observed across
 * the retrieved candidates as the vocabulary. This gives pre-ranking a stable denominator.
 */
function collectSkillsMentionedInJd(jdText, candidates) {
  const vocabulary = new Map(); // normalized -> original label
  for (const candidate of candidates) {
    for (const skill of candidate.skills) {
      const key = normalizeSkill(skill);
      if (key && !vocabulary.has(key)) vocabulary.set(key, skill);
    }
  }

  return [...vocabulary.values()].filter(skill => skillMentionedInText(skill, jdText));
}

/**
 * Counts how many of the required skills a candidate covers.
 */
function countCoveredSkills(candidateSkills, requiredSkills) {
  const owned = candidateSkills.map(normalizeSkill);
  return requiredSkills.filter(req => {
    const target = normalizeSkill(req);
    return owned.some(o => skillsEquivalent(o, target));
  }).length;
}

/**
 * Normalizes a skill label for comparison: lowercased, punctuation and whitespace stripped.
 * e.g. 'Node.js' -> 'nodejs', ' React '  -> 'react'
 */
function normalizeSkill(skill) {
  return String(skill ?? '').toLowerCase().replace(/[^a-z0-9+#]/g, '');
}

// Suffixes that are decorative rather than meaningful, so 'node' and 'nodejs' are the same
// skill. Kept deliberately tiny: a general prefix match would wrongly equate 'java' with
// 'javascript'.
const EQUIVALENT_SUFFIXES = ['js'];

/**
 * Compares two already-normalized skill labels, tolerating decorative suffixes.
 */
function skillsEquivalent(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;

  const [shorter, longer] = a.length < b.length ? [a, b] : [b, a];
  return longer.startsWith(shorter)
    && EQUIVALENT_SUFFIXES.includes(longer.slice(shorter.length));
}

/**
 * Safely reads the JSON-encoded skills string stored in ChromaDB metadata.
 * A single malformed record must not abort the whole match run.
 */
function parseSkills(rawSkills) {
  try {
    const parsed = JSON.parse(rawSkills || '[]');
    return Array.isArray(parsed) ? parsed.map(s => String(s)) : [];
  } catch {
    log.warn('   Warning: could not parse stored skills metadata. Defaulting to [].');
    return [];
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
      log.warn(`Attempt ${attempt} for candidate ${candidate.candidate_name} failed (${err.message.slice(0, 80)}). Retrying in ${backoffDelay}ms...`);
      await new Promise(resolve => setTimeout(resolve, backoffDelay));
    }
  }
}

/**
 * Queries Groq LLM to compute a structured match score and evaluation reasoning.
 */
async function scoreCandidateWithGroq(jdText, candidate) {
  const cfg = config();

  // The previous prompt asked only for reasons the candidate fits, so the model obliged for
  // everyone -- a data scientist and an embedded engineer were both described as "a strong
  // fit for the senior backend role". Scoring bands and a mandatory gap sentence force it to
  // discriminate instead of advocate.
  const systemPrompt = `You are a professional HR evaluator comparing a Candidate Profile against a Job Description.
You are assessing suitability, not writing a recommendation. Most candidates are NOT a strong fit.

Score using these bands:
  90-100  Direct match: same discipline, meets or exceeds every core requirement.
  70-89   Strong: same discipline, minor gaps in secondary requirements only.
  50-69   Partial: adjacent discipline or transferable skills, missing a core requirement.
  25-49   Weak: either a different discipline with only incidental overlap (shared tools or
          language), OR the right discipline but missing the named core technology or falling
          well short of the stated seniority/experience requirement.
  0-24    Not relevant to this role.

Rules:
- Judge discipline fit first. A backend engineer applying to a frontend role is at best partial,
  no matter how senior they are or how many tools they share.
- "matched_skills" must contain only skills present in the candidate's listed skills. Never
  invent one, and never include a skill the job description does not ask for.
- "reasoning" is 2-3 factual sentences. Cite a specific accomplishment from the excerpts, and
  ALWAYS end with one sentence beginning "Gap:" naming the most significant shortfall against
  this specific job description. If there is genuinely no gap, write "Gap: none identified."
- Do not use praise language ("excellent", "impressive", "perfect candidate"). State facts.

Decide the band FIRST from discipline fit, then pick a number inside it. Do not default to a
high score because the candidate is competent -- competence in a different discipline is a
partial match, not a strong one.

Return a valid JSON object matching this schema exactly:
{
  "match_score": <integer, chosen from the bands above>,
  "matched_skills": ["Skill1", "Skill2"],
  "reasoning": "..."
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

  // Reserve budget before dispatching so concurrent scorers queue against the real TPM
  // ceiling rather than a guessed delay.
  const budget = getTokenBudget(cfg);
  const handle = await budget.acquire(TokenBudget.estimate(systemPrompt + userPrompt, 300));

  let completion;
  try {
    completion = await groqClient().chat.completions.create({
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ],
      model: cfg.groqModel,
      response_format: { type: 'json_object' },
      temperature: 0
    });
  } finally {
    handle.settle(completion?.usage?.total_tokens);
  }

  const content = completion.choices[0]?.message?.content || '{}';
  return cleanAndParseGroqOutput(content);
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
