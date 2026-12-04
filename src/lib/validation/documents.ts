import { z } from "zod";

// Step 9 (Spec §4, Wires S11). The S11 field spec was not available, so the words below were
// written for it; they are what the person adding a file reads.

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic"] as const;
export const DOCUMENT_TYPES = [...PHOTO_TYPES, "application/pdf"] as const;
export const MAX_FILE_BYTES = 15 * 1024 * 1024;

/** The kinds the Documents screen groups by, in its order. */
export const DOCUMENT_KINDS = ["insurance", "id", "advance_directive", "other"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
/** Plus "photo": the parent's own photo and bottle photos, which live with what they show. */
export const UPLOAD_KINDS = [...DOCUMENT_KINDS, "photo"] as const;
export type UploadKind = (typeof UPLOAD_KINDS)[number];

export const KIND_LABELS: Record<DocumentKind, string> = {
  insurance: "Insurance",
  id: "ID",
  advance_directive: "Advance directive",
  other: "Other",
};
/** What the label field starts with once a kind is chosen; it can be changed. */
export const KIND_DEFAULT_LABELS: Record<DocumentKind, string> = {
  insurance: "Insurance card",
  id: "Photo ID",
  advance_directive: "Advance directive",
  other: "",
};

export const FILE_MESSAGES = {
  type: "This file type can’t be added. Please choose a photo (JPEG, PNG, WebP or HEIC) or a PDF.",
  photoType: "Please choose a photo (JPEG, PNG, WebP or HEIC).",
  size: "This file is too large. Please choose one under 15 MB.",
  empty: "This file is empty. Please choose another.",
  missing: "That file didn’t finish uploading. Please try again.",
} as const;

/** The one message for a file that can’t be kept, or null. Checked before upload and after. */
export function fileProblem(kind: UploadKind, contentType: string, sizeBytes: number) {
  const types: readonly string[] = kind === "photo" ? PHOTO_TYPES : DOCUMENT_TYPES;
  if (!types.includes(contentType))
    return kind === "photo" ? FILE_MESSAGES.photoType : FILE_MESSAGES.type;
  if (sizeBytes <= 0) return FILE_MESSAGES.empty;
  if (sizeBytes > MAX_FILE_BYTES) return FILE_MESSAGES.size;
  return null;
}

const label = z
  .string()
  .trim()
  .min(1, "Please give this document a name, like Insurance card.")
  .max(100, "Please keep this under 100 characters.");
const kind = z.enum(UPLOAD_KINDS, { message: "Please choose what kind of document this is." });

/** POST /parents/:id/documents/upload-url. A file problem is reported on "file". */
export const uploadUrlSchema = z
  .object({
    kind,
    label,
    contentType: z.string().max(100),
    sizeBytes: z.number().int().nonnegative(),
  })
  .strict()
  .superRefine((value, context) => {
    const problem = fileProblem(value.kind, value.contentType, value.sizeBytes);
    if (problem) context.addIssue({ code: "custom", message: problem, path: ["file"] });
  });

/** POST /parents/:id/documents, once the file is in storage. fileUrl is its storage key. */
export const documentSchema = z
  .object({
    kind,
    label,
    fileUrl: z.string().max(200),
  })
  .strict();
