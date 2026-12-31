import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./platform', () => ({ os: 'linux' }));
import { rememberProject, recentProjects } from './recentProjects';

describe('recent projects on case-sensitive platforms', () => {
  beforeEach(() => localStorage.clear());

  it('keeps distinct case-sensitive project folders', () => {
    rememberProject('/home/user/Project');
    rememberProject('/home/user/project');
    rememberProject('/home/user/Project');
    expect(recentProjects()).toEqual(['/home/user/Project', '/home/user/project']);
  });
});
