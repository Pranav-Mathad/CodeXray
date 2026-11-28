import type { Bundle } from "../data/bundle";
import { screenInfo } from "../screens";
import { Placeholder } from "./Placeholder";

export function BeforeAfter({ bundle }: { bundle: Bundle }) {
  void bundle; // Not read yet: the stub only stands in for the screen.
  return <Placeholder screen={screenInfo("before-after")} />;
}
