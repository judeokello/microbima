import { requiresStaffMfa } from '@/lib/supabase'

describe('requiresStaffMfa', () => {
  it('requires MFA for staff roles', () => {
    expect(requiresStaffMfa({ roles: ['customer_care'] })).toBe(true)
    expect(requiresStaffMfa({ roles: ['brand_ambassador', 'finance'] })).toBe(true)
  })

  it('does not require MFA for agents or members', () => {
    expect(requiresStaffMfa({ roles: ['brand_ambassador'] })).toBe(false)
    expect(requiresStaffMfa({ roles: ['customer'] })).toBe(false)
    expect(requiresStaffMfa(null)).toBe(false)
  })
})
