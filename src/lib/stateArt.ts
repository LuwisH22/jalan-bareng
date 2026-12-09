import type { SnapStatus } from '../data/store';

/**
 * The drawing a failed section shows (StateBlock): the cloud with a slash for a load error, which reads as a
 * connection problem, and none when access is denied, which is not one.
 */
export function failedStateArt(status: SnapStatus): 'off' | null {
  return status === 'error' ? 'off' : null;
}
