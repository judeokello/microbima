/** Keep remap checkbox ids in a Set so Next/Previous can preserve selections. */
export function toggleRemapPaymentId(
  selectedIds: Set<string>,
  id: string,
  checked: boolean
): Set<string> {
  const next = new Set(selectedIds);
  if (checked) next.add(id);
  else next.delete(id);
  return next;
}

/** Select-all / clear applies only to the ids on the current page. */
export function toggleRemapPageSelection(
  selectedIds: Set<string>,
  pageIds: string[],
  checked: boolean
): Set<string> {
  const next = new Set(selectedIds);
  for (const id of pageIds) {
    if (checked) next.add(id);
    else next.delete(id);
  }
  return next;
}

export function isRemapPageFullySelected(selectedIds: Set<string>, pageIds: string[]): boolean {
  return pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
}
