// The cabin's pets on the engine (: the pet you walk up to and pat). A PET entity
// (server/system/pet.ts) carries what the pet is doing (its state, and whom it attends to); this draws it as its decor
// item's skinned root of the `pets` pack, posed every frame by that root's animator (the dogs' in pet-clips.ts, each
// breed in its temperament; the cat's in pet-cat.ts) from that state, its drawn pace and turn, and where the people
// aboard stand, and plays its sounds there. Configured pets load with the cabin before it reveals. In build mode a pet
// carries its rim as any piece does (view/decor.ts) and is pointed at by its body.
import type { CueId } from "../../../build/audio/recipes";
import { mat4, type Vec3 } from "../../engine/math";
import { Model, Rig } from "../../engine/model";
import { OUTLINE_TIERS } from "../../engine/outline";
import type { MeshHandle } from "../../engine/world";
import { CONTENT } from "../../shared/content";
import { fnv1a } from "../../shared/random";
import { PET_SKELETONS, PETS_PACK, type PetRoot } from "../../shared/pet-rig";
import type { Entity, Motion, PetState } from "../../shared/protocol";
import type { ShipInterior } from "../../shared/interior";
import type { DecorGhost } from "../hud/decorate";
import type { LoadedPack, ViewContext } from "./context";
import { GHOST_LOOKS, RIM_GROUPS, setRim } from "./decor";
import { bodyCapsule, capsuleHit } from "./picking";
import { CAT_CHANNELS, CatAnimator } from "./pet-cat";
import { BEAGLE_TEMPERAMENT, BICHON_TEMPERAMENT, C, CORGI_TEMPERAMENT, DogAnimator, LegFrame, PET_BONE_CHANNELS, type BoneChannel, type PetAnimator, type PetInput, type PetPose } from "./pet-clips";

/** How a root of the `pets` pack moves and sounds: its animator, its pose's bones, and the cues a state starts (seconds in). */
interface PetKind {
  animator(seed: number): PetAnimator;
  channels: readonly BoneChannel[];
  voice: Partial<Record<PetState, readonly (readonly [CueId, number])[]>>;
}
/** Both cats move and sound alike: one animator, Mochi's and Meatloaf's coats on one body. */
const CAT_KIND: PetKind = { animator: seed => new CatAnimator(seed), channels: CAT_CHANNELS, voice: { COME: [["cat_meow", 0]] } };
const PET_KINDS: Readonly<Record<PetRoot, PetKind>> = {
  "pet:DOG": {
    animator: seed => new DogAnimator(seed, CORGI_TEMPERAMENT, new LegFrame(PET_SKELETONS["pet:DOG"])), channels: PET_BONE_CHANNELS,
    voice: { COME: [["dog_yip", 0]], PETTED: [["dog_bark", 0.12], ["dog_snuffle", 1.3]] },
  },
  "pet:DOG_BEAGLE": {
    animator: seed => new DogAnimator(seed, BEAGLE_TEMPERAMENT, new LegFrame(PET_SKELETONS["pet:DOG_BEAGLE"])), channels: PET_BONE_CHANNELS,
    voice: { COME: [["dog_yip", 0]], PETTED: [["dog_bay", 0.12], ["dog_snuffle", 1.5]] },
  },
  "pet:DOG_BICHON": {
    animator: seed => new DogAnimator(seed, BICHON_TEMPERAMENT, new LegFrame(PET_SKELETONS["pet:DOG_BICHON"])), channels: PET_BONE_CHANNELS,
    voice: { COME: [["dog_bichon_yip", 0]], PETTED: [["dog_bichon_yap", 0.12], ["dog_snuffle", 1.3]] },
  },
  "pet:CAT": CAT_KIND,
  "pet:CAT_GINGER": CAT_KIND,
};
/** The kind of pet a `pets` root is (content validation holds every pet's model to PET_ROOTS). */
export function petKind(root: string): PetKind {
  return PET_KINDS[root as PetRoot];
}

