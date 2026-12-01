/** Destructive labels are a verb plus its object ("Delete card"): always two words or more. */
export type VerbObject = `${string} ${string}`;

export function isVerbObject(label: string): boolean {
  const text = label.trim();
  return /\S\s+\S/.test(text) && !/^(yes|no|ok|okay|sure|confirm)\b/i.test(text);
}

/** Types cannot see "Yes, do it", so development also fails loudly. Production never crashes on copy. */
export function checkVerbObject(label: string): void {
  if (process.env.NODE_ENV !== "production" && !isVerbObject(label)) {
    throw new Error(`Destructive labels must be verb + object, got "${label}"`);
  }
}
