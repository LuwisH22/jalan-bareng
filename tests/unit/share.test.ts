import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyText, shareStatusText, shareText } from '../../src/lib/share';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('shareText', () => {
  it('is unsupported without navigator.share', async () => {
    vi.stubGlobal('navigator', {});
    expect(await shareText('halo')).toBe('unsupported');
  });

  it('passes the text to the share sheet and reports shared once it resolves', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { share });
    expect(await shareText('halo\nsemua')).toBe('shared');
    expect(share).toHaveBeenCalledWith({ text: 'halo\nsemua' });
  });

  it('reports cancelled when the person closes the share sheet', async () => {
    vi.stubGlobal('navigator', { share: vi.fn().mockRejectedValue(new DOMException('x', 'AbortError')) });
    expect(await shareText('halo')).toBe('cancelled');
  });

  it('falls back to unsupported on any other failure', async () => {
    vi.stubGlobal('navigator', { share: vi.fn().mockRejectedValue(new DOMException('x', 'NotAllowedError')) });
    expect(await shareText('halo')).toBe('unsupported');
  });
});

describe('copyText', () => {
  it('writes to the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await copyText('halo')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('halo');
  });

  it('returns false when the clipboard refuses or is missing', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('no')) } });
    expect(await copyText('halo')).toBe(false);
    vi.stubGlobal('navigator', {});
    expect(await copyText('halo')).toBe(false);
  });
});

describe('shareStatusText', () => {
  it('names the account number when it is copied, and keeps the message wording', () => {
    expect(shareStatusText('copied', 'pesan')).toBe('Tersalin');
    expect(shareStatusText('copied', 'nomor')).toBe('Nomor rekening disalin');
    expect(shareStatusText('copy-failed', 'pesan')).toBe('Tidak bisa menyalin otomatis. Tekan lama pesannya untuk menyalin.');
    expect(shareStatusText('copy-failed', 'nomor')).toBe('Tidak bisa menyalin. Tekan lama nomornya untuk menyalin.');
    expect(shareStatusText('no-share', 'nomor')).toBe('Menu bagikan tidak terbuka. Salin nomornya, lalu tempel di grup.');
    expect(shareStatusText(null, 'pesan')).toBe('');
  });
});
