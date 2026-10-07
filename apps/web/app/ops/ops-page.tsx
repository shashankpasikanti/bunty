import { buildCommandCenterModel } from "../../../../packages/ui/src/index";
import { latestMissionForPage } from "../api/request-context";
import { AuthRequired } from "../auth-required";
import { CommandCenter } from "../command-center";

export async function OpsPage({ section = "command" }: Readonly<{ section?: string }>) {
  const access = await latestMissionForPage();
  if (!access.authenticated) return <AuthRequired />;
  return <CommandCenter model={buildCommandCenterModel(undefined, access.mission)} initialView="ops" initialOpsSection={section} />;
}
