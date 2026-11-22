/**
 * True only for a receipt that checked out clean: marked complete, every counted item matches what was registered,
 * nothing missing and no reason written. A receipt with any gap, unknown count or explanation is not plain, so a long
 * list of receipts (the History trail) can fold the clean ones to one line and leave everything else open.
 */
export function receiptIsPlain(receipt) {
  if (!receipt || receipt.status !== 'complete' || receipt.reason) return false
  const totalsDiffer = typeof receipt.registered_total_pages === 'number' && typeof receipt.total_pages === 'number' && receipt.registered_total_pages !== receipt.total_pages
  if (totalsDiffer) return false
  return !(Array.isArray(receipt.items) ? receipt.items : []).some((item) => {
    const received = typeof item.pages === 'number'
    const registered = typeof item.registered_pages === 'number'
    return !received || (registered && item.pages !== item.registered_pages) || (item.required && item.pages === 0)
  })
}
