import { deleteForever, openTrashEntry, restoreEntryAs } from '../lib/actions.js';
import { isDir, type Entry } from '../lib/entries.js';
import { t } from '../lib/strings.js';
import { useBrowserStore } from '../store/browserStore.js';
import type { MenuItem } from '../ui/ContextMenu.js';

export function trashMenu(selected: Entry[]): MenuItem[] {
  const only = selected.length === 1 ? selected[0] : undefined;
  const items: MenuItem[] = [];
  if (only && isDir(only)) {
    items.push({ label: t.open, icon: 'folder', onClick: () => void openTrashEntry(only) });
  }
  items.push({
    label: t.restore,
    icon: 'restore',
    onClick: () => void useBrowserStore.getState().restoreEntries(selected.map(e => e.path)),
  });
  if (only) {
    items.push({
      label: t.restoreAs,
      icon: 'restore',
      onClick: () => void restoreEntryAs(only),
    });
  }
  return [
    ...items,
    'sep',
    {
      label: t.deleteForever,
      icon: 'trash',
      danger: true,
      onClick: () => void deleteForever(selected),
    },
  ];
}
