// The person pack: one skeleton wearing the one suit (build/person/suit, its paint channels src/shared/suit.ts), and the
// tools a person holds. Players, NPCs and crew all draw the suit, each channel tinted by its slot's colour.
import { PERSON_PAINTS } from "../../content/person-paints";
import { GAME_PALETTE } from "../../content/palette";
import type { ModelChannel } from "../../src/shared/content/types";
import { heldRoot, HELD, type Held } from "../../src/shared/gear";
import { PERSON_FAR_ROOT, PERSON_PACK, PERSON_ROOT } from "../../src/shared/person";
import { RIGS } from "../../src/shared/rigs";
import { DEFAULT_COLOURS, SUIT_CHANNELS, suitColour, type SuitChannel } from "../../src/shared/suit";
import { withHollows } from "../bake/hollow";
import type { AssetDocument } from "../core/mesh";
import type { Piece } from "./kit";
import { personParts } from "./paint";
import { clipboard, flask, lance, remote, torch, wrench } from "./props";
import { suitPieces } from "./suit";
import { farDocument } from "./far";

/** The suit's default paint (raw model views): every channel in the default worker's colours. */
const SUIT_PAINTS: Readonly<Record<string, string>> = Object.fromEntries((Object.keys(SUIT_CHANNELS) as SuitChannel[]).map(channel =>
  [channel, suitColour(channel, DEFAULT_COLOURS)]));

/** The tools an NPC holds (shared/gear.ts HELD), each rigid in its hand. */
const HELD_BUILDERS: Readonly<Record<Held, () => Piece>> = {
  WRENCH: wrench, CLIPBOARD: clipboard, LANCE: lance, TORCH: torch, REMOTE: remote, FLASK: flask,
};

/** A root of the person pack: `pieces` as its parts on RIGS.PERSON, their hollows traced. */
function personDocument(root: string, pieces: readonly Piece[], channels: Readonly<Record<string, string>>): AssetDocument {
  return { id: PERSON_PACK, root, parts: withHollows(personParts(pieces, channels)), anchors: [], skeleton: RIGS.PERSON };
}

/** The suit on the shared skeleton, its far version, and the authored hand-held tools. */
export function personDocuments(): AssetDocument[] {
  const suit = personDocument(PERSON_ROOT, suitPieces(), SUIT_PAINTS);
  return [
    suit, farDocument(suit, PERSON_FAR_ROOT),
    ...HELD.map(held => {
      const pieces = [HELD_BUILDERS[held]()];
      const defaults: Readonly<Record<string, ModelChannel>> = PERSON_PAINTS;
      const channels = Object.fromEntries([...new Set(pieces.flatMap(piece => piece.surfaces.map(surface => surface.channel)))].map(channel => {
        const paint = defaults[channel];
        if (!paint) throw new Error(`${held}: no default paint for channel ${channel}`);
        return [channel, GAME_PALETTE[paint.colour]];
      }));
      return personDocument(heldRoot(held), pieces, channels);
    }),
  ];
}
