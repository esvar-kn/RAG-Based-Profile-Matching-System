import fs from 'fs/promises';
import path from 'path';
import { parseDocument } from './src/parser.js';
import { chunkResume } from './src/chunker.js';
import { extractMetadata } from './src/metadata.js';
import { getEmbeddings } from './src/embedder.js';
import { upsertCandidate, VectorStoreUnavailableError } from './src/database.js';
import { loadConfigOrExit } from './src/config.js';
import { log } from './src/logger.js';

/**
 * Main ingestion routine that indexes all documents inside the target directory.
 */
async function runIngestion() {
  // Parse command line arguments (e.g. node resume_rag.js --dir ./my_resumes)
  const args = process.argv.slice(2);
  let resumesDir = './resumes';

  const dirArgIndex = args.indexOf('--dir');
  if (dirArgIndex !== -1 && args[dirArgIndex + 1]) {
    resumesDir = args[dirArgIndex + 1];
  }

  loadConfigOrExit();

  log.info(`Starting RAG ingestion pipeline using directory: ${resumesDir}`);

  try {
    // Check if target directory exists
    try {
      await fs.access(resumesDir);
    } catch {
      log.error(`Error: Ingestion directory "${resumesDir}" does not exist. Creating it now.`);
      await fs.mkdir(resumesDir, { recursive: true });
      log.info(`Ingestion folder created at "${resumesDir}". Please add resumes (.pdf, .docx, .txt) and re-run.`);
      return;
    }

    const files = await fs.readdir(resumesDir);
    const validExtensions = ['.pdf', '.docx', '.txt', '.md'];
    const documentFiles = files.filter(file => 
      validExtensions.includes(path.extname(file).toLowerCase())
    );

    if (documentFiles.length === 0) {
      log.info('No valid documents found in the target directory. Exiting ingestion.');
      return;
    }

    log.info(`Found ${documentFiles.length} candidate documents to process.\n`);

    for (let i = 0; i < documentFiles.length; i++) {
      const fileName = documentFiles[i];
      const filePath = path.join(resumesDir, fileName);
      log.info(`[${i + 1}/${documentFiles.length}] Processing: ${fileName}`);

      try {
        // 1. Load and Parse document text
        const text = await parseDocument(filePath);
        if (!text.trim()) {
          log.warn(`Warning: Extracted text from "${fileName}" is empty. Skipping.`);
          continue;
        }

        // 2. Fragment document into section-aware chunks
        const chunks = chunkResume(text);
        if (chunks.length === 0) {
          log.warn(`Warning: Chunking returned 0 chunks for "${fileName}". Skipping.`);
          continue;
        }

        // 3. Extract metadata variables using Groq API
        log.info(`   Extracting metadata using Groq...`);
        const metadata = await extractMetadata(text);
        const candidateName = metadata.candidate_name !== 'Unknown' 
          ? metadata.candidate_name 
          : path.basename(fileName, path.extname(fileName));

        log.info(`   Candidate: ${candidateName} | Exp: ${metadata.years_of_experience} yrs | Education: ${metadata.highest_education}`);

        // 4. Generate embeddings locally for chunks using BGE
        log.info(`   Generating local BGE embeddings for ${chunks.length} chunks...`);
        const chunkTexts = chunks.map(c => c.text);
        const embeddings = await getEmbeddings(chunkTexts);

        // 5. Store vector and metadata mapping to ChromaDB
        log.info(`   Saving vectors & metadata to ChromaDB...`);
        await upsertCandidate(candidateName, filePath, chunks, embeddings, metadata);

        log.info(`   Ingestion complete for: ${fileName}\n`);
      } catch (fileError) {
        log.error(`Failed to ingest file "${fileName}" due to error:`, fileError.message);
        log.info(`Continuing to next file...\n`);
      }
    }

    log.info('Ingestion pipeline completed successfully!');
  } catch (error) {
    if (error instanceof VectorStoreUnavailableError) {
      log.error(error.message);
    } else {
      log.error(`Ingestion pipeline crashed with fatal error: ${error.message}`);
    }
    process.exitCode = 1;
  }
}

runIngestion();
