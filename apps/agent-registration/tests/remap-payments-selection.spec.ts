import {
  isRemapPageFullySelected,
  toggleRemapPageSelection,
  toggleRemapPaymentId,
} from '@/lib/remap-payments-selection';

describe('remap payments selection across pages', () => {
  it('keeps checked ids when toggling a payment on another page', () => {
    const afterPage1 = toggleRemapPaymentId(new Set(), 'page1-a', true);
    const afterPage2 = toggleRemapPaymentId(afterPage1, 'page2-a', true);

    expect([...afterPage2].sort()).toEqual(['page1-a', 'page2-a']);
  });

  it('select-all applies only to the current page', () => {
    const selected = new Set(['page1-a']);
    const page2Ids = ['page2-a', 'page2-b'];

    const afterSelectAll = toggleRemapPageSelection(selected, page2Ids, true);
    expect([...afterSelectAll].sort()).toEqual(['page1-a', 'page2-a', 'page2-b']);
    expect(isRemapPageFullySelected(afterSelectAll, page2Ids)).toBe(true);
    expect(isRemapPageFullySelected(afterSelectAll, ['page1-a', 'page1-b'])).toBe(false);

    const afterClearPage = toggleRemapPageSelection(afterSelectAll, page2Ids, false);
    expect([...afterClearPage]).toEqual(['page1-a']);
  });
});
