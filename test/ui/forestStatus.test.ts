import { describe, expect, it } from 'vitest';
import { treeStatusText } from '../../src/ui/treeStatus';

describe('treeStatusText with the forest texture', () => {
  it('stays empty until both the sprites and the canopy maps have an answer', () => {
    expect(treeStatusText({ status: 'loading' }, { status: 'ready' })).toBe('');
    expect(treeStatusText({ status: 'ready', shown: 5 }, { status: 'loading' })).toBe('');
  });

  it('states both parts when both work', () => {
    expect(treeStatusText({ status: 'ready', shown: 110421 }, { status: 'ready' })).toBe('Forest texture on · 110,421 tree sprites near the camera');
  });

  it('says why the forest texture is missing and that every tree is drawn', () => {
    expect(treeStatusText({ status: 'ready', shown: 110421 }, { status: 'failed', reason: 'canopy map: HTTP 404' })).toBe(
      'Forest texture unavailable: canopy map: HTTP 404 · 110,421 trees drawn',
    );
  });

  it('keeps the tree failure text', () => {
    expect(treeStatusText({ status: 'failed', reason: 'x' }, { status: 'ready' })).toBe('Forest texture on · Tree cover could not be loaded: x');
    expect(treeStatusText({ status: 'failed', reason: 'x' }, { status: 'failed', reason: 'y' })).toBe('Forest texture unavailable: y · Tree cover could not be loaded: x');
  });
});
