export interface Question<T> {
  answer: T;
  choices: string[]; // four distinct names, shuffled, one of them answer.name
}

const key = (name: string) => name.trim().toLocaleLowerCase();

/**
 * Picks one member to show and four distinct names to choose from (PROJECT.md: memory training).
 * Returns null when fewer than four distinct names exist. `avoidId` keeps "Next photo" from repeating.
 */
export function makeQuestion<T extends { id: string; name: string }>(
  members: T[],
  avoidId?: string,
  random: () => number = Math.random,
): Question<T> | null {
  const byName = new Map<string, string>();
  for (const member of members) if (!byName.has(key(member.name))) byName.set(key(member.name), member.name.trim());
  if (byName.size < 4) return null;

  const pool = members.length > 1 && avoidId ? members.filter((m) => m.id !== avoidId) : members;
  const answer = pool[Math.floor(random() * pool.length)];
  const others = shuffle([...byName.entries()].filter(([k]) => k !== key(answer.name)).map(([, name]) => name), random);
  return { answer, choices: shuffle([answer.name.trim(), ...others.slice(0, 3)], random) };
}

function shuffle<T>(items: T[], random: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}
