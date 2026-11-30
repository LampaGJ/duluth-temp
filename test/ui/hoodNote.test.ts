import { describe, expect, it } from 'vitest';
import { hoodNoteText } from '../../src/ui/legend';
import { createAppStore } from '../../src/ui/state';
import { hoodFailureNote } from '../../src/scene/pinVisibility';

const FILLS = hoodFailureNote({ fills: false, flags: true }) ?? '';
const FLAGS = hoodFailureNote({ fills: true, flags: false }) ?? '';
const BOTH = hoodFailureNote({ fills: false, flags: false }) ?? '';
const base = { layerOn: true, status: 'ready' as const, failure: null as string | null };

describe('hoodNoteText', () => {
  it('explains the flags and averages while the layer works', () => {
    expect(hoodNoteText(base)).toMatch(/^Flag = area name/);
  });

  it('shows nothing while the layer is off, with or without a failure', () => {
    expect(hoodNoteText({ ...base, layerOn: false })).toBeNull();
    expect(hoodNoteText({ ...base, layerOn: false, failure: FILLS })).toBeNull();
  });

  it('shows the failure in plain words for fills, flags and both, while the layer is on', () => {
    expect(hoodNoteText({ ...base, failure: FILLS })).toBe(FILLS);
    expect(hoodNoteText({ ...base, failure: FLAGS })).toBe(FLAGS);
    expect(hoodNoteText({ ...base, failure: BOTH })).toBe(BOTH);
  });

  it('shows a shader failure even when the outlines are still loading, but not the usual explanation', () => {
    expect(hoodNoteText({ ...base, status: 'loading' })).toBeNull();
    expect(hoodNoteText({ ...base, status: 'loading', failure: BOTH })).toBe(BOTH);
  });

  it('stays quiet when the outlines failed to load and no shader failed (the layer chip says so)', () => {
    expect(hoodNoteText({ ...base, status: 'failed' })).toBeNull();
  });
});

describe('hoodsNote in the app state', () => {
  it('starts as null and setting it changes nothing else', () => {
    const store = createAppStore();
    expect(store.get().hoodsNote).toBeNull();
    const before = store.get();
    store.set({ hoodsNote: FLAGS });
    const after = store.get();
    expect(after.hoodsNote).toBe(FLAGS);
    const { hoodsNote: _a, ...restAfter } = after;
    const { hoodsNote: _b, ...restBefore } = before;
    expect(restAfter).toEqual(restBefore);
  });
});
