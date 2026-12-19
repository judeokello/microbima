import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

// Log warning on server side if environment variables are missing
if (typeof window === 'undefined' && (!supabaseUrl || !supabaseAnonKey)) {
  console.warn('⚠️ Missing Supabase environment variables on server side. Using fallback values.')
}

// For client-side, provide fallback values to prevent crashes
const safeSupabaseUrl = supabaseUrl ?? 'https://placeholder.supabase.co'
const safeSupabaseAnonKey = supabaseAnonKey ?? 'placeholder-key'

// Create a single Supabase client instance (ES modules act as singletons)
// To avoid "Multiple GoTrueClient instances" warnings, always import this instance
// instead of creating new clients with createClient()
export const supabase = createClient(safeSupabaseUrl, safeSupabaseAnonKey)

// Admin client for server-side operations (user creation, etc.)
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

// Only check service role key on server side
if (typeof window === 'undefined' && !supabaseServiceRoleKey) {
  console.warn('⚠️ SUPABASE_SERVICE_ROLE_KEY not found. Admin operations will not work.')
  console.warn('Environment variables:', {
    NEXT_PUBLIC_SUPABASE_URL: !!process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: !!process.env.SUPABASE_SERVICE_ROLE_KEY,
    NODE_ENV: process.env.NODE_ENV
  })
}

export const supabaseAdmin = supabaseServiceRoleKey ? createClient(safeSupabaseUrl, supabaseServiceRoleKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false
  }
}) : null

// Types for our application
export interface UserMetadata {
  roles: string[]  // ['brand_ambassador', 'registration_admin', 'customer_care']
  partnerId?: number
  displayName?: string
  phone?: string
  perRegistrationRateCents?: number
}

// Role checking utilities
export const ROLES = {
  BRAND_AMBASSADOR: 'brand_ambassador',
  REGISTRATION_ADMIN: 'registration_admin',
  SETUP_ADMIN: 'setup_admin',
  CUSTOMER_CARE: 'customer_care',
  CUSTOMER: 'customer',
  REQUISITION: 'requisition',
  CEO: 'ceo',
  FINANCE: 'finance',
} as const

export type UserRole = typeof ROLES[keyof typeof ROLES]

export function hasRole(userMetadata: UserMetadata | null, role: UserRole): boolean {
  if (!userMetadata?.roles) return false
  return userMetadata.roles.includes(role)
}

export function hasAnyRole(userMetadata: UserMetadata | null, roles: UserRole[]): boolean {
  if (!userMetadata?.roles) return false
  return roles.some(role => userMetadata.roles.includes(role))
}

export function hasAllRoles(userMetadata: UserMetadata | null, roles: UserRole[]): boolean {
  if (!userMetadata?.roles) return false
  return roles.every(role => userMetadata.roles.includes(role))
}

/** Customer self-service portal (Supabase user_metadata.roles includes `customer`). */
export function isCustomerRole(userMetadata: UserMetadata | null): boolean {
  return hasRole(userMetadata, ROLES.CUSTOMER as UserRole)
}

/** Staff roles that must complete TOTP before using the portal. */
export const STAFF_MFA_ROLES: UserRole[] = [
  ROLES.REGISTRATION_ADMIN,
  ROLES.SETUP_ADMIN,
  ROLES.CUSTOMER_CARE,
  ROLES.REQUISITION,
  ROLES.CEO,
  ROLES.FINANCE,
]

export function requiresStaffMfa(
  userMetadata: { roles?: string[] } | null | undefined,
): boolean {
  const roles = userMetadata?.roles ?? []
  return STAFF_MFA_ROLES.some((role) => roles.includes(role))
}

export interface BrandAmbassador {
  id: string
  partnerId: number
  userId: string
  displayName?: string
  phone?: string
  perRegistrationRateCents?: number
  isActive: boolean
  isStaff?: boolean
  createdAt: string
}

export interface Partner {
  id: number
  partnerName: string
  website?: string
  officeLocation?: string
  isActive: boolean
}
