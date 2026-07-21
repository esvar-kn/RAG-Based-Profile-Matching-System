/**
 * Splitting resume text into section-aware chunks.
 * Handles headings like Education, Work Experience, Skills, Projects, Certifications, and Summary.
 * Large sections are sub-chunked by paragraphs to stay under the embedding model token limit.
 * 
 * @param {string} text - Raw text content of the resume.
 * @returns {Array<{text: string, metadata: {section_type: string}}>} Array of chunks with section metadata.
 */
export function chunkResume(text) {
  if (!text || typeof text !== 'string') {
    return [];
  }

  const normalizedText = text.replace(/\r\n/g, '\n');
  const lines = normalizedText.split('\n');

  const sections = [];
  let currentSection = {
    title: 'General',
    lines: []
  };

  // Synonyms/regex patterns to detect headings
  const headerPatterns = {
    'Education': /^(education|academic background|academia|studies|university|degrees)$/i,
    'Work Experience': /^(work experience|professional experience|experience|employment history|career|past roles|work history)$/i,
    'Skills': /^(skills|technical skills|tools|competencies|expertise|toolkit|technologies)$/i,
    'Projects': /^(projects|academic projects|personal projects|key projects)$/i,
    'Certifications': /^(certifications|licenses|courses|awards)$/i,
    'Summary': /^(summary|profile|about me|objective|professional summary)$/i
  };

  for (let line of lines) {
    const trimmedLine = line.trim();
    if (trimmedLine.length === 0) {
      currentSection.lines.push(line);
      continue;
    }

    // Check if the line is a header (short line matching patterns).
    // Headings are commonly written with decorative trailing punctuation ("Skills:", "Education -"),
    // so strip it before matching; the patterns themselves are strictly anchored.
    const headingCandidate = trimmedLine.replace(/[\s:;.\-–—_*|]+$/, '');
    let matchedHeader = null;
    if (headingCandidate.length > 0 && headingCandidate.length < 40) {
      for (const [key, pattern] of Object.entries(headerPatterns)) {
        if (pattern.test(headingCandidate)) {
          matchedHeader = key;
          break;
        }
      }
    }

    if (matchedHeader) {
      if (currentSection.lines.length > 0) {
        sections.push(currentSection);
      }
      currentSection = {
        title: matchedHeader,
        lines: []
      };
    } else {
      currentSection.lines.push(line);
    }
  }

  if (currentSection.lines.length > 0) {
    sections.push(currentSection);
  }

  // Sub-chunk large sections to stay within embedding bounds (approx. 1500 chars)
  const chunks = [];
  const MAX_CHUNK_LENGTH = 1500;

  for (const sec of sections) {
    const secText = sec.lines.join('\n');

    // A section holding only blank lines carries no retrievable content; emitting it would
    // add a header-only chunk that still gets embedded and can surface as an excerpt.
    if (!secText.trim()) {
      continue;
    }

    if (secText.length <= MAX_CHUNK_LENGTH) {
      chunks.push({
        text: `[Section: ${sec.title}]\n${secText}`,
        metadata: {
          section_type: sec.title
        }
      });
    } else {
      // Split large sections by paragraphs (double newlines or standard block size)
      const paragraphs = secText.split(/\n\s*\n/);
      let tempChunk = '';
      for (const para of paragraphs) {
        if (para.length > MAX_CHUNK_LENGTH) {
          if (tempChunk.trim().length > 0) {
            chunks.push({
              text: `[Section: ${sec.title} (Continued)]\n${tempChunk}`,
              metadata: {
                section_type: sec.title
              }
            });
            tempChunk = '';
          }
          let start = 0;
          while (start < para.length) {
            const slice = para.substring(start, start + MAX_CHUNK_LENGTH);
            chunks.push({
              text: `[Section: ${sec.title} (Continued)]\n${slice}`,
              metadata: {
                section_type: sec.title
              }
            });
            start += MAX_CHUNK_LENGTH;
          }
        } else if ((tempChunk + '\n\n' + para).length > MAX_CHUNK_LENGTH) {
          if (tempChunk.trim().length > 0) {
            chunks.push({
              text: `[Section: ${sec.title} (Continued)]\n${tempChunk}`,
              metadata: {
                section_type: sec.title
              }
            });
          }
          tempChunk = para;
        } else {
          tempChunk = tempChunk ? tempChunk + '\n\n' + para : para;
        }
      }
      if (tempChunk.trim().length > 0) {
        chunks.push({
          text: `[Section: ${sec.title} (Continued)]\n${tempChunk}`,
          metadata: {
            section_type: sec.title
          }
        });
      }
    }
  }

  return chunks;
}
