import { isValidElement, type ReactNode } from 'react';

/** The words of a button's content (aria-hidden decorations such as "▾" are left out). */
export function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement(node)) {
    const props = node.props as { children?: ReactNode; 'aria-hidden'?: unknown };
    return props['aria-hidden'] ? '' : textOf(props.children);
  }
  return '';
}

export type IconName =
  | 'trash' | 'back' | 'x' | 'unpublish' | 'publish' | 'restore' | 'send' | 'check' | 'refresh' | 'download' | 'upload' | 'mail' | 'save'
  | 'plus' | 'edit' | 'assign' | 'archive' | 'activate' | 'key' | 'history' | 'lock' | 'copy' | 'search' | 'open';

/** Buttons that always stay text: signing in and out, passwords entered in a form, wizard steps. */
const STAYS_TEXT = /^\s*(sign ?(in|out)|log ?(in|out)|continue\b|next\b|change password|keep this password|create (an? )?admin account|create account)/i;

/** First match wins. The words are those of the buttons in this app (busy labels such as "Saving…" match their action). */
const RULES: [RegExp, IconName][] = [
  [/\b(delet|remov|discard)/, 'trash'],
  [/^\s*back\b/, 'back'],
  [/\b(cancel|close|dismiss|clear)/, 'x'],
  [/\bunpublish/, 'unpublish'],
  [/\bpublish/, 'publish'],
  [/\b(restore|reopen|undo)/, 'restore'],
  [/\b(push to vendor|send back|request changes)/, 'send'],
  [/^\s*(done|select all|copied|working|set(ting)?\b)/, 'check'],
  [/\b(approv|accept|confirm|apply|import now|ok\b)/, 'check'],
  [/^\s*generate/, 'refresh'],
  [/^\s*preparing/, 'download'],
  [/\b(choose|select|browse)\b.*\bfile/, 'upload'],
  [/\be-?mail/, 'mail'],
  [/\b(submit|submitting|send|sending)/, 'send'],
  [/\b(sav|updat)/, 'save'],
  [/\b(download|export)/, 'download'],
  [/\b(import|upload|reading)/, 'upload'],
  [/\b(add|new|creat|invite)/, 'plus'],
  [/\b(edit|renam|details)/, 'edit'],
  [/\bassign/, 'assign'],
  [/\b(archive|deactivate|suspend)/, 'archive'],
  [/\bactivate/, 'activate'],
  [/\b(reset|forgot|password)/, 'key'],
  [/\b(refresh|reload|retry|try again|show overall)/, 'refresh'],
  [/\bhistory/, 'history'],
  [/\bfreeze/, 'lock'],
  [/\bcopy/, 'copy'],
  [/\b(search|find)/, 'search'],
  [/\b(open|view|compare)/, 'open'],
];

/** The icon name for a button with this label, or null when the button should keep its text. */
export function iconNameFor(label: string): IconName | null {
  const text = label.trim();
  if (!text || STAYS_TEXT.test(text)) return null;
  const lower = text.toLowerCase();
  for (const [re, name] of RULES) if (re.test(lower)) return name;
  return null;
}
