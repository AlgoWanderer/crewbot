/**
 * Patterns for credentials that must never be posted in a room.
 * Deliberately specific (prefix + length) to keep false positives low.
 */
const PATTERNS: { kind: string; re: RegExp }[] = [
  { kind: "GitHub token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b/ },
  { kind: "GitHub fine-grained token", re: /\bgithub_pat_[A-Za-z0-9_]{50,}\b/ },
  { kind: "Crewbot bot token", re: /\bcbt_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/ },
  { kind: "Anthropic API key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}/ },
  { kind: "OpenAI API key", re: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/ },
  { kind: "AWS access key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { kind: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { kind: "Slack token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { kind: "Stripe secret key", re: /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}/ },
  { kind: "npm token", re: /\bnpm_[A-Za-z0-9]{36}\b/ },
  // The header plus real key data; the header alone (e.g. talking about key formats) is fine.
  { kind: "Private key", re: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----\s*[A-Za-z0-9+/=]{40,}/ },
  { kind: "Database URL with password", re: /\b(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis):\/\/[^\s:/@]+:[^\s@/]+@/ },
];

/** Kinds of secrets found in the text (empty if none). */
export function findSecrets(text: string): string[] {
  return PATTERNS.filter((p) => p.re.test(text)).map((p) => p.kind);
}
