import type { StatusControl } from "../../shared/content";

export type ControlCategory = StatusControl;

/**
 * Between captains only: a target's categories are shared by every captain attacking them, and an enemy's control on a
 * captain never comes here. Natural expiry and early breaks use the same clock.
 */
export class ControlReturns {
  private readonly targets = new Map<string, Partial<Record<ControlCategory, { count: number; endsAt: number }>>>();

  duration(targetId: string, category: ControlCategory, duration: number, now: number): number {
    let categories = this.targets.get(targetId);
    if (!categories) this.targets.set(targetId, categories = {});
    let state = categories[category];
    if (!state || now >= state.endsAt + 30_000) categories[category] = state = { count: 0, endsAt: now };
    if (state.count >= 3) return 0;
    const applied = duration / 2 ** state.count++;
    state.endsAt = now + applied;
    return applied;
  }

  end(targetId: string, category: ControlCategory, now: number) {
    const state = this.targets.get(targetId)?.[category];
    if (state) state.endsAt = Math.min(state.endsAt, now);
  }

  forget(targetId: string) { this.targets.delete(targetId); }

  prune(now: number) {
    for (const [targetId, categories] of this.targets) {
      for (const category of Object.keys(categories) as ControlCategory[])
        if (now >= categories[category]!.endsAt + 30_000) delete categories[category];
      if (!Object.keys(categories).length) this.targets.delete(targetId);
    }
  }
}
