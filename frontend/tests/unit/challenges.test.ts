import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { challengeOf, isaOf } from '@/isa';
import { STOP_AFTER } from '@/isa/challenge';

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
    for (const { spec, costs } of challenges) expect(costs).toHaveLength(spec.solution!.length);
  });

  it('are found by the names that saved work has', () => {
    for (const c of challenges) expect(challengeOf(`${id}/${c.spec.id}`)).toBe(c);
    for (const name of [challenges[0].spec.id, `${id}/`, `${id}/no-such`, `another/${challenges[0].spec.id}`, '']) expect(challengeOf(name)).toBeNull();
  });

  it('include the set that the Practice page shows', () => {
    if (challenges.length) expect(challengeSets.map((s) => s.id)).toContain('practice');
  });
});

it('a test is stopped where the simulator stops it', () => {
  expect(readFileSync('../backend/challenge.py', 'utf8')).toMatch(new RegExp(`^STOP_AFTER = ${STOP_AFTER.toLocaleString('en').replace(',', '_?')}\\b`, 'm'));
});
