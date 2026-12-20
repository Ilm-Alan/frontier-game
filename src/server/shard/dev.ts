import type { Vec3 } from "../../shared/protocol/envelope";
import { quatYaw } from "../../shared/protocol/entities";
import type { DevOp, Frame, Placement, Player } from "./base";

interface DevOperations<P extends Player> {
  frames: ReadonlyMap<string, Frame>;
  players: ReadonlyMap<string, P>;
  place(player: P, placement: Placement): void;
}

export function devOps<P extends Player>(ops: DevOperations<P>): Record<string, DevOp<P>> {
  return {
    teleport: {
      args: "{ position: [x, y, z], yaw?: radians, frameId?: string } — put yourself anywhere in this shard",
      inert: true,
      run: (player, args) => {
        const { position, yaw, frameId } = args;
        if (!Array.isArray(position) || position.length !== 3 || !position.every(Number.isFinite)) throw new Error("position: [x, y, z]");
        if (yaw !== undefined && !Number.isFinite(yaw)) throw new Error("yaw: a number");
        if (frameId !== undefined && (typeof frameId !== "string" || !ops.frames.has(frameId))) throw new Error(`no frame ${String(frameId)}`);
        ops.place(player, {
          frameId: (frameId as string | undefined) ?? player.frame.id, position: position as Vec3,
          yaw: (yaw as number | undefined) ?? quatYaw(player.entity.motion.orientation),
        });
        return { frameId: player.frame.id };
      },
    },
    where: {
      args: "{} — your frame, position and yaw, and who else is here",
      inert: true,
      run: (player) => ({
        frameId: player.frame.id, position: player.entity.motion.position, yaw: quatYaw(player.entity.motion.orientation),
        frames: [...ops.frames.keys()], players: [...ops.players.values()].map((p) => p.entity.name),
      }),
    },
  };
}
