import { describe, expect, it } from 'vitest';
import { isaOf } from '@/isa';

/** What tools/challenges.py cannot check, because only the pages know it. The rest it checks itself. */
describe.each([isaOf()])('the challenges of $name', ({ id, challenges, challengeSets, guides }) => {
  it('belong to it and point to guides that exist', () => {
    for (const { spec } of challenges) {
      expect(spec.isa).toBe(id);
      if (spec.guide) expect(guides.map((g) => g.id)).toContain(spec.guide);
    }
  });

  it('are those of its sets, in their order, with the cost of each solution', () => {
    expect(challenges.map((c) => c.spec.id)).toEqual(challengeSets.flatMap((s) => s.challenges));
    for (const { spec, costs } of challenges) expect(costs).toHaveLength(spec.solution.length);
  });

  it('include the set that the Practice page shows', () => {
    if (challenges.length) expect(challengeSets.map((s) => s.id)).toContain('practice');
  });
});
