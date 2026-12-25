import { fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '../../../store/createAppStore';
import { renderWithStore, screen } from '../../../test/render';
import { MessageEditor } from './MessageEditor';

describe('MessageEditor send key (CODE-57)', () => {
  it('with sendKey ctrlEnter, plain Enter does not save and Ctrl+Enter does', () => {
    const store = createAppStore();
    store.getState().updateSettings({ ui: { sendKey: 'ctrlEnter' } });
    const onSave = vi.fn();
    renderWithStore(<MessageEditor initial="hello" onSave={onSave} onCancel={() => {}} />, { store });
    const box = screen.getByRole('textbox', { name: 'Edit message' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith('hello');
  });

  it('with the default sendKey enter, Enter saves', () => {
    const store = createAppStore();
    const onSave = vi.fn();
    renderWithStore(<MessageEditor initial="hello" onSave={onSave} onCancel={() => {}} />, { store });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Edit message' }), { key: 'Enter' });
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});
