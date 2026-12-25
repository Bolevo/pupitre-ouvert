import { describe, expect, it } from 'vitest';
import { syllablesSung, type Slot } from '../src/ui/syllables';

// times in tenths of a second (an eighth note at 150 to the dotted quarter: 0.13 s)
const slot = (t: number, end: number, verses: [string, string][] = [], voice = 0): Slot<string> => ({ t: t * 100, end: end * 100, voice, verses: verses.map(([row, v]) => ({ row, v })) });

describe('the syllable sung on each note of my line', () => {
  it('a syllable held over several notes stays sung until the next one', () => {
    // son (la si do) nez (ré) trom (mi) pet (fa mi ré) tes (mi)
    const slots = [slot(0, 1, [['1', 'son']]), slot(1, 2), slot(2, 3), slot(3, 4, [['1', 'nez']]), slot(4, 5, [['1', 'trom']]), slot(5, 7, [['1', 'pet']]), slot(7, 8), slot(8, 9), slot(9, 10, [['1', 'tes']])];
    expect(syllablesSung(slots)).toEqual([['son'], ['son'], ['son'], ['nez'], ['trom'], ['pet'], ['pet'], ['pet'], ['tes']]);
  });
  it('a rest ends it: the notes after it without words have none', () => {
    expect(syllablesSung([slot(0, 1, [['1', 'Ah']]), slot(1, 2), slot(3, 4), slot(4, 5)])).toEqual([['Ah'], ['Ah'], [], []]);
  });
  it('a second voice of the staff (its words are written under the first): not the first one’s syllable', () => {
    expect(syllablesSung([slot(0, 1, [['1', 'Tra']]), slot(1, 2, [], 1), slot(2, 3, [], 1)])).toEqual([['Tra'], [], []]);
    // a melisma going on in the same voice (into a chord of my divided section): it goes on
    expect(syllablesSung([slot(0, 1, [['1', 'Ah']]), slot(1, 2), slot(2, 3)])).toEqual([['Ah'], ['Ah'], ['Ah']]);
  });
  it('two lyric rows go on each by itself', () => {
    const slots = [slot(0, 1, [['1', 'А'], ['2', 'A']]), slot(1, 2, [['2', 'men']]), slot(2, 3)];
    expect(syllablesSung(slots)).toEqual([['А', 'A'], ['А', 'men'], ['А', 'men']]);
  });
  it('a note held over the next start (another voice of mine) keeps the phrase going', () => {
    expect(syllablesSung([slot(0, 4, [['1', 'la']]), slot(2, 3), slot(4, 5)])).toEqual([['la'], ['la'], ['la']]);
  });
  it('the same row written twice at one instant: the first', () => {
    expect(syllablesSung([slot(0, 1, [['1', 'a'], ['1', 'b']])])).toEqual([['a']]);
  });
});
