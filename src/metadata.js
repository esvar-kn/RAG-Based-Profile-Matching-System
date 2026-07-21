import { log } from './logger.js';
import Groq from 'groq-sdk';
import { loadConfig } from './config.js';
import { getTokenBudget, TokenBudget } from './rateLimiter.js';

// Resolved lazily so importing this module never throws on a bad environment.
let cachedConfig = null;
let cachedClient = null;

function config() {
  cachedConfig = cachedConfig || loadConfig();
  return cachedConfig;
}

function groqClient() {
  if (!cachedClient) cachedClient = new Groq({ apiKey: config().groqApiKey });
  return cachedClient;
}

/**
 * Extracts structured metadata from raw resume text using the Groq API.
 * Uses JSON Mode for structural reliability.
 * 
 * @param {string} resumeText - Raw text content of the resume.
 * @returns {Promise<{candidate_name: string, skills: string[], years_of_experience: number, highest_education: string}>}
 */
export async function extractMetadata(resumeText) {
  if (!process.env.GROQ_API_KEY) {
    log.warn('Warning: GROQ_API_KEY environment variable is not defined. Returning default metadata.');
    return getDefaultMetadata();
  }

  // The model only transcribes date labels; every interpretation (resolving "Present",
  // handling year-only granularity, merging overlaps) happens in JS below. Asking the model
  // to compute the total understated experience by ~3.6 years on average and it never
  // overstated -- it has no reliable notion of the current date and is poor at merging spans.
  // Asking it to *normalise* dates failed too: it silently invents "-01" for year-only
  // entries and passes "Present" through verbatim. Transcription is the one part it does well.
  const systemPrompt = `You are an expert AI recruiting assistant.
Your task is to analyze candidate resume text and extract key metadata parameters.

For "roles", list every professional position the candidate held. Do NOT compute totals or
durations, and do NOT reformat dates. Copy each date label exactly as the resume writes it:
- If the resume says "Jan 2022", write "Jan 2022". If it says "2022", write "2022".
- If the role is ongoing, copy that word too: "Present", "Current", "Now".
- Never add a month the resume does not state.
- Exclude internships, degrees, and coursework.
- List concurrent roles separately; overlaps are resolved later.
- If the resume has no work history at all, return an empty list. Never invent a role, and
  never put descriptive prose in a date field.

For "stated_total_experience": if the resume text explicitly asserts a total anywhere (for
example a summary reading "Engineer with 6 years of experience"), copy that number. If no
such total is stated, use null. This is independent of "roles" -- fill in both when both
are present.

You MUST output a valid JSON object matching the schema below:
{
  "candidate_name": "Full name of candidate (default 'Unknown')",
  "skills": ["List of extracted skills normalized to standard terms. Example: 'JS' -> 'JavaScript', 'React.js' -> 'React' (default [])"],
  "roles": [{ "title": "Job title", "start": "date exactly as written", "end": "date exactly as written, or Present" }],
  "stated_total_experience": null,
  "highest_education": "Highest degree completed, e.g., 'B.S. in Computer Science', 'M.S. in Software Engineering' (default 'Unknown')"
}

Do not include any conversational text or markdown formatting in your response. Only return the JSON object.`;

  const retries = 3;
  const delay = 400;
  let lastError = null;

  for (let attempt = 1; attempt <= retries; attempt++) {
    // Reserve against the shared token budget so bulk ingest paces itself instead of
    // burning the per-minute allowance and stalling on 429s.
    const budget = getTokenBudget(config());
    const handle = await budget.acquire(TokenBudget.estimate(systemPrompt + resumeText, 500));
    let chatCompletion;
    try {
      chatCompletion = await groqClient().chat.completions.create({
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: resumeText }
        ],
        model: config().groqModel,
        response_format: { type: 'json_object' },
        temperature: 0
      });

      const responseText = chatCompletion.choices[0]?.message?.content || '{}';
      return cleanAndParseJSON(responseText);
    } catch (error) {
      lastError = error;
      if (attempt < retries) {
        const backoffDelay = delay * Math.pow(2, attempt - 1);
        log.warn(`Groq metadata extraction attempt ${attempt} failed: ${error.message}. Retrying in ${backoffDelay}ms...`);
        await new Promise(resolve => setTimeout(resolve, backoffDelay));
      }
    } finally {
      // Always release the in-flight slot, and reconcile the estimate with actual usage.
      handle.settle(chatCompletion?.usage?.total_tokens);
    }
  }

  log.error('Error extracting metadata via Groq after retries:', lastError.message);
  return getDefaultMetadata();
}

const MONTH_NAMES = [
  'jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'
];
const ONGOING = /^(present|current|now|ongoing|to date|till date|date)$/i;

