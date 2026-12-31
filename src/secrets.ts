const WORD = '(password|passwd|secret|token|api[_-]?key|private[_-]?key)'

const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bsk-[\w-]{20,}/,
  /\b(gh[pousr]_|github_pat_|glpat-|xox[abprs]-|npm_)[\w-]{10,}/,
  /\b(AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\bAIza[\w-]{30,}/,
  /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]+/,
  /\b[MNO][\w-]{23,}\.[\w-]{6}\.[\w-]{27,}/,
  /discord(app)?\.com\/api\/webhooks\/\d+\//i,
  /:\/\/[^\s/:@]+:[^\s/@]+@/,
  new RegExp(`${WORD}\\w*["']?\\s*=\\s*["']?[^\\s"'\`]{3,}`, 'i'),
  // "Password: hunter2" is a secret. "Password: the word a bot logs in with." is a definition.
  new RegExp(`${WORD}["']?\\s*:\\s*(["'][^"']{3,}["']|[^\\s"'\`]{6,}[\\s,]*$)`, 'i'),
]

/** The first line that looks like a secret. */
export function findSecret(text: string): { line: number } | null {
  const i = text.split(/\r?\n/).findIndex(l => SECRETS.some(s => s.test(l)))
  return i === -1 ? null : { line: i + 1 }
}
