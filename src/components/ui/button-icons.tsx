import { isValidElement, type ReactNode } from 'react';
import {
  ActivateIcon, ArchiveIcon, ArrowLeftIcon, AssignIcon, CheckIcon, CopyIcon, DownloadIcon, EditIcon, HistoryIcon, KeyIcon, LockIcon,
  MailIcon, OpenIcon, PlusIcon, PublishIcon, RefreshIcon, RestoreIcon, SaveIcon, SearchIcon, SendIcon, TrashIcon, UnpublishIcon, UploadIcon, XIcon,
} from './IconButton';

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

/** Buttons that always stay text: signing in and out, passwords entered in a form, wizard steps. */
const STAYS_TEXT = /^\s*(sign ?(in|out)|log ?(in|out)|continue\b|next\b|change password|keep this password|create (an? )?admin account|create account)/i;

/** First match wins. The words are those of the buttons in this app (busy labels such as "Saving…" match their action). */
const RULES: [RegExp, () => ReactNode][] = [
  [/\b(delet|remov|discard)/, () => <TrashIcon />],
  [/^\s*back\b/, () => <ArrowLeftIcon />],
  [/\b(cancel|close|dismiss|clear)/, () => <XIcon />],
  [/\bunpublish/, () => <UnpublishIcon />],
  [/\bpublish/, () => <PublishIcon />],
  [/\b(restore|reopen|undo)/, () => <RestoreIcon />],
  [/\b(push to vendor|send back|request changes)/, () => <SendIcon />],
  [/^\s*(done|select all|copied|working|set(ting)?\b)/, () => <CheckIcon />],
  [/\b(approv|accept|confirm|apply|import now|ok\b)/, () => <CheckIcon />],
  [/^\s*generate/, () => <RefreshIcon />],
  [/^\s*preparing/, () => <DownloadIcon />],
  [/\b(choose|select|browse)\b.*\bfile/, () => <UploadIcon />],
  [/\be-?mail/, () => <MailIcon />],
  [/\b(submit|submitting|send|sending)/, () => <SendIcon />],
  [/\b(sav|updat)/, () => <SaveIcon />],
  [/\b(download|export)/, () => <DownloadIcon />],
  [/\b(import|upload|reading)/, () => <UploadIcon />],
  [/\b(add|new|creat|invite)/, () => <PlusIcon />],
  [/\b(edit|renam|details)/, () => <EditIcon />],
  [/\bassign/, () => <AssignIcon />],
  [/\b(archive|deactivate|suspend)/, () => <ArchiveIcon />],
  [/\bactivate/, () => <ActivateIcon />],
  [/\b(reset|forgot|password)/, () => <KeyIcon />],
  [/\b(refresh|reload|retry|try again|show overall)/, () => <RefreshIcon />],
  [/\bhistory/, () => <HistoryIcon />],
  [/\bfreeze/, () => <LockIcon closed />],
  [/\bcopy/, () => <CopyIcon />],
  [/\b(search|find)/, () => <SearchIcon />],
  [/\b(open|view|compare)/, () => <OpenIcon />],
];

/** The icon for a button with this label, or null when the button should keep its text. */
export function iconFor(label: string): ReactNode | null {
  const text = label.trim();
  if (!text || STAYS_TEXT.test(text)) return null;
  const lower = text.toLowerCase();
  for (const [re, icon] of RULES) if (re.test(lower)) return icon();
  return null;
}
