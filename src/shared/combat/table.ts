// A table of values by units of a resource spent whole (Surge), under its caption: what a tooltip lays out under an ability's
// description when damage, a burn or a status grows with the spend.
import { copyTable, say, template } from "../copy";
/** A row of a table of values by Surge spent. */
export interface TableRow { text: string; right: string; tone: "muted"; rightTone: "common" }
export interface SurgeTable { caption: string; rows: TableRow[] }
const SURGE_ROWS = copyTable("surge table rows", "tooltip", { SPENT: template((units: number) => `${units} Surge`, [1], [5]) });
export const surgeRow = (index: number, right: string): TableRow => ({ text: say(SURGE_ROWS, "SPENT", index + 1), right, tone: "muted", rightTone: "common" });