/** Who is about: the people's ids and where each is drawn (its feet). */
interface PetCompany {
  people(): Iterable<string>;
  feet(id: string, out: Vec3): boolean;
  /** The cushion's surface here, or zero where no bed is drawn. */
  bedHeight(position: Readonly<Vec3>): number;
}

interface Pets {
  /** Prepares the placed pet before the cabin reveals, without inventing an entity. */
  prepare(interior: ShipInterior | null): Promise<void>;
  ready(interior: ShipInterior | null): boolean;
  /** A PET entity seen or changed (its state). */
  set(entity: Entity): void;
  /** Its drawn motion this frame (the replica's, between ticks); false when `id` is no pet. */
  move(id: string, motion: Motion): boolean;
  remove(id: string): void;
  /** Poses and places every pet; `serverNow` times its states. */
  frame(dt: number, serverNow: number): void;
  /** The ghosts build mode shows (hud/decorate.ts): each held pet stands where it would be set down, tinted as any held piece. */
  ghosts(ghosts: readonly DecorGhost[]): void;
  /** Build mode's rims: off, or on every pet, stronger on those of `pointed` (by item id); a held pet's ghost the strongest. */
  outline(building: boolean, pointed: readonly string[]): void;
  /** The pet whose body a ray from `eye` along unit `ray` passes through nearest (its item id), and how far along; null when none. */
  pick(eye: Readonly<Vec3>, ray: Readonly<Vec3>): { item: string; distance: number } | null;
  setVisible(visible: boolean): void;
  clear(): void;
}

/** Whether a placed room of the interior holds a pet. */
function needsPet(interior: ShipInterior | null): boolean {
  if (!interior) return false;
  const placed = new Set(interior.rooms.flatMap(room => room.placement ? [room.design] : []));
  return interior.placements.some(placement => {
    const item = CONTENT.items[placement.item];
    return placed.has(placement.room) && item?.kind === "DECOR" && !!item.pet;
  });
}

/** It looks at whoever it attends to, or at anyone nearer than this (m). */
const NOTICE = 3.5;
/** A person's face, over their feet (m), and the pet's eyes over its own. */
const FACE = 1.5, EYES = 0.34;
/** Its sounds come from its head, this far over its feet. */
const VOICE = 0.3;
/** How fast the drawn facing and pace follow the replica's (per second). */
const FOLLOW = { yaw: 9, speed: 8 } as const;
/**
 * A lid's scale while its swing is 0 (pet-clips.ts BoneChannel `tuck`): face.ts makes each a cap 1.05 of the eye's
 * radius with a lash reaching 1.14, so at this it lies wholly inside the eye; and the swing (rad) by which it is full size.
 */
const TUCK = { scale: 0.8, shown: 0.12 } as const;

/** A pet's skinned model of the `pets` pack, posed from its animator's pose through its channels' bones. */
export class PetFigure {
  readonly model: Model;
  /** Indices of the channels' bones in the model's rig. */
  private readonly bones: readonly number[];
  private readonly meshes: readonly MeshHandle[];

  constructor(ctx: ViewContext, pack: LoadedPack, root: string, private readonly channels: readonly BoneChannel[], castsShadow = true) {
    // The build's output check (build/client/output-check.ts) holds the pack to every pet root and its channels' bones.
    const meshes = pack.handle.roots.get(root)!;
    this.meshes = meshes;
    const rig = new Rig(pack.pack, root);
    this.model = new Model(ctx.renderer.world, rig, meshes, { castsShadow });
    this.bones = channels.map(({ bone }) => rig.byName.get(bone)!.index);
  }

