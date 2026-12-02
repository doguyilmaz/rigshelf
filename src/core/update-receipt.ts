import type { UpdateReceipt } from '../api/schemas';

/** Old receipts identify a target by path; newer ones can share one directory across clients. */
export function updatedFolderCount(receipt: UpdateReceipt): number {
  const folders = new Set<string>();
  for (const item of receipt.items)
    if (item.entryBefore !== item.entryAfter) folders.add(item.directoryIdentity ?? item.path);
  return folders.size;
}
