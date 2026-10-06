import { buildCommandCenterModel } from "../../../../packages/ui/src/index";
import { readLatestMission } from "../api/mission-store";
import { CommandCenter } from "../command-center";

export async function OpsPage({ section = "command" }: Readonly<{ section?: string }>) {
  return <CommandCenter model={buildCommandCenterModel(undefined, await readLatestMission())} initialView="ops" initialOpsSection={section} />;
}
