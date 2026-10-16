import { buildCommandCenterModel } from "../../../../packages/ui/src/index";
import { loadCommandCenterReadModel } from "../api/command-center-read-model";
import { latestMissionForPage } from "../api/request-context";
import { loadSelfDevStatus } from "../api/self-dev-status";
import { AuthRequired } from "../auth-required";
import { CommandCenter } from "../command-center";

export async function OpsPage({ section = "command" }: Readonly<{ section?: string }>) {
  const access = await latestMissionForPage();
  if (!access.authenticated) return <AuthRequired />;
  const selfDev = loadSelfDevStatus();
  const readModel = loadCommandCenterReadModel();
  return <CommandCenter model={buildCommandCenterModel(undefined, access.mission)} initialView="ops" initialOpsSection={section} readModel={readModel} {...(selfDev ? { selfDev } : {})} />;
}