  /**
 * Turns each bone by its channels (yaw, then pitch, then roll), squashes it, tucks a lid away while it is open, and
 * stands the whole figure at `position` facing `yaw`, `lift` above its feet, squashed (volume kept) and swelled (its
 * breath) about its feet.
 */
  place(pose: PetPose, position: Readonly<Vec3>, yaw: number, lift = 0) {
    const { model } = this;
    this.channels.forEach(({ pitch, yaw: turn, roll, squash, tuck }, k) => {
      const p = pitch === undefined ? 0 : pose[pitch]!;
      const hp = p / 2, hy = (turn === undefined ? 0 : pose[turn]!) / 2, hr = (roll === undefined ? 0 : pose[roll]!) / 2;
      const sx = Math.sin(hp), cx = Math.cos(hp), sy = Math.sin(hy), cy = Math.cos(hy), sz = Math.sin(hr), cz = Math.cos(hr);
      // Ry · Rx · Rz.
      const mx = sx * cz, my = -sx * sz, mz = cx * sz, mw = cx * cz;
      const bone = this.bones[k]!, q = model.rotations[bone]!, scale = model.scales[bone]!;
      q[0] = cy * mx + sy * mz; q[1] = cy * my + sy * mw; q[2] = cy * mz - sy * mx; q[3] = cy * mw - sy * my;
      if (squash !== undefined) {
        const s = pose[squash]!;
        scale[0] = scale[2] = 1 + s / 2;
        scale[1] = 1 - s;
      } else if (tuck) scale[0] = scale[1] = scale[2] = TUCK.scale + (1 - TUCK.scale) * Math.min(1, Math.abs(p) / TUCK.shown);
    });
    const s = pose[C.squash]!, swell = 1 + pose[C.swell]!, wide = (1 + s / 2) * swell;
    mat4.compose(model.transform, [position[0], position[1] + pose[C.rootY]! + lift, position[2]], [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], [wide, (1 - s) * swell, wide]);
    model.update();
  }

  show(visible: boolean) {
    for (const mesh of this.meshes) this.model.show(mesh, visible);
  }
}

interface PetView {
  entity: Entity;
  kind: PetKind;
  root: string;
  figure: PetFigure | null;
  animator: PetAnimator;
  position: Vec3;
  yaw: number;
  speed: number;
  turning: number;
  /** How far it stands over the floor on its bed's cushion. */
  lift: number;
  placed: boolean;
  /** The state it was last seen in, so a change plays its sound once. */
  state: PetState | null;
  /** Hearts floated so far for this pat. */
  hearts: number;
  /** A cat's held voice; key and coordinates allocated once, not on every animation frame. */
  purr: { key: string; at: Vec3; on: boolean } | null;
  /** What its animator reads each frame, and the person it looks at: one pair for the pet's life, rewritten in place. */
  input: PetInput;
  gaze: { yaw: number; pitch: number };
  /** Its rim's group (view/decor.ts RIM_GROUPS): one of the pets'. */
  group: number;
}
/** A held pet's ghost: its own figure, idling where it would be set down, in the look last painted on it. */
interface PetGhost {
  item: string;
  kind: PetKind;
  root: string;
  figure: PetFigure | null;
  animator: PetAnimator;
  input: PetInput;
  position: Vec3;
  yaw: number;
  look: DecorGhost["look"];
  painted: DecorGhost["look"] | null;
}

/** A pat floats this many little hearts up from its head, at these seconds in, each rising and fading over `life` s. */
const HEARTS = { at: [0.15, 0.6, 1.1], life: 1.4, rise: 0.3, color: "#E8707A" } as const;
interface Heart { node: HTMLElement; born: number; from: Vec3 }

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const headingOf = (q: readonly number[]) => 2 * Math.atan2(q[1]!, q[3]!);

declare global {
  /** Dev (`?dev`): the shot scenarios' hold on the pets (a still mid-trot or mid-wiggle) and what each is doing. */
  interface Window { frontierPets?: { hold(on: boolean): void; seen(): { id: string; state: PetState | null; at: Vec3; yaw: number }[] } }
}

