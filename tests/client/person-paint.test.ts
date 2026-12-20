import { expect, test } from "bun:test";
import { GAME_PALETTE } from "../../content/palette";
import { Piece, surface } from "../../build/person/kit";
import { personParts } from "../../build/person/paint";

test("authored smooth normals survive paint extraction, append, mirroring and symmetry", () => {
  const piece = new Piece("smooth-pane", 8);
  const a = piece.vertex([0, 0, 0], [["Head", 1]], [0, 0, 1]);
  const b = piece.vertex([1, 0, 0], [["Head", 1]], [0.6, 0, 0.8]);
  const c = piece.vertex([1, 1, 0], [["Head", 1]], [0.6, 0, 0.8]);
  piece.tri(a, b, c, surface("visor", "glass"));
  const joined = new Piece("joined", 8);
  joined.vertex([3, 0, 0], [["Head", 1]]);
  joined.append(piece.symmetric());
  const [part] = personParts([joined], { visor: GAME_PALETTE.NEAR_BLACK });
  const { positions, normals } = part!.mesh;
  for (let v = 0; v < positions.length / 3; v++) {
    const x = positions[v * 3]!;
    expect(normals[v * 3]!).toBeCloseTo(x * 0.6, 6);
    expect(normals[v * 3 + 1]!).toBe(0);
    expect(normals[v * 3 + 2]!).toBeCloseTo(x === 0 ? 1 : 0.8, 6);
  }
});
