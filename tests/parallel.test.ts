import { describe, expect, it } from 'vitest';
import { AXES, coordOf, gridBatch, groupLinks, groupOf, groupsOf, linkSummary, ORDERS, place, rankOf, residency, STRATEGIES, worldSize, type Grid } from '@/engine/parallel';

const G64: Grid = { dp: 8, tp: 4, pp: 2 };

describe('device grid', () => {
  it('world_size = DP × TP × PP and the spec example', () => {
    expect(worldSize(G64)).toBe(64);
    const b = gridBatch(G64, { microBatch: 2, accumulation: 8, seqLen: 2048 });
    expect(b.worldSize).toBe(64);
    expect(b.globalBatchSequences).toBe(128);
    expect(b.tokenSlotsPerOptimizerStep).toBe(262144);
  });
  it('TP and PP do not change the number of independent sequences', () => {
    const p = { microBatch: 2, accumulation: 8, seqLen: 2048 };
    for (const tp of [1, 2, 8]) for (const pp of [1, 4]) expect(gridBatch({ dp: 8, tp, pp }, p).globalBatchSequences).toBe(128);
    expect(gridBatch({ dp: 4, tp: 4, pp: 2 }, p).globalBatchSequences).toBe(64);
  });
  it('rank ↔ coordinate is a bijection under every ordering', () => {
    for (const order of ORDERS) {
      const g: Grid = { dp: 3, tp: 4, pp: 2, order };
      const seen = new Set<string>();
      for (let r = 0; r < 24; r++) {
        const c = coordOf(g, r);
        expect(rankOf(g, c)).toBe(r);
        seen.add(`${c.dp}.${c.pp}.${c.tp}`);
      }
      expect(seen.size).toBe(24);
    }
    expect(coordOf(G64, 0)).toEqual({ dp: 0, pp: 0, tp: 0 });
    expect(coordOf(G64, 5)).toEqual({ dp: 0, pp: 1, tp: 1 });
    expect(coordOf(G64, 63)).toEqual({ dp: 7, pp: 1, tp: 3 });
    expect(coordOf({ ...G64, order: 'dp-tp-pp' }, 5)).toEqual({ dp: 5, pp: 0, tp: 0 });
  });
  it('rejects out-of-range input', () => {
    expect(() => worldSize({ dp: 64, tp: 64, pp: 2 })).toThrow(RangeError);
    expect(() => coordOf(G64, 64)).toThrow(RangeError);
    expect(() => place(G64, 0)).toThrow(RangeError);
  });
});

describe('process groups', () => {
  it('groups of each type partition the world and have the right size', () => {
    for (const order of ORDERS) {
      const g: Grid = { ...G64, order };
      for (const axis of AXES) {
        const groups = groupsOf(g, axis);
        expect(groups.length).toBe(64 / g[axis]);
        expect(groups.every((m) => m.length === g[axis])).toBe(true);
        const all = groups.flat().sort((a, b) => a - b);
        expect(all).toEqual(Array.from({ length: 64 }, (_, i) => i));
      }
    }
  });
  it('every rank is in exactly one group of each type, and members differ only along that axis', () => {
    for (let r = 0; r < 64; r++) {
      const c = coordOf(G64, r);
      for (const axis of AXES) {
        const m = groupOf(G64, r, axis);
        expect(m).toContain(r);
        expect(groupsOf(G64, axis).filter((grp) => grp.includes(r)).length).toBe(1);
        for (const x of m) {
          const cx = coordOf(G64, x);
          for (const other of AXES) if (other !== axis) expect(cx[other]).toBe(c[other]);
        }
      }
    }
  });
  it('the three groups of a rank intersect only in that rank', () => {
    const r = 37;
    const [a, b, c] = AXES.map((axis) => new Set(groupOf(G64, r, axis)));
    expect([...a].filter((x) => b.has(x))).toEqual([r]);
    expect([...a].filter((x) => c.has(x))).toEqual([r]);
  });
});

describe('placement and links', () => {
  it('with TP innermost and TP dividing G, every TP group stays inside a node', () => {
    const pl = place(G64, 8);
    expect(pl.nodes).toBe(8);
    expect(linkSummary(G64, pl, 'tp')).toEqual({ none: 0, intra: 16, inter: 0, mixed: 0 });
    expect(linkSummary(G64, pl, 'pp').intra).toBe(32);
    expect(linkSummary(G64, pl, 'dp')).toEqual({ none: 0, intra: 0, inter: 8, mixed: 0 });
    const dp = groupLinks(G64, pl, 0, 'dp');
    expect(dp.nodes).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(dp.intraNodes).toEqual([]);
    expect(dp.uplinkNodes.length).toBe(8);
  });
  it('TP groups cross nodes when G is smaller than TP or the order puts DP innermost', () => {
    expect(linkSummary(G64, place(G64, 2), 'tp')).toEqual({ none: 0, intra: 0, inter: 0, mixed: 16 });
    const g: Grid = { ...G64, order: 'dp-pp-tp' };
    const pl = place(g, 8);
    expect(linkSummary(g, pl, 'tp').inter).toBe(16);
    expect(linkSummary(g, pl, 'dp').intra).toBe(8);
  });
  it('PP hops are classified one by one', () => {
    const g: Grid = { dp: 1, tp: 2, pp: 4 };
    const pl = place(g, 4);
    const links = groupLinks(g, pl, 0, 'pp');
    expect(links.members).toEqual([0, 2, 4, 6]);
    expect(links.hops.map((h) => h.link)).toEqual(['intra', 'inter', 'intra']);
    expect(links.cls).toBe('mixed');
    expect(links.uplinkNodes).toEqual([0, 1]);
  });
  it('a group of one rank communicates nothing; a partial last node is reported', () => {
    const g: Grid = { dp: 3, tp: 1, pp: 1 };
    const pl = place(g, 2);
    expect(groupLinks(g, pl, 0, 'tp').cls).toBe('none');
    expect(pl.nodes).toBe(2);
    expect(pl.unusedGpus).toBe(1);
    expect(pl.slots.map((s) => s.node)).toEqual([0, 0, 1]);
  });
});

describe('strategy table', () => {
  it('only DP, TP and PP are factors of world_size in this model', () => {
    expect(STRATEGIES.filter((s) => s.world === 'factor').map((s) => s.id).sort()).toEqual(['dp', 'pp', 'tp']);
    expect(STRATEGIES.find((s) => s.id === 'cp')!.world).toBe('grid-extension');
    for (const id of ['zero', 'sp', 'ep'] as const) expect(STRATEGIES.find((s) => s.id === id)!.world).toBe('not-a-factor');
  });
  it('sharded state is gathered for computation and returns to 1/D; TP never gathers', () => {
    expect(residency('zero', 8)).toMatchObject({ atRest: 0.125, duringCompute: 1, afterCompute: 0.125 });
    expect(residency('tp', 4)).toMatchObject({ atRest: 0.25, duringCompute: 0.25 });
    expect(residency('dp', 8)).toMatchObject({ atRest: 1, duringCompute: 1 });
    for (const s of STRATEGIES) expect(residency(s.id, 1)).toMatchObject({ atRest: 1, duringCompute: 1, afterCompute: 1 });
  });
});
