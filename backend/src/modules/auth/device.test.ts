import { describe, expect, it } from 'vitest';
import { deviceLabel } from './device.js';

describe('device labels', () => {
  it('identifies browser and platform without returning raw user-agent data', () => {
    expect(deviceLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'))
      .toBe('Safari on macOS');
    expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0'))
      .toBe('Microsoft Edge on Windows');
    expect(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1'))
      .toBe('Safari on iOS');
  });

  it('returns a safe fallback when device metadata is unavailable', () => {
    expect(deviceLabel()).toBe('Unknown device');
    expect(deviceLabel('unrecognized')).toBe('Unknown device');
  });
});
