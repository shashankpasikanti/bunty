import { buildCommandCenterModel } from "../../../packages/ui/src/index";
import { latestMissionForPage } from "./api/request-context";
import { AuthRequired } from "./auth-required";
import { CommandCenter } from "./command-center";

export default async function Page() {
  const access = await latestMissionForPage();
  if (!access.authenticated) return <AuthRequired />;
  const model = buildCommandCenterModel(undefined, access.mission);
  return <CommandCenter model={model} />;
}
