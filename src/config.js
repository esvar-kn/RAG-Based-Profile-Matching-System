/**
 * Central configuration, validated once at process start.
 *
 * Every entrypoint calls loadConfig() before doing work so that a misconfigured environment
 * fails immediately with an actionable message, rather than surfacing later as an opaque
 * auth error midway through an ingest.
 */
import dotenv from 'dotenv';
import { refreshLogLevel } from './logger.js';

dotenv.config();
refreshLogLevel();

export class ConfigError extends Error {
  constructor(problems) {
    super(`Configuration invalid:\n  - ${problems.join('\n  - ')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

function positiveInt(raw, fallback, name, problems) {
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    problems.push(`${name} must be a positive number (got "${raw}")`);
    return fallback;
  }
  return n;
}

/**
 * @param {Object} [options]
 * @param {boolean} [options.requireGroqKey=true] Ingest and match both need the API key.
 * @returns {Object} Frozen config object.
 */
export function loadConfig({ requireGroqKey = true } = {}) {
  const problems = [];

  const groqApiKey = (process.env.GROQ_API_KEY || '').trim();
  if (requireGroqKey && !groqApiKey) {
    problems.push('GROQ_API_KEY is not set. Copy .env.example to .env and add your key from https://console.groq.com/');
  }

  const chromaPath = (process.env.CHROMADB_PATH || 'http://localhost:8000').trim();
  try {
    const url = new URL(chromaPath);
    if (!['http:', 'https:'].includes(url.protocol)) {
      problems.push(`CHROMADB_PATH must be an http(s) URL (got "${chromaPath}")`);
    }
  } catch {
    problems.push(`CHROMADB_PATH is not a valid URL (got "${chromaPath}")`);
  }

  const config = {
    groqApiKey,
    chromaPath,
    groqModel: (process.env.GROQ_MODEL || 'llama-3.1-8b-instant').trim(),
    // Free tier default. Raise this to match your Groq plan's tokens-per-minute allowance.
    groqTpm: positiveInt(process.env.GROQ_TPM, 6000, 'GROQ_TPM', problems),
    groqMaxConcurrency: positiveInt(process.env.GROQ_MAX_CONCURRENCY, 4, 'GROQ_MAX_CONCURRENCY', problems)
  };

  if (problems.length) throw new ConfigError(problems);
  return Object.freeze(config);
}

/**
 * Wrapper for entrypoints: prints a clean message and exits rather than dumping a stack.
 */
export function loadConfigOrExit(options) {
  try {
    return loadConfig(options);
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }
}
