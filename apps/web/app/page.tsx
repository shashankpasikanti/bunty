import { buildCommandCenterModel } from "../../../packages/ui/src/index";
import { readLatestMission } from "./api/mission-store";
import { CommandCenter } from "./command-center";

export default function Page() {
  const model = buildCommandCenterModel(undefined, readLatestMission());
  return <CommandCenter model={model} />;
}
