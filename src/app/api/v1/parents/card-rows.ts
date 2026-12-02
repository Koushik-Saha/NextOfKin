import { z } from "zod";
import { readBody } from "@/lib/auth/http";
import type { CurrentUser } from "@/lib/auth/session";
import {
  SECTION_RULES,
  addRow,
  listRows,
  removeRow,
  updateRow,
  type Section,
} from "@/server/card-sections";

// What the card's list routes share once the route itself has checked membership (Spec §4,
// following medications): GET list and POST for the section, PATCH and DELETE for one row.

const headers = { "Cache-Control": "no-store" };
const found = (yes: boolean) => new Response(null, { status: yes ? 204 : 404, headers });
const isId = (value: string) => z.uuid().safeParse(value).success;

export async function listResponse(section: Section, parentId: string) {
  return Response.json(await listRows(section, parentId), { headers });
}

export async function addResponse(
  section: Section,
  parentId: string,
  user: CurrentUser,
  request: Request,
) {
  const values = await readBody(request, SECTION_RULES[section].add);
  const id = await addRow(section, parentId, user, values as never);
  return Response.json({ id }, { status: 201, headers });
}

export async function patchResponse(
  section: Section,
  parentId: string,
  user: CurrentUser,
  rowId: string,
  request: Request,
) {
  const patch = await readBody(request, SECTION_RULES[section].patch);
  if (!isId(rowId)) return found(false);
  return found(await updateRow(section, parentId, user, rowId, patch as never));
}

export async function deleteResponse(
  section: Section,
  parentId: string,
  user: CurrentUser,
  rowId: string,
) {
  if (!isId(rowId)) return found(false);
  return found(await removeRow(section, parentId, user, rowId));
}