/**
 * Converts a free-form resume date label into an absolute month index, or null if unparseable.
 *
 * Handles "Mar 2021", "March 2021", "03/2021", "2021-03", "2021", and ongoing markers.
 *
 * A year-only date is a range, not a point: "2023" as a start could be any month of 2023.
 * Anchoring it to January inflates every such span by roughly half a year, so year-only
 * bounds are placed mid-year -- the expected value when no month is stated.
 */
function toMonthIndex(label, position, nowIndex) {
  const raw = String(label ?? '').trim();
  if (!raw) return null;
  if (ONGOING.test(raw)) return nowIndex;

  const ym = /^(\d{4})[-/](\d{1,2})$/.exec(raw);
  if (ym) {
    const month = Number(ym[2]);
    if (month >= 1 && month <= 12) return Number(ym[1]) * 12 + (month - 1);
    return null;
  }

  const my = /^(\d{1,2})[-/](\d{4})$/.exec(raw);
  if (my) {
    const month = Number(my[1]);
    if (month >= 1 && month <= 12) return Number(my[2]) * 12 + (month - 1);
    return null;
  }

  const named = /^([a-z]+)\.?\s+(\d{4})$/i.exec(raw);
  if (named) {
    const idx = MONTH_NAMES.indexOf(named[1].slice(0, 3).toLowerCase());
    if (idx !== -1) return Number(named[2]) * 12 + idx;
    return null;
  }

  const yearOnly = /^(\d{4})$/.exec(raw);
  if (yearOnly) {
    const year = Number(yearOnly[1]);
    return position === 'end' ? year * 12 + 5 : year * 12 + 6; // June for ends, July for starts
  }

  return null;
}

/**
 * Total non-overlapping duration of a set of roles, in years.
 * Concurrent roles are merged so a period is only ever counted once.
 *
 * @param {Array<{start: string, end: string}>} roles
 * @returns {number} Years, rounded to one decimal place.
 */
export function calculateExperienceYears(roles, now = new Date()) {
  if (!Array.isArray(roles)) return 0;

  const nowIndex = now.getFullYear() * 12 + now.getMonth();

  const intervals = roles
    .map(r => [toMonthIndex(r?.start, 'start', nowIndex), toMonthIndex(r?.end, 'end', nowIndex)])
    // An ongoing role with an unparseable end is still evidence of experience: fall back to now.
    .map(([s, e], i) => [s, e === null && roles[i]?.end === undefined ? nowIndex : e])
    .filter(([s, e]) => s !== null && e !== null && e >= s)
    .sort((a, b) => a[0] - b[0]);

  let months = 0;
  let spanStart = null;
  let spanEnd = null;

  for (const [start, end] of intervals) {
    if (spanStart === null) {
      spanStart = start;
      spanEnd = end;
    } else if (start <= spanEnd + 1) {
      // Overlapping or directly adjacent -- extend the current span rather than adding.
      spanEnd = Math.max(spanEnd, end);
    } else {
      months += spanEnd - spanStart + 1;
      spanStart = start;
      spanEnd = end;
    }
  }
  if (spanStart !== null) months += spanEnd - spanStart + 1;

  return Math.round((months / 12) * 10) / 10;
}

/**
 * Safe JSON parsing helper with fallback regex cleanups.
 */
function cleanAndParseJSON(text) {
  try {
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    const cleanedText = jsonMatch ? jsonMatch[0] : text;
    const parsed = JSON.parse(cleanedText);

    const roles = Array.isArray(parsed.roles) ? parsed.roles : [];
    let years = calculateExperienceYears(roles);

    // Dated roles are the strongest evidence, so they win whenever they exist. Some resumes
    // only assert a total in prose ("5 years of experience") with no dated history at all --
    // fall back to that claim rather than reporting 0 and silently failing an --exp filter.
    if (years === 0) {
      const claimed = parsed.stated_total_experience ?? parsed.years_of_experience;
      if (claimed !== undefined && claimed !== null) {
        const n = typeof claimed === 'string'
          ? Number(claimed.match(/[\d.]+/)?.[0] ?? 0)
          : Number(claimed) || 0;
        if (Number.isFinite(n) && n > 0) years = n;
      }
    }

    return {
      candidate_name: parsed.candidate_name || 'Unknown',
      skills: Array.isArray(parsed.skills) ? parsed.skills.map(s => String(s).trim()) : [],
      years_of_experience: years,
      highest_education: parsed.highest_education || 'Unknown'
    };
  } catch (e) {
    log.error('JSON parsing failed. Returning default metadata. Original text:', text, e.message);
    return getDefaultMetadata();
  }
}

function getDefaultMetadata() {
  return {
    candidate_name: 'Unknown',
    skills: [],
    years_of_experience: 0,
    highest_education: 'Unknown'
  };
}
