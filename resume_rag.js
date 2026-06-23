import fs from 'fs/promises';
import path from 'path';
import { parseDocument } from './src/parser.js';
import { chunkResume } from './src/chunker.js';
import { extractMetadata } from './src/metadata.js';
import { getEmbeddings } from './src/embedder.js';
import { upsertCandidate } from './src/database.js';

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

  if (!process.env.GROQ_API_KEY) {
    console.error('Error: GROQ_API_KEY environment variable is not defined.');
    console.error('Please configure your .env file with your GROQ_API_KEY before running ingestion.');
    process.exit(1);
  }

  console.log(`Starting RAG ingestion pipeline using directory: ${resumesDir}`);

  try {
    // Check if target directory exists
    try {
      await fs.access(resumesDir);
    } catch {
      console.error(`Error: Ingestion directory "${resumesDir}" does not exist. Creating it now.`);
      await fs.mkdir(resumesDir, { recursive: true });
      console.log(`Ingestion folder created at "${resumesDir}". Please add resumes (.pdf, .docx, .txt) and re-run.`);
      return;
    }

    const files = await fs.readdir(resumesDir);
    const validExtensions = ['.pdf', '.docx', '.txt', '.md'];
    const documentFiles = files.filter(file => 
      validExtensions.includes(path.extname(file).toLowerCase())
    );

    if (documentFiles.length === 0) {
      console.log('No valid documents found in the target directory. Exiting ingestion.');
      return;
    }

    console.log(`Found ${documentFiles.length} candidate documents to process.\n`);

    for (let i = 0; i < documentFiles.length; i++) {
      const fileName = documentFiles[i];
      const filePath = path.join(resumesDir, fileName);
      console.log(`[${i + 1}/${documentFiles.length}] Processing: ${fileName}`);

      try {
        // 1. Load and Parse document text
        const text = await parseDocument(filePath);
        if (!text.trim()) {
          console.warn(`Warning: Extracted text from "${fileName}" is empty. Skipping.`);
          continue;
        }

        // 2. Fragment document into section-aware chunks
        const chunks = chunkResume(text);
        if (chunks.length === 0) {
          console.warn(`Warning: Chunking returned 0 chunks for "${fileName}". Skipping.`);
          continue;
        }

        // 3. Extract metadata variables using Groq API
        console.log(`   Extracting metadata using Groq...`);
        const metadata = await extractMetadata(text);
        const candidateName = metadata.candidate_name !== 'Unknown' 
          ? metadata.candidate_name 
          : path.basename(fileName, path.extname(fileName));

        console.log(`   Candidate: ${candidateName} | Exp: ${metadata.years_of_experience} yrs | Education: ${metadata.highest_education}`);

        // 4. Generate embeddings locally for chunks using BGE
        console.log(`   Generating local BGE embeddings for ${chunks.length} chunks...`);
        const chunkTexts = chunks.map(c => c.text);
        const embeddings = await getEmbeddings(chunkTexts);

        // 5. Store vector and metadata mapping to ChromaDB
        console.log(`   Saving vectors & metadata to ChromaDB...`);
        await upsertCandidate(candidateName, filePath, chunks, embeddings, metadata);

        console.log(`   Ingestion complete for: ${fileName}\n`);
      } catch (fileError) {
        console.error(`Failed to ingest file "${fileName}" due to error:`, fileError.message);
        console.log(`Continuing to next file...\n`);
      }
    }

    console.log('Ingestion pipeline completed successfully!');
  } catch (error) {
    console.error('Ingestion pipeline crashed with fatal error:', error.message);
  }
}

runIngestion();
