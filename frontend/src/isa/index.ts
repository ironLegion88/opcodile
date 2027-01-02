import { mips32 } from './mips32';
import type { ChallengeEntry } from './challenge';
import type { IsaModule } from './types';

const MODULES = new Map<string, IsaModule>([mips32].map((isa) => [isa.id, isa]));

/** The instruction set with this id; without one, that of a simulator that does not say. */
export function isaOf(id = 'mips32'): IsaModule {
  const isa = MODULES.get(id);
  if (!isa) throw new Error(`This page does not know the instruction set "${id}".`);
  return isa;
}

/** The name in saved work of a challenge that a link means. An id alone means one of the usual instruction set, for ever: links outlive releases. */
export const challengeInLink = (id: string): string => (id.includes('/') ? id : `${isaOf().id}/${id}`);

/** The address that opens a challenge. */
export const challengeAddress = (name: string): string => `/?challenge=${name.startsWith(`${isaOf().id}/`) ? name.slice(isaOf().id.length + 1) : name}`;

/** A challenge by its name in saved work: its instruction set and its id, as in "mips32/sum-array". Null if this page does not have it. */
export function challengeOf(name: string): ChallengeEntry | null {
  const at = name.indexOf('/');
  return MODULES.get(name.slice(0, at))?.challenges.find((c) => c.spec.id === name.slice(at + 1)) ?? null;
}
