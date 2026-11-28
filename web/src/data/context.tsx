// The list of repositories the app can open, from bundles/index.json. App.tsx provides
// it, so any component can offer a repository switch without new props.
import { createContext, type ReactNode, useContext } from "react";
import type { BundleListEntry } from "../contracts/generated";

// Outside a provider (for example a screen rendered alone in a test) the list is empty.
const BundlesContext = createContext<BundleListEntry[]>([]);

export function BundlesProvider({
  bundles,
  children,
}: {
  bundles: BundleListEntry[];
  children: ReactNode;
}) {
  return <BundlesContext.Provider value={bundles}>{children}</BundlesContext.Provider>;
}

/** Every repository the app can open, in the order of bundles/index.json. */
export function useBundles(): BundleListEntry[] {
  return useContext(BundlesContext);
}
