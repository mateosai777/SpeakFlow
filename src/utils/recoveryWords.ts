/**
 * Extracts the English word the tutor offered during word recovery, so it can
 * become a spaced-repetition card without asking the learner to copy it.
 *
 * Handles the phrasings the prompt actually produces:
 *   Did you mean "receipt"?
 *   Do you mean "screwdriver"?
 *   You mean "tired", right?
 */

const PATTERNS = [
  /(?:did|do)\s+you\s+mean\s*[„"']([^„"']{2,40})[„"']/gi,
  /you\s+mean\s*[„"']([^„"']{2,40})[„"']/gi
];

export function extractRecoveredWords(replyText: string, limit = 3): string[] {
  const found = new Set<string>();
  for (const pattern of PATTERNS) {
    for (const match of String(replyText || '').matchAll(pattern)) {
      const word = match[1]
        .toLowerCase()
        .replace(/[’]/g, "'")
        .replace(/^[^\p{L}]+|[^\p{L}']+$/gu, '')
        .trim();
      if (word.length >= 2) found.add(word);
      if (found.size >= limit) return [...found];
    }
  }
  return [...found];
}
