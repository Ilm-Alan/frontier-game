// Sol's exterior transport is resident beside its pack set, never fetched from a draw loop.
import { fetchAsset } from "../../engine/assets";
import type { Bake } from "../../engine/bake-format";
import { loadBakedAsset } from "../../engine/bake-loader";
import { readStandingBake, type StandingBake } from "../../engine/standing-bake";

export const FARADAY_BAKE = "faraday-light.bake";
let resident: Bake | null = null, loading: Promise<Bake> | null = null;
export function loadFaradayBake(): Promise<Bake> {
  if (resident?.patches?.length) return Promise.resolve(resident);
  if (!loading) {
    loading = (async () => {
      const fresh = await loadBakedAsset(FARADAY_BAKE, ["station-exterior"]);
      if (resident) Object.assign(resident, fresh);
      else resident = fresh;
      return resident;
    })();
    void loading.then(() => { loading = null; }, () => { loading = null; });
  }
  return loading;
}

let standingResident: Promise<StandingBake> | null = null;
export function loadStandingBake(): Promise<StandingBake> {
  standingResident ??= fetchAsset("space-sun.bake").then(async response => readStandingBake(await response.arrayBuffer(), "space-sun.bake"));
  return standingResident;
}
