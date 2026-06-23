import Groq from 'groq-sdk';
import dotenv from 'dotenv';

dotenv.config();

// Initialize Groq client
const groq = new Groq({
  apiKey: process.env.GROQ_API_KEY || ''
});

/**
 * Extracts structured metadata from raw resume text using the Groq API.
 * Uses JSON Mode for structural reliability.
 * 
 * @param {string} resumeText - Raw text content of the resume.
 * @returns {Promise<{candidate_name: string, skills: string[], years_of_experience: number, highest_education: string}>}
 */
export async function extractMetadata(resumeText) {
  if (!process.env.GROQ_API_KEY) {
    console.warn('Warning: GROQ_API_KEY environment variable is not defined. Returning default metadata.');
    return getDefaultMetadata();
  }

  const systemPrompt = `You are an expert AI recruiting assistant.
Your task is to analyze candidate resume text and extract key metadata parameters.

Steps to calculate years_of_experience:
1. Identify all job roles and their start/end dates.
2. For any overlapping/concurrent roles (roles held at the same time), merge their date ranges so that the period is only counted once.
   CRITICAL: If a candidate has concurrent/overlapping roles in the same timeline (e.g. Lead Developer from Jan 2022 - Dec 2022 AND Software Engineer from Jan 2022 - Dec 2022), the total duration for this period is EXACTLY 1.0 year of experience, NOT 2.0. Do NOT sum concurrent durations.
3. Do not double-count overlapping months. Exclude internships and degrees.
4. Calculate the final sum of non-overlapping calendar years.

You MUST output a valid JSON object matching the schema below:
{
  "candidate_name": "Full name of candidate (default 'Unknown')",
  "skills": ["List of extracted skills normalized to standard terms. Example: 'JS' -> 'JavaScript', 'React.js' -> 'React' (default [])"],
  "years_of_experience": 1.0, // The calculated non-overlapping calendar years of experience (default 0)
  "highest_education": "Highest degree completed, e.g., 'B.S. in Computer Science', 'M.S. in Software Engineering' (default 'Unknown')"
}

Do not include any conversational text or markdown formatting in your response. Only return the JSON object.`;

  const retries = 3;
  const delay = 400;
  let lastError = null;

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const chatCompletion = await groq.chat.completions.create({
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: resumeText }
        ],
        model: 'llama-3.1-8b-instant',
        response_format: { type: 'json_object' },
        temperature: 0
      });

      const responseText = chatCompletion.choices[0]?.message?.content || '{}';
      return cleanAndParseJSON(responseText);
    } catch (error) {
      lastError = error;
      if (attempt < retries) {
        const backoffDelay = delay * Math.pow(2, attempt - 1);
        console.warn(`Groq metadata extraction attempt ${attempt} failed: ${error.message}. Retrying in ${backoffDelay}ms...`);
        await new Promise(resolve => setTimeout(resolve, backoffDelay));
      }
    }
  }

  console.error('Error extracting metadata via Groq after retries:', lastError.message);
  return getDefaultMetadata();
}

/**
 * Safe JSON parsing helper with fallback regex cleanups.
 */
function cleanAndParseJSON(text) {
  try {
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    const cleanedText = jsonMatch ? jsonMatch[0] : text;
    const parsed = JSON.parse(cleanedText);

    let years = parsed.years_of_experience;
    if (typeof years === 'string') {
      const match = years.match(/[\d.]+/);
      years = match ? Number(match[0]) : 0;
    } else {
      years = Number(years) || 0;
    }

    return {
      candidate_name: parsed.candidate_name || 'Unknown',
      skills: Array.isArray(parsed.skills) ? parsed.skills.map(s => String(s).trim()) : [],
      years_of_experience: years,
      highest_education: parsed.highest_education || 'Unknown'
    };
  } catch (e) {
    console.error('JSON parsing failed. Returning default metadata. Original text:', text, e.message);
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
