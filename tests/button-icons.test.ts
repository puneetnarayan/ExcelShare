import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { iconFor, textOf } from '../src/components/ui/button-icons';
import { ArchiveIcon, CheckIcon, DownloadIcon, PlusIcon, SaveIcon, SendIcon, TrashIcon, UploadIcon, XIcon } from '../src/components/ui/IconButton';

const typeOf = (label: string) => (iconFor(label) as { type: unknown } | null)?.type ?? null;

describe('button icons follow the button label', () => {
  it('maps the labels used in the app', () => {
    expect(typeOf('Save')).toBe(SaveIcon);
    expect(typeOf('Saving…')).toBe(SaveIcon);
    expect(typeOf('Save changes')).toBe(SaveIcon);
    expect(typeOf('Add department')).toBe(PlusIcon);
    expect(typeOf('Create vendor')).toBe(PlusIcon);
    expect(typeOf('Cancel')).toBe(XIcon);
    expect(typeOf('Close')).toBe(XIcon);
    expect(typeOf('Export vendors')).toBe(DownloadIcon);
    expect(typeOf('Import vendors')).toBe(UploadIcon);
    expect(typeOf('Delete workbook')).toBe(TrashIcon);
    expect(typeOf('Remove vendor')).toBe(TrashIcon);
    expect(typeOf('Archive')).toBe(ArchiveIcon);
    expect(typeOf('Deactivate')).toBe(ArchiveIcon);
    expect(typeOf('Final approval')).toBe(CheckIcon);
    expect(typeOf('Push to Vendor')).toBe(SendIcon);
    expect(typeOf('Submit workbook')).toBe(SendIcon);
  });
  it('keeps the text of Sign in / Sign out, passwords and buttons without a matching icon', () => {
    expect(iconFor('Sign out')).toBeNull();
    expect(iconFor('Sign in')).toBeNull();
    expect(iconFor('Change password')).toBeNull();
    expect(iconFor('Tools')).toBeNull();
    expect(iconFor('')).toBeNull();
  });
  it('reads the words of a button, leaving out aria-hidden decorations', () => {
    expect(textOf(['Freeze ', createElement('span', { 'aria-hidden': 'true' }, '▾')])).toBe('Freeze ');
    expect(textOf(createElement('b', null, 'Open'))).toBe('Open');
  });
});
