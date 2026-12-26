import { afterEach, describe, expect, it } from 'vitest';
import { activeProfile, readProfileAvatar, setProfileAvatar } from './profiles';

afterEach(() => {
  setProfileAvatar('personal', null);
  localStorage.clear();
});

describe('profile icons', () => {
  it('stores and clears a custom profile icon', () => {
    expect(activeProfile().avatar ?? null).toBeNull();
    setProfileAvatar('personal', 'data:image/png;base64,iVBORw0KGgo=');
    expect(activeProfile().avatar).toBe('data:image/png;base64,iVBORw0KGgo=');
    setProfileAvatar('personal', null);
    expect(activeProfile().avatar).toBeNull();
  });

  it('validates uploaded image type and size', async () => {
    await expect(readProfileAvatar(new File(['x'], 'notes.txt', { type: 'text/plain' }))).rejects.toThrow(/PNG, JPEG, WebP or GIF/);
    const big = new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' });
    await expect(readProfileAvatar(big)).rejects.toThrow(/2 MB/);
  });

  it('reads a small image into a data URL', async () => {
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'icon.png', { type: 'image/png' });
    const url = await readProfileAvatar(file);
    expect(url.startsWith('data:image/png;base64,')).toBe(true);
  });
});
