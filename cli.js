import readline from 'readline/promises';
import { stdin as input, stdout as output } from 'process';
import { exec } from 'child_process';
import util from 'util';
import fs from 'fs/promises';
import path from 'path';
import { matchJobDescription } from './src/engine.js';
import { VectorStoreUnavailableError } from './src/database.js';
import { loadConfigOrExit } from './src/config.js';

const execPromise = util.promisify(exec);

// This is an interactive console, so its menus and results are the user interface and
// legitimately belong on stdout via console.log. Non-interactive entrypoints
// (resume_rag.js, job_matcher.js) log to stderr instead so their output stays pipeable.
async function runInteractiveCLI() {
  loadConfigOrExit();

  const rl = readline.createInterface({ input, output });
  let exitMenu = false;

  console.clear();
  console.log('======================================================');
  console.log('    RAG PROFILE MATCHING SYSTEM INTERACTIVE CONSOLE   ');
  console.log('======================================================\n');

  console.log('Running automatic initial ingestion pipeline (this may take a few seconds)...');
  try {
    const { stdout } = await execPromise('node resume_rag.js');
    console.log(stdout.trim());
  } catch (err) {
    console.error('Error during initial ingestion:', err.message);
  }

  while (!exitMenu) {
    console.log('\n--- Main Menu ---');
    console.log('1. Interactive Job Matching (Query & Filter Profiles)');
    console.log('2. Run Ingestion Pipeline (Index resumes from updated directory)');
    console.log('3. Exit');

    const choice = await rl.question('\nSelect an option (1-3): ');
    
    switch (choice.trim()) {
      case '1':
        await handleJobMatchingOption(rl);
        break;

      case '2':
        const customDir = await rl.question('\nEnter directory path for resumes (default: ./resumes): ');
        const dirArg = customDir.trim() ? ` --dir "${customDir.trim()}"` : '';
        console.log('\nRunning RAG ingestion pipeline (this may take a few seconds)...');
        try {
          const { stdout } = await execPromise(`node resume_rag.js${dirArg}`);
          console.log(stdout.trim());
        } catch (err) {
          console.error('Error running ingestion:', err.message);
        }
        break;

      case '3':
        console.log('\nExiting Interactive Console. Goodbye!');
        exitMenu = true;
        break;

      default:
        console.log('\nInvalid choice. Please enter a number between 1 and 3.');
    }
  }

  rl.close();
}

async function handleJobMatchingOption(rl) {
  console.log('\n--- Interactive Job Matching Scorer ---');
  
  const jdInputType = await rl.question('Do you want to provide (F)ile path or type raw (T)ext? (F/T): ');
  let jdText = '';

  if (jdInputType.trim().toLowerCase() === 't') {
    jdText = await rl.question('\nEnter/paste Job Description text: ');
  } else {
    const jdPath = await rl.question('\nEnter path to Job Description file (e.g. ./job_descriptions/senior_frontend_dev.txt): ');
    try {
      jdText = await fs.readFile(jdPath.trim(), 'utf-8');
      console.log(`Loaded JD successfully from: ${jdPath}`);
    } catch (err) {
      console.error(`Error reading file: ${err.message}`);
      return;
    }
  }

  if (!jdText.trim()) {
    console.error('Error: Job Description cannot be empty.');
    return;
  }

  const expStr = await rl.question('\nEnter minimum experience filter in years (default: 0): ');
  const minExperience = Number(expStr) || 0;

  const skillsStr = await rl.question('\nEnter comma-separated list of mandatory skills (optional): ');
  const mandatorySkills = skillsStr ? skillsStr.split(',').map(s => s.trim()) : [];

  const topKStr = await rl.question('\nEnter maximum matches to return (default: 5): ');
  const topK = Number(topKStr) || 5;

  console.log('\nQuerying vector store and scoring matches...');
  try {
    const filters = { minExperience, mandatorySkills };
    const results = await matchJobDescription(jdText, filters, topK);

    console.log('\n================ MATCHING RESULTS ================');
    console.log(JSON.stringify(results, null, 2));
    console.log('==================================================');

    const saveChoice = await rl.question('\nWould you like to save results to a JSON file? (y/n): ');
    if (saveChoice.trim().toLowerCase() === 'y') {
      const outputPath = await rl.question('Enter output file path (e.g. ./results.json): ');
      const absoluteOutputPath = path.resolve(outputPath.trim());
      await fs.mkdir(path.dirname(absoluteOutputPath), { recursive: true });
      await fs.writeFile(absoluteOutputPath, JSON.stringify(results, null, 2), 'utf-8');
      console.log(`Saved successfully to: ${absoluteOutputPath}`);
    }
  } catch (err) {
    if (err instanceof VectorStoreUnavailableError) {
      console.error(`\n${err.message}`);
    } else {
      console.error('Error during job matching calculation:', err.message);
    }
  }
}

runInteractiveCLI();
