/**
 * Minimal levelled logger.
 *
 * Every diagnostic goes to stderr so that stdout carries only the actual result payload.
 * Mixing progress messages into stdout corrupts `node job_matcher.js ... > out.json` and
 * any downstream `| jq` pipeline.
 *
 * Verbosity is controlled by LOG_LEVEL: silent | error | warn | info (default) | debug.
 */
const LEVELS = { silent: 0, error: 1, warn: 2, info: 3, debug: 4 };

function resolveLevel() {
  const requested = String(process.env.LOG_LEVEL || '').toLowerCase();
  return requested in LEVELS ? LEVELS[requested] : LEVELS.info;
}

let threshold = resolveLevel();

/** Re-reads LOG_LEVEL. Useful after dotenv.config() has run. */
export function refreshLogLevel() {
  threshold = resolveLevel();
}

function emit(level, prefix, args) {
  if (threshold < level) return;
  process.stderr.write(`${prefix}${args.map(format).join(' ')}\n`);
}

function format(value) {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.stack || value.message;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export const log = {
  error: (...args) => emit(LEVELS.error, 'ERROR: ', args),
  warn: (...args) => emit(LEVELS.warn, 'WARN: ', args),
  info: (...args) => emit(LEVELS.info, '', args),
  debug: (...args) => emit(LEVELS.debug, 'DEBUG: ', args)
};

/** Writes result payloads to stdout. The only thing that should ever go there. */
export function writeResult(text) {
  process.stdout.write(`${text}\n`);
}
