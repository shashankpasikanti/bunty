import { NextResponse } from "next/server";
import { buildCommandCenterModel, lookupRecord } from "../../../../../../packages/ui/src/index";
import { findMissionByRecordId, readLatestMission } from "../../mission-store";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const model = buildCommandCenterModel(undefined, (await findMissionByRecordId(id)) ?? (await readLatestMission()));
  const record = lookupRecord(id, model.records);
  if (!record) {
    return NextResponse.json({ status: "NOT_FOUND", id }, { status: 404 });
  }
  if (record.authorization !== "AUTHORIZED") {
    return NextResponse.json({ status: "DENIED", id, reason: record.denialReason }, { status: 403 });
  }
  return NextResponse.json({ status: "FOUND", record });
}
