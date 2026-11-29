import { Route, Routes } from "react-router";
import { SitePage } from "./components/cx/site-header";
import { Change } from "./routes/Change";
import { Decisions } from "./routes/Decisions";
import { FindingDetail } from "./routes/FindingDetail";
import { Findings } from "./routes/Findings";
import { Journeys } from "./routes/Journeys";
import { Landing } from "./routes/Landing";
import { MapPage } from "./routes/MapPage";
import { NotFound } from "./routes/NotFound";
import { Overview } from "./routes/Overview";
import { RepoLayout } from "./routes/RepoLayout";
import { Size } from "./routes/Size";
import { Trust } from "./routes/Trust";

// Every view has its own address after the "#", so each one can be linked to and the app
// works from any static host (spec.md §10.3).
export function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/r/:repo" element={<RepoLayout />}>
        <Route index element={<Overview />} />
        <Route path="journeys" element={<Journeys />} />
        <Route path="decisions" element={<Decisions />} />
        <Route path="findings" element={<Findings />} />
        <Route path="findings/:slug" element={<FindingDetail />} />
        <Route path="map" element={<MapPage />} />
        <Route path="change" element={<Change />} />
        <Route path="trust" element={<Trust />} />
        <Route path="size" element={<Size />} />
        <Route path="*" element={<NotFound inRepo />} />
      </Route>
      <Route
        path="*"
        element={
          <SitePage>
            <NotFound />
          </SitePage>
        }
      />
    </Routes>
  );
}
