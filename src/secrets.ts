const WORD = '(password|passwd|secret|token|api[_-]?key|private[_-]?key)'

const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bsk-[\w-]{20,}/,
  /\b(gh[pousr]_|github_pat_|glpat-|xox[abprs]-|npm_)[\w-]{10,}/,
  /\b(AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\bAIza[\w-]{30,}/,
  /\beyJ[\w-]{10,}\.eyJ/,
  /\b[MNO][\w-]{23,}\.[\w-]{6}\.[\w-]{27,}/,
  /discord(app)?\.com\/api\/webhooks\/\d+\//i,
  /:\/\/[^\s/:@]+:[^\s/@]+@/,
  new RegExp(`${WORD}\\w*["']?\\s*=\\s*["']?[^\\s"'\`]{3,}`, 'i'),
  // "Password: hunter2" is a secret. "Password: the word a bot logs in with." is a definition.
  new RegExp(`${WORD}["'\`*_]{0,3}\\s*:[*_]{0,2}\\s*(["'][^"']{3,}["']|[^\\s"'\`]{6,}[\\s,]*$)`, 'i'),
]

// Some patterns take the square of the length, so a long line is read in short pieces that overlap.
const PIECE = 600, OVERLAP = 200
function hasSecret(line: string) {
  for (let at = 0; at === 0 || at + OVERLAP < line.length; at += PIECE - OVERLAP)
    if (SECRETS.some(s => s.test(line.slice(at, at + PIECE)))) return true
  return false
}

/** The first line that looks like a secret. */
export function findSecret(text: string): { line: number } | null {
  const i = text.split(/\r?\n/).findIndex(hasSecret)
  return i === -1 ? null : { line: i + 1 }
}
