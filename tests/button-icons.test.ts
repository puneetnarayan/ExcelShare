import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { iconNameFor, textOf } from '../src/components/ui/button-icon-names';


describe('button icons follow the button label', () => {
  it('maps the labels used in the app', () => {
    expect(iconNameFor('Save')).toBe('save');
    expect(iconNameFor('Saving…')).toBe('save');
    expect(iconNameFor('Save changes')).toBe('save');
    expect(iconNameFor('Add department')).toBe('plus');
    expect(iconNameFor('Create vendor')).toBe('plus');
    expect(iconNameFor('Cancel')).toBe('x');
    expect(iconNameFor('Close')).toBe('x');
    expect(iconNameFor('Export vendors')).toBe('download');
    expect(iconNameFor('Import vendors')).toBe('upload');
    expect(iconNameFor('Delete workbook')).toBe('trash');
    expect(iconNameFor('Remove vendor')).toBe('trash');
    expect(iconNameFor('Archive')).toBe('archive');
    expect(iconNameFor('Deactivate')).toBe('archive');
    expect(iconNameFor('Final approval')).toBe('check');
    expect(iconNameFor('Push to Vendor')).toBe('send');
    expect(iconNameFor('Submit workbook')).toBe('send');
  });
  it('keeps the text of Sign in / Sign out, passwords and buttons without a matching icon', () => {
    expect(iconNameFor('Sign out')).toBeNull();
    expect(iconNameFor('Sign in')).toBeNull();
    expect(iconNameFor('Change password')).toBeNull();
    expect(iconNameFor('Tools')).toBeNull();
    expect(iconNameFor('')).toBeNull();
  });
  it('reads the words of a button, leaving out aria-hidden decorations', () => {
    expect(textOf(['Freeze ', createElement('span', { 'aria-hidden': 'true' }, '▾')])).toBe('Freeze ');
    expect(textOf(createElement('b', null, 'Open'))).toBe('Open');
  });
});
