import { buildCommandCenterModel } from "../../../packages/ui/src/index";
import { readLatestMission } from "./api/mission-store";
import { CommandCenter } from "./command-center";

export default async function Page() {
  const model = buildCommandCenterModel(undefined, await readLatestMission());
  return <CommandCenter model={model} />;
}
