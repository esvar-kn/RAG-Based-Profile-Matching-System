import { log } from './logger.js';
import fs from 'fs/promises';
import path from 'path';
import pdfParse from 'pdf-parse';
import mammoth from 'mammoth';

/**
 * Extracts raw text content from PDF, DOCX, or text files.
 * Handles exceptions and returns the cleaned text.
 * 
 * @param {string} filePath - Absolute or relative path to the document file.
 * @returns {Promise<string>} Cleaned text content of the document.
 */
export async function parseDocument(filePath) {
  try {
    const ext = path.extname(filePath).toLowerCase();
    const dataBuffer = await fs.readFile(filePath);

    if (ext === '.pdf') {
      const pdfData = await pdfParse(dataBuffer);
      return pdfData.text || '';
    } else if (ext === '.docx') {
      const docxData = await mammoth.extractRawText({ buffer: dataBuffer });
      return docxData.value || '';
    } else if (ext === '.txt' || ext === '.md') {
      return dataBuffer.toString('utf-8');
    } else {
      throw new Error(`Unsupported file type: ${ext}`);
    }
  } catch (error) {
    log.error(`Error parsing document at ${filePath}:`, error.message);
    throw error;
  }
}
