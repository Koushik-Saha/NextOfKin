/** "Dr. Patel", without doubling a "Dr." that is already there. */
export const doctorName = (name: string) => (/^dr\.?\s/i.test(name) ? name : `Dr. ${name}`);
