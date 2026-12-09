import { describe, expect, it } from 'vitest';
import { failedStateArt } from '../../src/lib/stateArt';

describe('failedStateArt', () => {
  it('keeps the cloud with a slash for a load error, which reads as a connection problem', () => {
    expect(failedStateArt('error')).toBe('off');
  });

  it('shows no drawing when access is denied: that is not a connection problem', () => {
    expect(failedStateArt('denied')).toBeNull();
  });
});
