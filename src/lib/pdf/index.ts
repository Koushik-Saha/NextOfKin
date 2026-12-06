import type { ReactElement } from "react";
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";

// The one door to the PDF vendor (CLAUDE.md §3): layouts build from these primitives, and nothing
// else imports @react-pdf directly, so the renderer can be swapped.

export { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";

/** Draws a PDF on the server. Never in the browser: the card is printed from the database. */
export async function renderPdf(document: ReactElement<DocumentProps>): Promise<Buffer> {
  return renderToBuffer(document);
}
