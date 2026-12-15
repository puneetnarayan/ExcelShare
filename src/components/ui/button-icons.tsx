import type { ReactNode } from 'react';
import {
  ActivateIcon, ArchiveIcon, ArrowLeftIcon, AssignIcon, CheckIcon, CopyIcon, DownloadIcon, EditIcon, HistoryIcon, KeyIcon, LockIcon,
  MailIcon, OpenIcon, PlusIcon, PublishIcon, RefreshIcon, RestoreIcon, SaveIcon, SearchIcon, SendIcon, TrashIcon, UnpublishIcon, UploadIcon, XIcon,
} from './IconButton';
import { iconNameFor, textOf, type IconName } from './button-icon-names';

export { textOf };

const ICONS: Record<IconName, () => ReactNode> = {
  trash: () => <TrashIcon />, back: () => <ArrowLeftIcon />, x: () => <XIcon />, unpublish: () => <UnpublishIcon />, publish: () => <PublishIcon />,
  restore: () => <RestoreIcon />, send: () => <SendIcon />, check: () => <CheckIcon />, refresh: () => <RefreshIcon />, download: () => <DownloadIcon />,
  upload: () => <UploadIcon />, mail: () => <MailIcon />, save: () => <SaveIcon />, plus: () => <PlusIcon />, edit: () => <EditIcon />,
  assign: () => <AssignIcon />, archive: () => <ArchiveIcon />, activate: () => <ActivateIcon />, key: () => <KeyIcon />, history: () => <HistoryIcon />,
  lock: () => <LockIcon closed />, copy: () => <CopyIcon />, search: () => <SearchIcon />, open: () => <OpenIcon />,
};

/** The icon for a button with this label, or null when the button should keep its text. */
export function iconFor(label: string): ReactNode | null {
  const name = iconNameFor(label);
  return name ? ICONS[name]() : null;
}
