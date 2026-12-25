// Which syllable is being sung while each note of my line sounds: the one written under it, or the
// one it carries on (a melisma: the notes after a syllable that have none of their own, with no
// rest between). The line lights it for as long as it lasts (asked on 19/12/2026: to see which
// note each syllable starts on and how long it is held, in fast pieces above all).

export interface Slot<V> {
  /** When its notes start (ms). */
  t: number;
  /** When the last of them ends (ms). */
  end: number;
  /** The voice of my staff they are written in (its layer, 0 the first): the words of a staff
   *  with two voices are written under the first one only. */
  voice: number;
  /** The syllables written under them, each with its lyric row. */
  verses: { row: string; v: V }[];
}

/** For each slot (my notes starting together, in time order), the syllables sung while it
 *  sounds, one per lyric row. A slot without a syllable of its own in a row carries on that row's
 *  last one when it follows the slot before without a rest, in the same voice of the staff (a
 *  melisma going on into a chord of my divided section does; a second voice, whose words are
 *  written under the first one, does not); otherwise the row has none (after a rest, a passage
 *  without words: nothing is lit there, as before). */
export function syllablesSung<V>(slots: Slot<V>[]): V[][] {
  const held = new Map<string, V>();
  let end = -Infinity;
  let voice = NaN;
  return slots.map((s) => {
    if (s.t > end + 1 || s.voice !== voice) {
      held.clear();
      end = s.end;
    } else end = Math.max(end, s.end);
    voice = s.voice;
    const fresh = new Set<string>();
    for (const { row, v } of s.verses) {
      if (fresh.has(row)) continue; // (the same row written twice at one instant: the first)
      fresh.add(row);
      held.set(row, v);
    }
    return [...held.values()];
  });
}
