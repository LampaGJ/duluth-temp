import { describe, expect, it } from 'vitest';
import { treeStatusText } from '../../src/ui/treeStatus';

describe('treeStatusText', () => {
  it('is empty while the trees load', () => {
    expect(treeStatusText({ status: 'loading' })).toBe('');
  });

  it('counts the trees drawn, with a thousands separator', () => {
    expect(treeStatusText({ status: 'ready', shown: 91819 })).toBe('91,819 trees drawn');
    expect(treeStatusText({ status: 'ready', shown: 1 })).toBe('1 tree drawn');
  });

  it('says why the tree cover is missing', () => {
    expect(treeStatusText({ status: 'failed', reason: 'tree records: HTTP 404' })).toBe('Tree cover could not be loaded: tree records: HTTP 404');
  });
});