export function createPets(ctx: ViewContext, company: PetCompany): Pets {
  const pets = new Map<string, PetView>();
  let visible = true;
  let pack: LoadedPack | null = null;
  let loading: Promise<void> | null = null;
  function load(): Promise<void> {
    loading ??= ctx.pack(PETS_PACK).then(loaded => {
      pack = loaded;
      for (const each of pets.values()) build(each);
      for (const ghost of ghosts) buildGhost(ghost);
    });
    return loading;
  }
  let ghosts: PetGhost[] = [];
  /** Build mode's rims (`outline`): null off, else the pets pointed at, by item id. */
  let rims: ReadonlySet<string> | null = null;
  function rim(view: PetView) {
    if (view.figure) setRim(ctx.renderer.world, view.figure.model.instances.values(), view.group,
      !rims ? 0 : rims.has(view.entity.pet!.itemId) ? OUTLINE_TIERS.pointed : OUTLINE_TIERS.movable);
  }
  function buildGhost(ghost: PetGhost) {
    if (!pack || ghost.figure) return;
    ghost.figure = new PetFigure(ctx, pack, ghost.root, ghost.kind.channels, false);
    setRim(ctx.renderer.world, ghost.figure.model.instances.values(), RIM_GROUPS.ghosts, OUTLINE_TIERS.held);
    ghost.figure.show(visible);
  }
  /** Tints a ghost as decor.ts tints a held piece: by whether it may land. */
  function paint(ghost: PetGhost) {
    if (!ghost.figure || ghost.painted === ghost.look) return;
    const look = GHOST_LOOKS[ghost.look], world = ctx.renderer.world;
    for (const instance of ghost.figure.model.instances.values()) {
      for (let k = 0; k < 3; k++) { instance.paint[k] = look.paint[k]!; instance.glow[k] = look.glow[k]!; }
      world.touch(instance);
    }
    ghost.painted = ghost.look;
  }
  const there: Vec3 = [0, 0, 0];
  /** Dev: posed and placed as they last were while held. */
  let held = false;
  const hearts: Heart[] = [];
  const screen = { x: 0, y: 0 };
  /** Floats and fades the hearts over the dogs' heads (the world-markers layer; none on a page without it). */
  function floatHearts(view: PetView, stateAge: number) {
    const layer = document.getElementById("world-markers");
    if (layer && view.entity.pet?.state === "PETTED" && visible)
      while (view.hearts < HEARTS.at.length && stateAge >= HEARTS.at[view.hearts]!) {
        const node = document.createElement("div");
        node.textContent = "♥";
        node.style.cssText = `position:absolute;left:0;top:0;pointer-events:none;font-size:22px;color:${HEARTS.color};text-shadow:0 1px 3px rgba(60,20,20,.5)`;
        layer.append(node);
        const side = (view.hearts - 1) * 0.08;
        hearts.push({ node, born: performance.now() / 1000, from: [view.position[0] + side, view.position[1] + 0.42, view.position[2]] });
        view.hearts++;
      }
    const now = performance.now() / 1000;
    for (let i = hearts.length - 1; i >= 0; i--) {
      const heart = hearts[i]!, age = (now - heart.born) / HEARTS.life;
      const shown = age < 1 && ctx.project([heart.from[0], heart.from[1] + age * HEARTS.rise, heart.from[2]], screen);
      if (age >= 1) { heart.node.remove(); hearts.splice(i, 1); continue; }
      heart.node.style.opacity = shown ? String(Math.min(1, 4 * (1 - age))) : "0";
      heart.node.style.transform = `translate(${screen.x - 8}px, ${screen.y - 12}px) scale(${0.7 + 0.5 * Math.min(1, age * 3)})`;
    }
  }
  if (new URLSearchParams(location.search).has("dev"))
    window.frontierPets = {
      hold(on) { held = on; },
      seen: () => [...pets.values()].map(view => ({ id: view.entity.id, state: view.entity.pet?.state ?? null, at: [...view.position], yaw: view.yaw })),
    };

  function build(view: PetView) {
    if (!pack || view.figure) return;
    view.figure = new PetFigure(ctx, pack, view.root, view.kind.channels);
    rim(view);
    view.figure.show(visible);
  }
  const axis: Vec3 = [0, 0, 0];

  function voice(view: PetView, state: PetState, age: number) {
    if (!visible || age > 0.5) return;
    const at: Vec3 = [view.position[0], view.position[1] + VOICE, view.position[2]];
    for (const [cue, delayS] of view.kind.voice[state] ?? []) ctx.audio.cue(cue, { at, delayS });
  }

  function stopPurr(view: PetView) {
    const purr = view.purr;
    if (!purr?.on) return;
    ctx.audio.stop(purr.key);
    purr.on = false;
  }

  function purring(view: PetView, age: number) {
    const purr = view.purr;
    if (!purr) return;
    if (!visible || view.entity.pet?.state !== "PETTED") { stopPurr(view); return; }
    // A repeated pat resets `since`, not the ongoing purr.
    if (age < 0.2 && !purr.on) return;
    purr.at[0] = view.position[0]; purr.at[1] = view.position[1] + VOICE; purr.at[2] = view.position[2];
    ctx.audio.hold(purr.key, "cat_purr", 1, 1, purr.at, "near");
    purr.on = true;
  }

  /** Poses it from its state, its pace and whom it watches. */
  function pose(view: PetView, serverNow: number, dt: number) {
    const { entity, figure, gaze, input } = view, pet = entity.pet!;
    // The person it attends to (coming, sitting, petted), else the nearest one about.
    let looking = false, best = NOTICE;
    const focus = pet.state === "COME" || pet.state === "SIT" || pet.state === "PETTED" ? pet.focus : null;
    for (const id of company.people()) {
      if (!company.feet(id, there)) continue;
      const dx = there[0] - view.position[0], dz = there[2] - view.position[2], d = Math.hypot(dx, dz);
      if (id !== focus && (focus || d >= best)) continue;
      const yaw = wrap(Math.atan2(dx, dz) - view.yaw);
      if (Math.abs(yaw) > 2.2 && id !== focus) continue;
      best = d;
      gaze.yaw = yaw;
      gaze.pitch = -Math.atan2(there[1] + FACE - view.position[1] - EYES, Math.max(0.3, d));
      looking = true;
      if (id === focus) break;
    }
    input.state = pet.state;
    input.stateAge = Math.max(0, (serverNow - pet.since) / 1000);
    input.speed = view.speed;
    input.turning = view.turning;
    input.look = looking ? gaze : null;
    const out = view.animator.update(dt, input);
    if (!figure) return;
    // Lying in its bed it rests on the cushion, stepping up onto it and down off it, not popping.
    view.lift += ((pet.state === "SLEEP" || pet.state === "LOAF" ? company.bedHeight(view.position) : 0) - view.lift) * Math.min(1, dt * 6);
    figure.place(out, view.position, view.yaw, view.lift);
  }

  return {
    async prepare(interior) {
      if (needsPet(interior)) await load();
    },
    ready: interior => !needsPet(interior) || pack !== null,
    set(entity) {
      if (!entity.pet) return;
      let view = pets.get(entity.id);
      if (!view) {
        // The pet's look is the pet's: the same id on every client that sees it, so a cabin shows one dog.
        const seed = fnv1a(entity.id);
        const item = CONTENT.items[entity.pet.itemId];
        if (item?.kind !== "DECOR") throw new Error(`pet ${entity.id}: ${entity.pet.itemId} is no decor item`);
        const kind = petKind(item.model);
        view = {
          entity, kind, root: item.model, figure: null, animator: kind.animator(seed >>> 0), position: [...entity.motion.position],
          yaw: headingOf(entity.motion.orientation), speed: 0, turning: 0, lift: 0, placed: false, state: null, hearts: 0,
          purr: entity.pet.species === "CAT" ? { key: `pet:${entity.id}:purr`, at: [0, 0, 0], on: false } : null,
          input: { state: entity.pet.state, stateAge: 0, speed: 0, turning: 0, look: null }, gaze: { yaw: 0, pitch: 0 },
          group: RIM_GROUPS.pets + pets.size % (RIM_GROUPS.ghosts - RIM_GROUPS.pets),
        };
        pets.set(entity.id, view);
        if (!pack) void load().catch(error => console.error("Pet loading failed", error));
        build(view);
      }
      if (entity.pet.state !== "PETTED") stopPurr(view);
      view.entity = entity;
    },
    move(id, motion) {
      const view = pets.get(id);
      if (!view) return false;
      view.entity = { ...view.entity, motion };
      return true;
    },
    outline(building, pointed) {
      rims = building ? new Set(pointed) : null;
      for (const view of pets.values()) rim(view);
    },
    pick(eye, ray) {
      let best: { item: string; distance: number } | null = null;
      for (const view of pets.values()) {
        const item = CONTENT.items[view.entity.pet!.itemId];
        if (!view.figure || item?.kind !== "DECOR") continue;
        // Its body as a person's is picked: an upright capsule round where it is drawn, as long as it is and as high.
        const at = view.position, capsule = bodyCapsule([at[0], at[1] + view.lift, at[2]], item.footprint[0], item.height);
        const distance = capsuleHit(eye, ray, capsule, axis);
        if (distance !== null && (!best || distance < best.distance)) best = { item: item.id, distance };
      }
      return best;
    },
    remove(id) {
      const view = pets.get(id);
      if (view) { stopPurr(view); view.figure?.model.dispose(); }
      pets.delete(id);
    },
    frame(dt, serverNow) {
      if (dt <= 0 || held) return;
      for (const view of pets.values()) {
        const { motion, pet } = view.entity;
        const p = motion.position, heading = headingOf(motion.orientation);
        if (view.placed) {
          const pace = Math.hypot(p[0] - view.position[0], p[2] - view.position[2]) / dt;
          view.speed += (pace - view.speed) * Math.min(1, dt * FOLLOW.speed);
          const turn = wrap(heading - view.yaw) * Math.min(1, dt * FOLLOW.yaw);
          view.turning += (turn / dt - view.turning) * Math.min(1, dt * FOLLOW.speed);
          view.yaw = wrap(view.yaw + turn);
        } else view.yaw = heading;
        view.position[0] = p[0]; view.position[1] = p[1]; view.position[2] = p[2];
        view.placed = true;
        if (pet && pet.state !== view.state) {
          if (view.state !== null || serverNow - pet.since < 500) voice(view, pet.state, (serverNow - pet.since) / 1000);
          view.state = pet.state;
          view.hearts = 0;
        }
        if (pet) floatHearts(view, (serverNow - pet.since) / 1000);
        if (pet) purring(view, (serverNow - pet.since) / 1000);
        if (pet) pose(view, serverNow, dt);
      }
      for (const ghost of ghosts) {
        if (!ghost.figure) continue;
        ghost.input.stateAge += dt;
        paint(ghost);
        ghost.figure.place(ghost.animator.update(dt, ghost.input), ghost.position, ghost.yaw);
      }
    },
    ghosts(wanted) {
      // The same pet held is the same figure moved.
      const next: PetGhost[] = [];
      for (const { item: id, position, yaw, look } of wanted) {
        const item = CONTENT.items[id];
        if (item?.kind !== "DECOR" || !item.pet) continue;
        const at = ghosts.findIndex(ghost => ghost.item === id), kind = petKind(item.model);
        const ghost: PetGhost = at < 0
          ? { item: id, kind, root: item.model, figure: null, animator: kind.animator(fnv1a(id) >>> 0), position: [0, 0, 0], yaw: 0, look, painted: null,
            input: { state: "IDLE", stateAge: 0, speed: 0, turning: 0, look: null } }
          : ghosts.splice(at, 1)[0]!;
        ghost.position[0] = position[0]; ghost.position[1] = position[1]; ghost.position[2] = position[2];
        ghost.yaw = yaw; ghost.look = look;
        next.push(ghost);
      }
      for (const gone of ghosts) gone.figure?.model.dispose();
      ghosts = next;
      if (ghosts.length && !pack) void load().catch(error => console.error("Pet loading failed", error));
      for (const ghost of ghosts) buildGhost(ghost);
    },
    setVisible(on) {
      visible = on;
      for (const view of pets.values()) {
        if (!on) stopPurr(view);
        view.figure?.show(on);
      }
      for (const ghost of ghosts) ghost.figure?.show(on);
    },
    clear() {
      for (const view of pets.values()) { stopPurr(view); view.figure?.model.dispose(); }
      pets.clear();
      for (const ghost of ghosts) ghost.figure?.model.dispose();
      ghosts = [];
    },
  };
}
