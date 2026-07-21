import fs from 'fs/promises';
import path from 'path';
import { matchJobDescription } from './src/engine.js';
import { loadConfigOrExit } from './src/config.js';
import { VectorStoreUnavailableError } from './src/database.js';
import { log, writeResult } from './src/logger.js';

/**
 * CLI interface for matching Job Descriptions against the indexed resumes.
 */
async function runMatcher() {
  const args = process.argv.slice(2);

  // Check if help was requested
  if (args.includes('--help') || args.includes('-h') || args.length === 0) {
    printHelp();
    return;
  }

  // Parse arguments
  let jdPath = getArgValue(args, '--jd');
  let jdText = getArgValue(args, '--jd-text');

  loadConfigOrExit();

  const minExp = getArgValue(args, '--exp') || 0;
  const skillsStr = getArgValue(args, '--skills') || '';
  const topKVal = getArgValue(args, '--top-k') || 10;
  const outputPath = getArgValue(args, '--output');

  const mandatorySkills = skillsStr ? skillsStr.split(',').map(s => s.trim()) : [];
  const topK = Number(topKVal) || 10;

  let finalJdText = '';

  try {
    if (jdText) {
      finalJdText = jdText;
    } else if (jdPath) {
      finalJdText = await fs.readFile(jdPath, 'utf-8');
    } else {
      log.error('You must provide a job description via either --jd <file_path> or --jd-text <raw_text>.');
      printHelp();
      process.exitCode = 2;
      return;
    }

    if (!finalJdText.trim()) {
      log.error('The provided job description is empty.');
      process.exitCode = 2;
      return;
    }

    log.info('Initializing Job Matcher...');
    log.info(`Filters - Min Experience: ${minExp} yrs | Mandatory Skills: [${mandatorySkills.join(', ')}]`);
    log.info(`Top-K Matches Limit: ${topK}`);

    const filters = {
      minExperience: minExp,
      mandatorySkills
    };

    // Run the matching engine
    const results = await matchJobDescription(finalJdText, filters, topK);

    const jsonOutput = JSON.stringify(results, null, 2);

    if (outputPath) {
      const absoluteOutputPath = path.resolve(outputPath);
      await fs.mkdir(path.dirname(absoluteOutputPath), { recursive: true });
      await fs.writeFile(absoluteOutputPath, jsonOutput, 'utf-8');
      log.info(`Matches successfully written to file: ${absoluteOutputPath}`);
    } else {
      // Bare JSON on stdout, so `> out.json` and `| jq` both work.
      writeResult(jsonOutput);
    }

  } catch (error) {
    // A non-zero exit code matters for scripting and CI.
    if (error instanceof VectorStoreUnavailableError) {
      log.error(error.message);
    } else {
      log.error(`Error running matcher CLI: ${error.message}`);
    }
    process.exitCode = 1;
  }
}

/**
 * Helper to fetch values from command line arguments
 */
function getArgValue(args, flag) {
  const index = args.indexOf(flag);
  if (index !== -1 && args[index + 1]) {
    return args[index + 1];
  }
  return null;
}

function printHelp() {
  console.log(`
RAG-Based Profile Matching CLI
------------------------------
Usage:
  node job_matcher.js [options]

Options:
  --jd <path>         Path to job description text file.
  --jd-text <text>    Raw text of the job description (alternative to --jd).
  --exp <number>      Minimum years of experience filter (default: 0).
  --skills <csv>      Comma-separated list of mandatory skills.
  --top-k <number>    Limit of top matching profiles returned (default: 10).
  --output <path>     Write structured JSON results directly to a file instead of stdout.
  --help, -h          Print this help documentation.

Examples:
  node job_matcher.js --jd ./job_descriptions/backend_dev.txt --exp 5
  node job_matcher.js --jd-text "We need a React developer" --skills "React,JavaScript" --top-k 3
`);
}

runMatcher();
