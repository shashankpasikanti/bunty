import { buildCommandCenterModel } from "../../../packages/ui/src/index";
import { CommandCenter } from "./command-center";

export default function Page() {
  const model = buildCommandCenterModel();
  return <CommandCenter model={model} />;
}
