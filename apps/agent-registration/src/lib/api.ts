import { supabase, ROLES } from './supabase'

// Re-export constants for convenience
export { ROLES }

// Define types directly to avoid import issues
export interface UserMetadata {
  roles: string[]  // ['brand_ambassador', 'registration_admin', 'customer_care']
  partnerId?: number
  displayName?: string
  phone?: string
  perRegistrationRateCents?: number
}

export interface BrandAmbassador {
  id: string
  partnerId: number
  userId: string
  displayName?: string
  phoneNumber?: string
  email?: string | null
  perRegistrationRateCents?: number
  isActive: boolean
  isStaff: boolean
  /** True when this BA is the system root (bootstrap) user — status cannot be deactivated */
  isBootstrapUser?: boolean
  createdAt: string
  updatedAt?: string
  lastSignInAt?: string | null
  isOnline?: boolean
  mfaEnrolled?: boolean
  customersRegistered?: number
  partner?: {
    id: number
    partnerName: string
    isActive: boolean
  }
}

export interface BrandAmbassadorLoginHistoryItem {
  id: string
  action: string
  createdAt: string
  ipAddress?: string | null
}

export interface BrandAmbassadorLoginHistoryResponse {
  items: BrandAmbassadorLoginHistoryItem[]
  pagination: {
    page: number
    limit: number
    total: number
    totalPages: number
  }
}

export interface Partner {
  id: number
  partnerName: string
  website?: string
  officeLocation?: string
  isActive: boolean
}

export interface CreateBARequest {
  email: string
  password: string
  firstName: string
  lastName: string
  phone?: string
  partnerId: number
  perRegistrationRateShillings: number  // Rate in shillings (KES)
  roles: string[]  // ['brand_ambassador'] or ['brand_ambassador', 'registration_admin']
  isStaff?: boolean
}

export interface CreateBAResponse {
  success: boolean
  userId?: string
  baId?: string
  error?: string
}

export async function createBrandAmbassador(data: CreateBARequest): Promise<CreateBAResponse> {
  try {
    // Get current user session for createdBy
    const { data: { session } } = await supabase.auth.getSession()
    const currentUserId = session?.user?.id

    // Prepare data for backend API (backend will handle user creation)
    // Convert shillings to cents for backend
    const perRegistrationRateCents = Math.round(data.perRegistrationRateShillings * 100)

    const baData = {
      email: data.email,
      password: data.password,
      firstName: data.firstName,
      lastName: data.lastName,
      displayName: `${data.firstName} ${data.lastName}`.trim(),
      roles: data.roles,
      phoneNumber: data.phone,
      perRegistrationRateCents: perRegistrationRateCents,
      isActive: true,
      isStaff: data.isStaff === true,
      createdBy: currentUserId
    }

    // Get admin token for API call
    const token = await getSupabaseToken()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/partner-management/partners/${data.partnerId}/brand-ambassadors`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `ba-create-${Date.now()}`
        },
        body: JSON.stringify(baData)
      }
    )

    if (!response.ok) {
      try {
        const errorData = await response.json();
        const errorMessage = errorData.error?.details?.message ?? errorData.error?.message ?? `Failed to create BA record: ${response.statusText}`;
        throw new Error(errorMessage);
      } catch {
        throw new Error(`Failed to create BA record: ${response.statusText}`);
      }
    }

    const result = await response.json();
    return {
      success: true,
      userId: result.userId,
      baId: result.id
    };

  } catch (error) {
    console.error('Error creating brand ambassador:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error occurred'
    }
  }
}

export async function getBrandAmbassadors(): Promise<BrandAmbassador[]> {
  const token = await getSupabaseToken()

  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/partner-management/brand-ambassadors?limit=100`,
    {
      headers: {
        'Authorization': `Bearer ${token}`,
        'x-correlation-id': `ba-list-${Date.now()}`,
      },
    },
  )

  if (!response.ok) {
    let errorMessage = `Failed to fetch brand ambassadors: ${response.statusText}`
    try {
      const errorData = await response.json()
      errorMessage =
        errorData.error?.details?.message ??
        errorData.error?.message ??
        errorMessage
    } catch {
      // keep statusText fallback when body is not JSON
    }
    throw new Error(errorMessage)
  }

  const data = await response.json()
  return data.brandAmbassadors ?? []
}

export interface SessionIdleConfig {
  idleTimeoutMinutes: number
  warningMinutes: number
}

export async function getSessionIdleConfig(): Promise<SessionIdleConfig> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/session-config`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `session-config-${Date.now()}`,
      },
    },
  )

  if (!response.ok) {
    return { idleTimeoutMinutes: 20, warningMinutes: 10 }
  }

  const body = (await response.json()) as {
    data?: { idleTimeoutMinutes?: number; warningMinutes?: number }
  }

  return {
    idleTimeoutMinutes: Math.max(1, body.data?.idleTimeoutMinutes ?? 20),
    warningMinutes: Math.max(1, body.data?.warningMinutes ?? 10),
  }
}

export async function getBrandAmbassadorLoginHistory(
  baId: string,
  page: number = 1,
  limit: number = 20,
): Promise<BrandAmbassadorLoginHistoryResponse> {
  const token = await getSupabaseToken()

  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/partner-management/brand-ambassadors/${baId}/login-history?page=${page}&limit=${limit}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `ba-login-history-${Date.now()}`,
      },
    },
  )

  if (!response.ok) {
    try {
      const errorData = await response.json()
      const errorMessage =
        errorData.error?.details?.message ??
        errorData.error?.message ??
        `Failed to fetch login history: ${response.statusText}`
      throw new Error(errorMessage)
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Failed to fetch')) {
        throw err
      }
      throw new Error(`Failed to fetch login history: ${response.statusText}`)
    }
  }

  return (await response.json()) as BrandAmbassadorLoginHistoryResponse
}

export async function getPartners(): Promise<Partner[]> {
  try {
    const token = await getSupabaseToken()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/partner-management/partners?limit=100`,
      {
        headers: {
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `partners-list-${Date.now()}`
        }
      }
    )

    if (!response.ok) {
      try {
        const errorData = await response.json();
        const errorMessage = errorData.error?.details?.message ?? errorData.error?.message ?? `Failed to fetch partners: ${response.statusText}`;
        throw new Error(errorMessage);
      } catch {
        throw new Error(`Failed to fetch partners: ${response.statusText}`);
      }
    }
    const data = await response.json();
    // Response structure: { status, message, data: { partners: [...], pagination: {...} } }
    return data.data?.partners ?? [];
  } catch (error) {
    console.error('Error fetching partners:', error)
    // Return empty array on error to prevent UI breaking
    return []
  }
}

export interface UpdateBARequest {
  partnerId?: number
  phoneNumber?: string
  perRegistrationRateShillings?: number  // Rate in shillings (KES)
  isActive?: boolean
  isStaff?: boolean
  roles?: string[]
}

export async function updateBrandAmbassador(id: string, data: UpdateBARequest): Promise<boolean> {
  try {
    const token = await getSupabaseToken()

    // Convert shillings to cents if rate is provided
    const updateData: {
      partnerId?: number
      phoneNumber?: string | null
      perRegistrationRateCents?: number
      isActive?: boolean
      isStaff?: boolean
      roles?: string[]
    } = {}
    if (data.partnerId !== undefined) {
      updateData.partnerId = data.partnerId
    }
    if (data.phoneNumber !== undefined) {
      updateData.phoneNumber = data.phoneNumber || null
    }
    if (data.perRegistrationRateShillings !== undefined) {
      updateData.perRegistrationRateCents = Math.round(data.perRegistrationRateShillings * 100)
    }
    if (data.isActive !== undefined) {
      updateData.isActive = data.isActive
    }
    if (data.isStaff !== undefined) {
      updateData.isStaff = data.isStaff
    }
    if (data.roles !== undefined) {
      updateData.roles = data.roles
    }

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/partner-management/brand-ambassadors/${id}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `ba-update-${Date.now()}`
        },
        body: JSON.stringify(updateData)
      }
    )

    if (!response.ok) {
      let errorMessage = `Failed to update BA: ${response.statusText}`
      try {
        const errorData = await response.json() as {
          error?: {
            message?: string
            details?: { message?: string } | Record<string, string>
          }
        }
        const details = errorData.error?.details
        if (details && typeof details === 'object' && !('message' in details)) {
          const fieldErrors = Object.values(details).filter(Boolean)
          if (fieldErrors.length > 0) {
            errorMessage = fieldErrors.join('; ')
          } else if (errorData.error?.message) {
            errorMessage = errorData.error.message
          }
        } else {
          errorMessage =
            (details && typeof details === 'object' && 'message' in details
              ? details.message
              : undefined) ??
            errorData.error?.message ??
            errorMessage
        }
      } catch {
        // Keep statusText fallback when body is not JSON
      }
      throw new Error(errorMessage)
    }

    return true
  } catch (error) {
    console.error('Error updating brand ambassador:', error)
    throw error
  }
}

export async function getIsBootstrapUser(): Promise<boolean> {
  try {
    const token = await getSupabaseToken()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/partner-management/auth/is-bootstrap`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          'x-correlation-id': `is-bootstrap-${Date.now()}`,
        },
      }
    )

    if (!response.ok) {
      return false
    }

    const data = await response.json()
    return Boolean(data.isBootstrap)
  } catch (error) {
    console.error('Error checking bootstrap status:', error)
    return false
  }
}

export async function getBrandAmbassadorRoles(id: string): Promise<string[]> {
  try {
    const token = await getSupabaseToken()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/partner-management/brand-ambassadors/${id}/roles`,
      {
        headers: {
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `ba-roles-${Date.now()}`
        }
      }
    )

    if (!response.ok) {
      let errorMessage = `Failed to fetch roles: ${response.statusText}`
      try {
        const errorData = await response.json() as {
          error?: {
            message?: string
            details?: { message?: string } | Record<string, string>
          }
        }
        errorMessage =
          errorData.error?.message ??
          (errorData.error?.details &&
          typeof errorData.error.details === 'object' &&
          'message' in errorData.error.details
            ? errorData.error.details.message
            : undefined) ??
          errorMessage
      } catch {
        // Keep statusText fallback when body is not JSON
      }
      throw new Error(errorMessage)
    }

    const data = await response.json() as { roles?: string[] }
    return Array.isArray(data.roles) ? data.roles : []
  } catch (error) {
    console.error('Error fetching brand ambassador roles:', error)
    throw error
  }
}

export async function checkBrandAmbassadorActiveStatus(userId: string): Promise<{ isActive: boolean; exists: boolean; isStaff: boolean }> {
  try {
    const token = await getSupabaseToken()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/partner-management/brand-ambassadors/check-status/${userId}`,
      {
        headers: {
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `ba-status-check-${Date.now()}`
        }
      }
    )

    if (!response.ok) {
      // If 404 or 401, treat as inactive
      if (response.status === 404 || response.status === 401) {
        return { isActive: false, exists: false, isStaff: false }
      }

      try {
        const errorData = await response.json()
        const errorMessage = errorData.error?.details?.message ?? errorData.error?.message ?? `Failed to check status: ${response.statusText}`
        throw new Error(errorMessage)
      } catch {
        throw new Error(`Failed to check status: ${response.statusText}`)
      }
    }

    const data = await response.json()
    return { isActive: data.isActive ?? false, exists: data.exists ?? false, isStaff: data.isStaff === true }
  } catch (error) {
    console.error('Error checking brand ambassador status:', error)
    // Re-throw to let the hook handle it
    throw error
  }
}

export async function resetBrandAmbassadorMfa(id: string): Promise<boolean> {
  const token = await getSupabaseToken()

  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/partner-management/brand-ambassadors/${id}/mfa/reset`,
    {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'x-correlation-id': `ba-mfa-reset-${Date.now()}`
      }
    }
  )

  if (!response.ok) {
    let errorMessage = `Failed to reset authenticator: ${response.statusText}`
    try {
      const errorData = await response.json()
      errorMessage = errorData.error?.details?.message ?? errorData.error?.message ?? errorMessage
    } catch {
      // keep statusText fallback when body is not JSON
    }
    throw new Error(errorMessage)
  }

  return true
}

export async function updateBrandAmbassadorPassword(id: string, password: string): Promise<boolean> {
  try {
    const token = await getSupabaseToken()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/partner-management/brand-ambassadors/${id}/password`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `ba-password-update-${Date.now()}`
        },
        body: JSON.stringify({ password })
      }
    )

    if (!response.ok) {
      try {
        const errorData = await response.json()
        const errorMessage = errorData.error?.details?.message ?? errorData.error?.message ?? `Failed to update password: ${response.statusText}`
        throw new Error(errorMessage)
      } catch {
        throw new Error(`Failed to update password: ${response.statusText}`)
      }
    }

    return true
  } catch (error) {
    console.error('Error updating brand ambassador password:', error)
    throw error
  }
}

export async function deactivateBrandAmbassador(id: string): Promise<boolean> {
  try {
    // TODO: Call your NestJS API to deactivate brand ambassador
    console.log('Deactivating BA:', id)
    return true
  } catch (error) {
    console.error('Error deactivating brand ambassador:', error)
    return false
  }
}

// Customer Registration API Types and Functions
export interface CustomerRegistrationRequest {
  principalMember: {
    firstName: string
    lastName: string
    middleName?: string
    dateOfBirth: string
    gender: string
    email?: string
    phoneNumber?: string
    idType: string
    idNumber: string
    partnerCustomerId: string
  }
  product: {
    productId: string
    planId: string
  }
  packageSchemeId: number // Required: Package scheme ID for customer assignment
  spouses?: Array<{
    firstName: string
    lastName: string
    middleName?: string
    dateOfBirth?: string
    gender: string
    phoneNumber?: string
    idType?: string
    idNumber?: string
  }>
  children?: Array<{
    firstName: string
    lastName: string
    middleName?: string
    dateOfBirth?: string
    gender: string
    idType?: string
    idNumber?: string
    verificationRequired?: boolean
  }>
  parents?: Array<{
    firstName: string
    lastName: string
    middleName?: string
    dateOfBirth: string
    gender: string
    idType: string
    idNumber: string
    relationship: 'MOTHER' | 'FATHER' | 'MOTHER_IN_LAW' | 'FATHER_IN_LAW'
  }>
  beneficiaries?: Array<{
    firstName: string
    lastName: string
    middleName?: string
    dateOfBirth: string
    gender: string
    idType: string
    idNumber: string
    phoneNumber?: string
    email?: string
    relationship: string
    customRelationship?: string
  }>
}

export interface CustomerRegistrationResponse {
  success: boolean
  customerId?: string
  error?: string
}

export interface AgentRegistrationRequest {
  customerId: string
  baId: string
  partnerId?: string // Optional - will be derived from BA record if not provided
  registrationStatus?: string
}

export interface AgentRegistrationResponse {
  success: boolean
  registrationId?: string
  error?: string
}

export async function createCustomer(data: CustomerRegistrationRequest): Promise<CustomerRegistrationResponse> {
  try {
    // Get Supabase session token for internal API
    const { data: session } = await supabase.auth.getSession();
    const token = session.session?.access_token;

    if (!token) {
      throw new Error('No Supabase session token found');
    }

    const response = await fetch(`${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
        'x-correlation-id': `req-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
      },
      body: JSON.stringify({
        correlationId: `req-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        ...data
      })
    })

    if (!response.ok) {
      const errorData = await response.json()

      // Detailed validation errors: show messages only (no "Validation failed" / field keys — page title is "Registration Failed")
      if (errorData.error?.details && typeof errorData.error.details === 'object') {
        const messages = Object.values(errorData.error.details as Record<string, string>).map(String)
        throw new Error(messages.join('\n'))
      }

      throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`)
    }

    const result = await response.json()
    return {
      success: true,
      customerId: result.data.principalId
    }
  } catch (error) {
    console.error('Error creating customer:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error occurred'
    }
  }
}

export async function createAgentRegistration(data: AgentRegistrationRequest): Promise<AgentRegistrationResponse> {
  try {
    console.log('🔍 DEBUG: createAgentRegistration called with:', data);
    console.log('🔍 DEBUG: API URL:', `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/agent-registrations`);

    const token = await getSupabaseToken();
    console.log('🔍 DEBUG: Supabase token obtained:', token ? 'YES' : 'NO');

    const response = await fetch(`${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/agent-registrations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
        'x-correlation-id': `req-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
      },
      body: JSON.stringify(data)
    })

    console.log('🔍 DEBUG: Response status:', response.status);
    console.log('🔍 DEBUG: Response ok:', response.ok);

    if (!response.ok) {
      const errorData = await response.json()
      console.error('❌ API Error Response:', errorData);
      throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`)
    }

    const result = await response.json()
    console.log('✅ API Success Response:', result);
    return {
      success: true,
      registrationId: result.id
    }
  } catch (error) {
    console.error('❌ Error creating agent registration:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error occurred'
    }
  }
}

// Beneficiary API Types and Functions
export interface BeneficiaryData {
  firstName: string
  lastName: string
  middleName?: string
  dateOfBirth?: string
  gender: string
  email?: string
  phoneNumber?: string
  idType?: string
  idNumber?: string
  relationship: string
  relationshipDescription?: string
  percentage: number
}

export interface AddBeneficiariesRequest {
  correlationId: string
  beneficiaries: BeneficiaryData[]
}

export interface AddBeneficiariesResponse {
  success: boolean
  beneficiaryIds?: string[]
  error?: string
}

export interface CreateMissingRequirementRequest {
  registrationId: string
  customerId: string
  partnerId: string
  entityKind: string
  entityId?: string
  fieldPath: string
  status?: string
}

export interface CreateMissingRequirementResponse {
  success: boolean
  missingRequirementId?: string
  error?: string
}

export async function addBeneficiaries(customerId: string, beneficiaries: BeneficiaryData[]): Promise<AddBeneficiariesResponse> {
  try {
    // Get Supabase session token for internal API
    const { data: session } = await supabase.auth.getSession();
    const token = session.session?.access_token;

    if (!token) {
      throw new Error('No Supabase session token found');
    }

    const response = await fetch(`${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/${customerId}/beneficiaries`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
        'x-correlation-id': `req-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
      },
      body: JSON.stringify({
        correlationId: `req-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        beneficiaries
      })
    })

    if (!response.ok) {
      const errorData = await response.json()
      throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`)
    }

    const result = await response.json()
    return {
      success: true,
      beneficiaryIds: result.data?.beneficiaries?.addedBeneficiaries?.map((b: { beneficiaryId: string }) => b.beneficiaryId) ?? []
    }
  } catch (error) {
    console.error('Error adding beneficiaries:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error occurred'
    }
  }
}

export interface SpouseData {
  firstName: string
  lastName: string
  middleName?: string
  dateOfBirth?: string
  gender: string
  email?: string
  phoneNumber?: string
  // Identification details are optional (backend validates only when provided)
  idType?: string
  idNumber?: string
}

export interface ChildData {
  firstName: string
  lastName: string
  middleName?: string
  dateOfBirth?: string
  gender: string
  idType?: string
  idNumber?: string
  // verificationRequired is calculated automatically by the backend based on child's age
}

export interface AddDependantsRequest {
  correlationId: string
  children?: ChildData[]
  spouses?: SpouseData[]
}

export interface AddDependantsResponse {
  success: boolean
  error?: string
}

export async function addDependants(customerId: string, request: AddDependantsRequest): Promise<AddDependantsResponse> {
  try {
    // Get Supabase session token for internal API
    const { data: session } = await supabase.auth.getSession();
    const token = session.session?.access_token;

    if (!token) {
      throw new Error('No Supabase session token found');
    }

    const response = await fetch(`${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/${customerId}/dependants`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
        'x-correlation-id': `req-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
      },
      body: JSON.stringify(request)
    })

    if (!response.ok) {
      const errorData = await response.json()
      throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`)
    }

    return {
      success: true,
    }
  } catch (error) {
    console.error('Error adding dependants:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error occurred'
    }
  }
}

export async function createMissingRequirement(data: CreateMissingRequirementRequest): Promise<CreateMissingRequirementResponse> {
  try {
    const response = await fetch(`${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/agent-registrations/missing-requirements`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${await getSupabaseToken()}`,
        'x-correlation-id': `req-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
      },
      body: JSON.stringify(data)
    })

    if (!response.ok) {
      const errorData = await response.json()
      throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`)
    }

    const result = await response.json()
    return {
      success: true,
      missingRequirementId: result.id
    }
  } catch (error) {
    console.error('Error creating missing requirement:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error occurred'
    }
  }
}

// Customer Search API Types and Functions
export interface CustomerSearchResult {
  id: string
  fullName: string
  idType: string
  idNumber: string
  phoneNumber: string
  email?: string
  numberOfSpouses: number
  numberOfChildren: number
  nokAdded: boolean
}

export interface CustomerSearchPagination {
  page: number
  pageSize: number
  totalItems: number
  totalPages: number
  hasNextPage: boolean
  hasPreviousPage: boolean
}

export interface CustomerSearchResponse {
  data: CustomerSearchResult[]
  pagination: CustomerSearchPagination
}

export interface ChartDataPoint {
  date: string
  count: number
}

export interface RegistrationsChartResponse {
  data: ChartDataPoint[]
  total: number
  period: string
}

export async function searchCustomers(
  name?: string,
  idNumber?: string,
  phoneNumber?: string,
  email?: string,
  memberNumber?: string,
  page: number = 1,
  pageSize: number = 20
): Promise<CustomerSearchResponse> {
  try {
    const token = await getSupabaseToken()

    // Build query params
    const params = new URLSearchParams()
    if (name) params.append('name', name)
    if (idNumber) params.append('idNumber', idNumber)
    if (phoneNumber) params.append('phoneNumber', phoneNumber)
    if (email) params.append('email', email)
    if (memberNumber) params.append('memberNumber', memberNumber)
    params.append('page', page.toString())
    params.append('pageSize', pageSize.toString())

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/search?${params.toString()}`,
      {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `search-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
        }
      }
    )

    if (!response.ok) {
      const errorData = await response.json()
      throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`)
    }

    return await response.json()
  } catch (error) {
    console.error('Error searching customers:', error)
    throw error
  }
}

export async function getMyRegistrationsChart(
  period: '7d' | '30d' | '90d' = '30d'
): Promise<RegistrationsChartResponse> {
  try {
    const token = await getSupabaseToken()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/my-registrations-chart?period=${period}`,
      {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `chart-agent-${Date.now()}`
        }
      }
    )

    if (!response.ok) {
      throw new Error(`Failed to fetch chart data: ${response.statusText}`)
    }

    return await response.json()
  } catch (error) {
    console.error('Error fetching agent chart data:', error)
    throw error
  }
}

export async function getAllRegistrationsChart(
  period: '7d' | '30d' | '90d' = '30d'
): Promise<RegistrationsChartResponse> {
  try {
    const token = await getSupabaseToken()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/all-registrations-chart?period=${period}`,
      {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `chart-admin-${Date.now()}`
        }
      }
    )

    if (!response.ok) {
      throw new Error(`Failed to fetch chart data: ${response.statusText}`)
    }

    return await response.json()
  } catch (error) {
    console.error('Error fetching admin chart data:', error)
    throw error
  }
}

// Customer Detail API Types and Functions
export interface CustomerDetailData {
  customer: {
    id: string
    firstName: string
    middleName?: string
    lastName: string
    dateOfBirth: string
    email?: string
    phoneNumber?: string
    gender?: string
    idType: string
    idNumber: string
    partnerCustomerId: string
    createdAt: string
    createdBy?: string
    createdByDisplayName?: string
    memberNumber?: string | null
    memberNumberCreatedAt?: string | null
    status?: string
  }
  beneficiaries: Array<{
    id: string
    firstName: string
    middleName?: string
    lastName: string
    dateOfBirth?: string
    phoneNumber?: string
    idType?: string | null
    idNumber: string
    deletedAt?: string | null
    deletedBy?: string | null
    deletedByDisplayName?: string | null
  }>
  dependants: Array<{
    id: string
    firstName: string
    middleName?: string
    lastName: string
    dateOfBirth?: string
    phoneNumber?: string
    idType?: string
    idNumber?: string
    relationship: string
    verificationRequired?: boolean
    memberNumber?: string | null
    memberNumberCreatedAt?: string | null
    deletedAt?: string | null
    deletedBy?: string | null
    deletedByDisplayName?: string | null
  }>
  parents: Array<{
    id: string
    firstName: string
    middleName?: string
    lastName: string
    dateOfBirth?: string
    gender?: string
    idType?: string
    idNumber?: string
    relationship: 'MOTHER' | 'FATHER' | 'MOTHER_IN_LAW' | 'FATHER_IN_LAW'
    deletedAt?: string | null
    deletedBy?: string | null
    deletedByDisplayName?: string | null
  }>
  parentsSupported: boolean
  policies: Array<{
    id: string
    policyNumber: string
    packageName: string
    planName?: string
    packageId?: number
    status: string
  }>
}

export interface CustomerDetailResponse {
  status: number
  correlationId: string
  message: string
  data: CustomerDetailData
}

export interface PolicyOption {
  id: string
  displayText: string
  packageName: string
  planName?: string
  status?: string
  policyNumber?: string | null
  startDate?: string | null
  endDate?: string | null
  deactivatedAt?: string | null
}

export interface CustomerPoliciesResponse {
  status: number
  correlationId: string
  message: string
  data: PolicyOption[]
}

/** Rich policy list item for Products tab */
export interface CustomerPolicyListItem {
  id: string
  productName: string
  packageName: string
  planName?: string | null
  schemeName: string
  underwriterName?: string | null
  status: string
  totalPremium: string
  installment: string
  installmentsPaid: number
  installmentsPaidApproximate?: boolean
  missedPayments: number
  missedPaymentsApproximate?: boolean
  paymentsMadeCount?: number
  expectedInstallmentCount?: number | null
}

export interface CustomerPolicyListResponse {
  status: number
  correlationId: string
  message: string
  data: CustomerPolicyListItem[]
}

export interface MissedPaymentsAmountSide {
  amountMissed: string
  excessAmount: string | null
}

export interface MissedPaymentsAmount {
  allTime: MissedPaymentsAmountSide
  filtered: MissedPaymentsAmountSide | null
}

/** Policy detail for product detail page */
export interface CustomerPolicyDetail {
  id: string
  policyNumber: string | null
  status: string
  staffNumber?: string | null
  packageId: number
  packageSchemeId: number | null
  /** From linked scheme (prepaid vs postpaid) */
  schemeBillingMode: 'prepaid' | 'postpaid'
  product: {
    underwriterName: string | null
    packageName: string
    planName: string | null
    schemeName: string
    productName: string
    packageSlug: string | null
  }
  enrollment: {
    startDate: string | null
    endDate: string | null
    frequency: string
    paymentCadence: number
    expectedInstallmentCount: number | null
    nominalPaymentPeriodEndDate: string | null
  }
  totalPremium: string
  installmentAmount: string
  totalPaidToDate: string
  installmentsPaid: number
  installmentsPaidApproximate?: boolean
  missedPayments: number
  missedPaymentsApproximate?: boolean
  paymentsMadeCount?: number
  missedPaymentsAmount: MissedPaymentsAmount
  beneficiary?: {
    id: string
    firstName: string
    middleName: string | null
    lastName: string
    relationship: string
    percentage: number
  } | null
}

export interface CustomerPolicyDetailResponse {
  status: number
  correlationId: string
  message: string
  data: CustomerPolicyDetail
}

export interface PaymentFilter {
  policyId?: string
  fromDate?: string
  toDate?: string
}

export interface Payment {
  id: number
  paymentType: string
  transactionReference: string
  accountNumber?: string
  expectedPaymentDate: string
  actualPaymentDate?: string
  amount: number
  paymentStatus?: string
  policy?: {
    id: string
    policyNumber: string | null
    status: string
    displayText: string
  }
}

export interface CustomerPaymentsResponse {
  status: number
  correlationId: string
  message: string
  data: Payment[]
}

export interface UpdateCustomerData {
  firstName?: string
  middleName?: string
  lastName?: string
  dateOfBirth?: string
  email?: string
  phoneNumber?: string
  gender?: string
  idType?: string
  idNumber?: string
}

export interface UpdateDependantData {
  firstName?: string
  middleName?: string
  lastName?: string
  dateOfBirth?: string
  email?: string
  phoneNumber?: string
  gender?: string
  idType?: string
  idNumber?: string
}

export interface UpdateBeneficiaryData {
  firstName?: string
  middleName?: string
  lastName?: string
  dateOfBirth?: string
  email?: string
  phoneNumber?: string
  gender?: string
  idType?: string
  idNumber?: string
  relationship?: string
  relationshipDescription?: string
  percentage?: number
}

export interface PrincipalMemberDto {
  firstName: string
  middleName?: string
  lastName: string
  dateOfBirth: string
  email?: string
  phoneNumber?: string
  gender?: string
  idType: string
  idNumber: string
  partnerCustomerId: string
}

export interface MemberCardsApiResponse {
  memberCardsByPolicy: Array<{
    policyId: string;
    policyNumber: string | null;
    policyStatus?: string;
    packageId: number;
    packageName: string;
    cardTemplateName: string | null;
    schemeName: string;
    cardsAvailable: boolean;
    principal: {
      schemeName: string;
      principalMemberName: string;
      insuredMemberName: string;
      memberNumber: string | null;
      dateOfBirth: string;
      datePrinted: string;
      memberRole?: 'PRINCIPAL' | 'SPOUSE' | 'CHILD' | 'PARENT';
    };
    dependants: Array<{
      schemeName: string;
      principalMemberName: string;
      insuredMemberName: string;
      memberNumber: string | null;
      dateOfBirth: string;
      datePrinted: string;
      memberRole?: 'PRINCIPAL' | 'SPOUSE' | 'CHILD' | 'PARENT';
    }>;
    parents?: Array<{
      schemeName: string;
      principalMemberName: string;
      insuredMemberName: string;
      memberNumber: string | null;
      dateOfBirth: string;
      datePrinted: string;
      memberRole?: 'PRINCIPAL' | 'SPOUSE' | 'CHILD' | 'PARENT';
    }>;
  }>;
}

export async function getMemberCards(customerId: string): Promise<MemberCardsApiResponse> {
  const token = await getSupabaseToken();
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/${customerId}/member-cards`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `member-cards-${Date.now()}`,
      },
    }
  );
  if (!response.ok) {
    const errorData = await response.json();
    throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`);
  }
  return await response.json();
}

export async function getCustomerDetails(customerId: string): Promise<CustomerDetailResponse> {
  try {
    const token = await getSupabaseToken()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/${customerId}/details`,
      {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `customer-detail-${Date.now()}`
        }
      }
    )

    if (!response.ok) {
      const errorData = await response.json()
      throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`)
    }

    return await response.json()
  } catch (error) {
    console.error('Error fetching customer details:', error)
    throw error
  }
}

export type IdNumberEntityKind = 'CUSTOMER' | 'SPOUSE' | 'CHILD' | 'PARENT' | 'BENEFICIARY'
export type PiiRevealField = 'ID_NUMBER' | 'PHONE' | 'DATE_OF_BIRTH'

export async function revealPii(
  customerId: string,
  entityKind: IdNumberEntityKind,
  field: PiiRevealField,
  entityId?: string
): Promise<string> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/${customerId}/id-number/reveal`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `pii-reveal-${Date.now()}`,
      },
      body: JSON.stringify({
        entityKind,
        field,
        ...(entityKind === 'CUSTOMER' ? {} : { entityId }),
      }),
    }
  )
  if (!response.ok) {
    const errorData = await response.json()
    throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`)
  }
  const json = await response.json()
  const value = json.data?.value ?? json.data?.idNumber
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Value not returned')
  }
  return value
}

export async function revealIdNumber(
  customerId: string,
  entityKind: IdNumberEntityKind,
  entityId?: string
): Promise<string> {
  return revealPii(customerId, entityKind, 'ID_NUMBER', entityId)
}

export async function getCustomerPolicies(customerId: string): Promise<CustomerPoliciesResponse> {
  try {
    const token = await getSupabaseToken()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/${customerId}/policies`,
      {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `customer-policies-${Date.now()}`
        }
      }
    )

    if (!response.ok) {
      const errorData = await response.json()
      throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`)
    }

    return await response.json()
  } catch (error) {
    console.error('Error fetching customer policies:', error)
    throw error
  }
}

export async function getCustomerPoliciesList(customerId: string): Promise<CustomerPolicyListResponse> {
  try {
    const token = await getSupabaseToken()
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/${customerId}/policies/list`,
      {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `customer-policies-list-${Date.now()}`
        }
      }
    )
    if (!response.ok) {
      const errorData = await response.json()
      throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`)
    }
    return await response.json()
  } catch (error) {
    console.error('Error fetching customer policies list:', error)
    throw error
  }
}

export async function getCustomerPolicyDetail(
  customerId: string,
  policyId: string,
  filter?: Pick<PaymentFilter, 'fromDate' | 'toDate'>
): Promise<CustomerPolicyDetailResponse> {
  try {
    const token = await getSupabaseToken()
    const params = new URLSearchParams()
    if (filter?.fromDate) params.set('fromDate', filter.fromDate)
    if (filter?.toDate) params.set('toDate', filter.toDate)
    const query = params.toString()
    const url = `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/${customerId}/policies/${policyId}${query ? `?${query}` : ''}`
    const response = await fetch(url, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `customer-policy-detail-${Date.now()}`
        }
      }
    )
    if (!response.ok) {
      const errorData = await response.json()
      throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`)
    }
    return await response.json()
  } catch (error) {
    console.error('Error fetching customer policy detail:', error)
    throw error
  }
}

export async function updateCustomerPolicyScheme(
  customerId: string,
  policyId: string,
  packageSchemeId: number
): Promise<{ status: number; correlationId: string; message: string; data: { schemeName: string } }> {
  try {
    const token = await getSupabaseToken()
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/${customerId}/policies/${policyId}/scheme`,
      {
        method: 'PATCH',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
          'x-correlation-id': `customer-policy-scheme-${Date.now()}`
        },
        body: JSON.stringify({ packageSchemeId })
      }
    )
    if (!response.ok) {
      const errorData = await response.json()
      throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`)
    }
    return await response.json()
  } catch (error) {
    console.error('Error updating customer policy scheme:', error)
    throw error
  }
}

export interface CustomerDebugData {
  customer: Record<string, unknown>; // Raw customer record
  dependants?: Record<string, unknown>[]; // Raw dependant records
  policies?: Record<string, unknown>[]; // Raw policy records
  policyPayments?: Record<string, unknown>[]; // Raw policy payment records
  policyMemberPrincipals?: Record<string, unknown>[]; // Raw principal member records
  policyMemberDependants?: Record<string, unknown>[]; // Raw dependant member records
}

export interface CustomerDebugResponse {
  status: number
  correlationId: string
  message: string
  data: CustomerDebugData
}

export async function getCustomerDebugData(customerId: string): Promise<CustomerDebugResponse> {
  try {
    const token = await getSupabaseToken()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/${customerId}/debug`,
      {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `customer-debug-${Date.now()}`
        }
      }
    )

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}))
      throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`)
    }

    const data = await response.json()
    return {
      status: response.status,
      correlationId: response.headers.get('x-correlation-id') ?? `customer-debug-${Date.now()}`,
      message: 'Debug data retrieved successfully',
      data,
    }
  } catch (error) {
    console.error('Error fetching customer debug data:', error)
    throw error
  }
}

export async function getCustomerPayments(
  customerId: string,
  filters: PaymentFilter
): Promise<CustomerPaymentsResponse> {
  try {
    const token = await getSupabaseToken()

    // Build query params
    const params = new URLSearchParams()
    if (filters.policyId) params.append('policyId', filters.policyId)
    if (filters.fromDate) params.append('fromDate', filters.fromDate)
    if (filters.toDate) params.append('toDate', filters.toDate)

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/${customerId}/payments?${params.toString()}`,
      {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `customer-payments-${Date.now()}`
        }
      }
    )

    if (!response.ok) {
      const errorData = await response.json()
      throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`)
    }

    return await response.json()
  } catch (error) {
    console.error('Error fetching customer payments:', error)
    throw error
  }
}

function parseFilenameFromContentDisposition(header: string | null): string | undefined {
  if (!header) return undefined
  const m = /filename="([^"]+)"/.exec(header)
  return m?.[1]
}

export async function getPremiumStatement(
  customerId: string,
  policyId: string,
  filters: { fromDate?: string; toDate?: string }
): Promise<{ blob: Blob; filename?: string }> {
  try {
    const token = await getSupabaseToken()
    const params = new URLSearchParams()
    if (filters.fromDate) params.set('fromDate', filters.fromDate)
    if (filters.toDate) params.set('toDate', filters.toDate)
    const qs = params.toString()
    const url = `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/${customerId}/policies/${policyId}/premium-statement${qs ? `?${qs}` : ''}`
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`,
        'x-correlation-id': `premium-statement-${Date.now()}`
      }
    })
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}))
      throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`)
    }
    const filename = parseFilenameFromContentDisposition(response.headers.get('Content-Disposition'))
    const blob = await response.blob()
    return { blob, filename }
  } catch (error) {
    console.error('Error downloading premium statement:', error)
    throw error
  }
}

export async function updateCustomer(
  customerId: string,
  data: UpdateCustomerData
): Promise<PrincipalMemberDto> {
  try {
    const token = await getSupabaseToken()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/${customerId}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `update-customer-${Date.now()}`
        },
        body: JSON.stringify(data)
      }
    )

    if (!response.ok) {
      const errorData = await response.json()
      throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`)
    }

    return await response.json()
  } catch (error) {
    console.error('Error updating customer:', error)
    throw error
  }
}

export interface UpdatedDependant {
  id: string
  firstName: string
  middleName?: string
  lastName: string
  dateOfBirth?: string
  phoneNumber?: string
  idType?: string
  idNumber?: string
  relationship: string
}

export async function updateDependant(
  dependantId: string,
  data: UpdateDependantData
): Promise<UpdatedDependant> {
  try {
    const token = await getSupabaseToken()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/dependants/${dependantId}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `update-dependant-${Date.now()}`
        },
        body: JSON.stringify(data)
      }
    )

    if (!response.ok) {
      const errorData = await response.json()
      throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`)
    }

    return await response.json()
  } catch (error) {
    console.error('Error updating dependant:', error)
    throw error
  }
}

export interface UpdatedBeneficiary {
  id: string
  firstName: string
  middleName?: string
  lastName: string
  dateOfBirth?: string
  phoneNumber?: string
  idType: string
  idNumber: string
  relationship: string
}

export async function updateBeneficiary(
  customerId: string,
  beneficiaryId: string,
  data: UpdateBeneficiaryData
): Promise<UpdatedBeneficiary> {
  try {
    const token = await getSupabaseToken()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/${customerId}/beneficiaries/${beneficiaryId}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `update-beneficiary-${Date.now()}`
        },
        body: JSON.stringify(data)
      }
    )

    if (!response.ok) {
      const errorData = await response.json()
      throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`)
    }

    return await response.json()
  } catch (error) {
    console.error('Error updating beneficiary:', error)
    throw error
  }
}

export async function deleteDependant(dependantId: string): Promise<void> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/dependants/${dependantId}`,
    {
      method: 'DELETE',
      headers: {
        'Authorization': `Bearer ${token}`,
        'x-correlation-id': `delete-dependant-${Date.now()}`
      }
    }
  )
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}))
    throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`)
  }
}

export type ParentRelationship = 'MOTHER' | 'FATHER' | 'MOTHER_IN_LAW' | 'FATHER_IN_LAW'

export interface ParentData {
  firstName: string
  middleName?: string
  lastName: string
  dateOfBirth: string
  gender: string
  idType: string
  idNumber: string
  relationship: ParentRelationship
}

export interface UpdateParentData {
  firstName?: string
  middleName?: string
  lastName?: string
  dateOfBirth?: string
  gender?: string
  idType?: string
  idNumber?: string
  relationship?: ParentRelationship
}

function throwApiError(errorData: {
  error?: { message?: string; details?: Record<string, string> }
}, status: number, statusText: string): never {
  if (errorData.error?.details && typeof errorData.error.details === 'object') {
    const messages = Object.values(errorData.error.details).map(String)
    throw new Error(messages.join('\n'))
  }
  throw new Error(errorData.error?.message ?? `HTTP ${status}: ${statusText}`)
}

export async function addParents(
  customerId: string,
  parents: ParentData[]
): Promise<{ success: boolean; error?: string }> {
  try {
    const token = await getSupabaseToken()
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/${customerId}/parents`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'x-correlation-id': `add-parents-${Date.now()}`,
        },
        body: JSON.stringify({
          correlationId: `add-parents-${Date.now()}`,
          parents,
        }),
      }
    )
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}))
      throwApiError(errorData, response.status, response.statusText)
    }
    return { success: true }
  } catch (error) {
    console.error('Error adding parents:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to add parent',
    }
  }
}

export async function updateParent(
  parentId: string,
  data: UpdateParentData
): Promise<void> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/parents/${parentId}`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `update-parent-${Date.now()}`,
      },
      body: JSON.stringify(data),
    }
  )
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}))
    throwApiError(errorData, response.status, response.statusText)
  }
}

export async function deleteParent(parentId: string): Promise<void> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/parents/${parentId}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `delete-parent-${Date.now()}`,
      },
    }
  )
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}))
    throwApiError(errorData, response.status, response.statusText)
  }
}

export async function deleteBeneficiary(customerId: string, beneficiaryId: string): Promise<void> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/${customerId}/beneficiaries/${beneficiaryId}`,
    {
      method: 'DELETE',
      headers: {
        'Authorization': `Bearer ${token}`,
        'x-correlation-id': `delete-beneficiary-${Date.now()}`
      }
    }
  )
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}))
    throw new Error(errorData.error?.message ?? `HTTP ${response.status}: ${response.statusText}`)
  }
}

// Payment API Types and Functions (Mock Implementation)
export interface PaymentRequest {
  customerId: string
  registrationId: string
  phoneNumber: string
  amount: number
  currency: string
}

export interface PaymentResponse {
  success: boolean
  paymentId?: string
  transactionId?: string
  error?: string
}

export interface InitiateStkPushRequest {
  phoneNumber: string
  amount: number
  accountReference: string
  transactionDesc?: string
}

export interface InitiateStkPushResponse {
  id: string
  checkoutRequestID: string
  merchantRequestID: string
  status: string
  phoneNumber: string
  amount: number
  accountReference: string
  initiatedAt: string
  wsToken: string
}

export interface InternalConfigResponse {
  mpesaStkPushEnabled: boolean
}

/**
 * Fetch internal API runtime config (e.g. STK push enabled flag).
 * Used by payment page to decide whether to call initiateStkPush or show Paybill messaging.
 */
export async function getInternalConfig(): Promise<InternalConfigResponse> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/config`,
    {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`,
        'x-correlation-id': `config-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
      }
    }
  )
  if (!response.ok) {
    throw new Error(`Failed to fetch config: ${response.statusText}`)
  }
  return response.json()
}

/**
 * Initiate STK Push payment request
 */
export type OndemandStkMode = 'INSTALLMENTS' | 'CUSTOM'

export interface OndemandStkRequest {
  mode: OndemandStkMode
  installmentCount?: number
  customAmountKes?: number
  phoneNumber: string
}

/**
 * On-demand STK for an existing customer policy (placeholder payment + STK).
 */
export async function initiateCustomerOndemandStk(
  customerId: string,
  policyId: string,
  body: OndemandStkRequest
): Promise<InitiateStkPushResponse> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/${customerId}/policies/${policyId}/ondemand-stk`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `ondemand-stk-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
      },
      body: JSON.stringify(body),
    }
  )
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}))
    if (response.status === 503) {
      throw new Error(
        errorData.error?.message ?? 'M-Pesa STK push is currently unavailable. The customer can pay via Paybill if applicable.'
      )
    }
    throw new Error(errorData.error?.message ?? `Failed to initiate payment: ${response.statusText}`)
  }
  return response.json()
}

export async function initiateStkPush(data: InitiateStkPushRequest): Promise<InitiateStkPushResponse> {
  try {
    const token = await getSupabaseToken()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/mpesa/stk-push/initiate`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `stk-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
        },
        body: JSON.stringify(data)
      }
    )

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}))
      if (response.status === 503) {
        throw new Error(errorData.error?.message ?? 'M-Pesa STK push is currently unavailable. Customer can complete the payment by paying via Paybill.')
      }
      throw new Error(errorData.error?.message ?? `Failed to initiate STK push: ${response.statusText}`)
    }

    return await response.json()
  } catch (error) {
    console.error('Error initiating STK push:', error)
    throw error
  }
}

export async function processPayment(data: PaymentRequest): Promise<PaymentResponse> {
  try {
    // Mock payment processing - simulate MPESA STK push
    console.log('Processing payment:', data)

    // Simulate API call delay
    await new Promise(resolve => setTimeout(resolve, 2000))

    // Mock successful payment response
    const mockPaymentId = `pay_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
    const mockTransactionId = `TXN${Date.now()}`

    // Simulate 90% success rate for demo purposes
    if (Math.random() > 0.1) {
      return {
        success: true,
        paymentId: mockPaymentId,
        transactionId: mockTransactionId
      }
    } else {
      // Simulate payment failure
      throw new Error('Payment failed. Please try again or use a different payment method.')
    }
  } catch (error) {
    console.error('Error processing payment:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Payment processing failed'
    }
  }
}

// Product Management API Functions

export interface Package {
  id: number
  name: string
  slug?: string | null
  isActive?: boolean
  parentsSupported?: boolean
  maximumFamilySize?: number
  paymentFrequencies?: Array<{ frequency: string; installmentCount: number }>
}

export interface Scheme {
  id: number
  name: string
  description?: string
  isActive?: boolean
  parentsSupported?: boolean
  /** Junction id for scheme assignment (PackageScheme.id); use as value when updating customer scheme */
  packageSchemeId?: number
  isPostpaid?: boolean
}

export interface Plan {
  id: number
  name: string
  description?: string
  isActive?: boolean
  sortOrder?: number
}

export interface Tag {
  id: number
  name: string
}

export interface PackagesResponse {
  status: number
  correlationId: string
  message: string
  data: Package[]
}

export interface SchemesResponse {
  status: number
  correlationId: string
  message: string
  data: Scheme[]
}

export interface PlansResponse {
  status: number
  correlationId: string
  message: string
  data: Plan[]
}

export interface TagsResponse {
  status: number
  correlationId: string
  message: string
  data: Tag[]
}

export interface CreateTagRequest {
  name: string
}

export interface CreateTagResponse {
  status: number
  correlationId: string
  message: string
  data: Tag
}

export async function getPackages(options?: { includeInactive?: boolean }): Promise<Package[]> {
  try {
    const token = await getSupabaseToken()
    const params = new URLSearchParams()
    if (options?.includeInactive) params.set('includeInactive', 'true')
    const qs = params.toString()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/product-management/packages${qs ? `?${qs}` : ''}`,
      {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `get-packages-${Date.now()}`
        }
      }
    )

    if (!response.ok) {
      throw new Error(`Failed to fetch packages: ${response.statusText}`)
    }

    const data: PackagesResponse = await response.json()
    return data.data
  } catch (error) {
    console.error('Error fetching packages:', error)
    throw error
  }
}

/** All schemes including inactive (for campaign audience pickers). */
export async function listSchemesForPicker(q?: string): Promise<Scheme[]> {
  const token = await getSupabaseToken()
  const params = q && q.trim().length >= 2 ? `?q=${encodeURIComponent(q.trim())}` : ''
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/product-management/schemes${params}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `list-schemes-picker-${Date.now()}`,
      },
    }
  )
  if (!response.ok) {
    throw new Error(`Failed to fetch schemes: ${response.statusText}`)
  }
  const data: SchemesResponse = await response.json()
  return data.data
}

/** Packages linked to any of the given schemes (includes inactive). */
export async function listPackagesForSchemes(schemeIds: number[]): Promise<Package[]> {
  if (schemeIds.length === 0) return []
  const token = await getSupabaseToken()
  const params = new URLSearchParams({ schemeIds: schemeIds.join(',') })
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/product-management/schemes/packages?${params}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `list-packages-for-schemes-${Date.now()}`,
      },
    }
  )
  if (!response.ok) {
    throw new Error(`Failed to fetch packages for schemes: ${response.statusText}`)
  }
  const data: PackagesResponse = await response.json()
  return data.data
}

export async function getPackageSchemes(packageId: number): Promise<Scheme[]> {
  try {
    const token = await getSupabaseToken()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/product-management/packages/${packageId}/schemes`,
      {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `get-schemes-${Date.now()}`
        }
      }
    )

    if (!response.ok) {
      throw new Error(`Failed to fetch schemes: ${response.statusText}`)
    }

    const data: SchemesResponse = await response.json()
    return data.data
  } catch (error) {
    console.error('Error fetching schemes:', error)
    throw error
  }
}

export async function getPackagePlans(packageId: number): Promise<Plan[]> {
  try {
    const token = await getSupabaseToken()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/product-management/packages/${packageId}/plans`,
      {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `get-plans-${Date.now()}`
        }
      }
    )

    if (!response.ok) {
      throw new Error(`Failed to fetch plans: ${response.statusText}`)
    }

    const data: PlansResponse = await response.json()
    return data.data
  } catch (error) {
    console.error('Error fetching plans:', error)
    throw error
  }
}

export async function getSchemeTags(schemeId: number, search?: string): Promise<Tag[]> {
  try {
    const token = await getSupabaseToken()

    const url = new URL(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/product-management/schemes/${schemeId}/tags`
    )
    if (search) {
      url.searchParams.append('search', search)
    }

    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`,
        'x-correlation-id': `get-scheme-tags-${Date.now()}`
      }
    })

    if (!response.ok) {
      throw new Error(`Failed to fetch scheme tags: ${response.statusText}`)
    }

    const data: TagsResponse = await response.json()
    return data.data
  } catch (error) {
    console.error('Error fetching scheme tags:', error)
    throw error
  }
}

export async function searchTags(search: string, limit: number = 10): Promise<Tag[]> {
  try {
    const token = await getSupabaseToken()

    const url = new URL(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/product-management/tags`
    )
    url.searchParams.append('search', search)
    if (limit !== 10) {
      url.searchParams.append('limit', limit.toString())
    }

    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`,
        'x-correlation-id': `search-tags-${Date.now()}`
      }
    })

    if (!response.ok) {
      throw new Error(`Failed to search tags: ${response.statusText}`)
    }

    const data: TagsResponse = await response.json()
    return data.data
  } catch (error) {
    console.error('Error searching tags:', error)
    throw error
  }
}

export async function createTag(name: string): Promise<Tag> {
  try {
    const token = await getSupabaseToken()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/product-management/tags`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `create-tag-${Date.now()}`
        },
        body: JSON.stringify({ name })
      }
    )

    if (!response.ok) {
      throw new Error(`Failed to create tag: ${response.statusText}`)
    }

    const data: CreateTagResponse = await response.json()
    return data.data
  } catch (error) {
    console.error('Error creating tag:', error)
    throw error
  }
}

// Package pricing (DB-backed; drop-in for static product-pricing JSON)

export type PackagePricingRateBand = {
  daily?: number
  weekly?: number
  monthly?: number
  quarterly?: number
  annually?: number
}

export type PackagePricingCategory = {
  id?: number
  key: string
  display: string
  kind: 'MEMBER_ONLY' | 'UP_TO_N' | 'ADDITIONAL_SPOUSE'
  maxMembers?: number | null
  sortOrder?: number
}

export type PackagePricingData = {
  packageId: number
  packageSlug?: string | null
  isPricingComplete: boolean
  isActive: boolean
  /** Max family size for UP_TO_N categories (from package.maximumFamilySize). */
  maximumFamilySize?: number
  enabledFrequencies?: string[]
  /** Installment counts per frequency (e.g. DAILY:276). ANNUALLY defaults to 1. */
  installmentCounts?: Record<string, number>
  categories: PackagePricingCategory[]
  plans: Record<
    string,
    {
      planId: number
      name: string
      isActive?: boolean
      sortOrder?: number
      rates: Record<string, PackagePricingRateBand>
    }
  >
  softLossWarnings?: Array<{
    planKey: string
    categoryKey: string
    frequency: string
    amount: number
    floorAmount: number
    message?: string
  }>
  warning?: string | null
}

export type PutPackagePricingRequest = {
  categories: PackagePricingCategory[]
  plans: Record<
    string,
    {
      planId?: number
      rates: Record<string, PackagePricingRateBand>
    }
  >
}

export type CreatePackagePricingCategoryRequest = {
  kind: 'MEMBER_ONLY' | 'UP_TO_N' | 'ADDITIONAL_SPOUSE'
  display: string
  key?: string
  maxMembers?: number
  sortOrder?: number
}

export type SuggestPackagePricingFillRequest = {
  planId: number
  categoryKey: string
  overwriteFilled?: boolean
  /** Current UI rate band (prefer over DB-only when present). */
  rates?: PackagePricingRateBand
}

async function packagePricingFetch<T>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/product-management${path}`,
    {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `package-pricing-${Date.now()}`,
        ...(init?.headers ?? {}),
      },
    }
  )
  if (!response.ok) {
    let message = `Package pricing request failed: ${response.statusText}`
    try {
      const errorData = await response.json()
      message =
        errorData.error?.details?.message ??
        errorData.error?.message ??
        message
    } catch {
      // keep default
    }
    throw new Error(message)
  }
  const body = await response.json()
  return body.data as T
}

export async function getPackagePricing(packageId: number): Promise<PackagePricingData> {
  return packagePricingFetch<PackagePricingData>(`/packages/${packageId}/pricing`)
}

export async function getPackagePricingBySlug(slug: string): Promise<PackagePricingData> {
  return packagePricingFetch<PackagePricingData>(
    `/packages/by-slug/${encodeURIComponent(slug)}/pricing`
  )
}

export async function putPackagePricing(
  packageId: number,
  body: PutPackagePricingRequest
): Promise<PackagePricingData> {
  return packagePricingFetch<PackagePricingData>(`/packages/${packageId}/pricing`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

export async function suggestPackagePricingFill(
  packageId: number,
  body: SuggestPackagePricingFillRequest
): Promise<{ planId: number; categoryKey: string; suggested: PackagePricingRateBand }> {
  return packagePricingFetch(`/packages/${packageId}/pricing/suggest-fill`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export async function createPackagePricingCategory(
  packageId: number,
  body: CreatePackagePricingCategoryRequest
): Promise<{
  category: PackagePricingCategory
  isActive?: boolean
  warning?: string | null
}> {
  return packagePricingFetch(`/packages/${packageId}/pricing/categories`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export async function convertPackagePricingCategoryToMemberOnly(
  packageId: number,
  categoryId: number
): Promise<PackagePricingData> {
  return packagePricingFetch(
    `/packages/${packageId}/pricing/categories/${categoryId}/convert-to-member-only`,
    { method: 'POST' }
  )
}

// Policy Creation API

export interface CreatePolicyRequest {
  customerId: string
  packageId: number
  packagePlanId: number
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'ANNUALLY' | 'CUSTOM'
  premium: number
  annualPremium?: number
  productName: string
  tags?: Array<{ id?: number; name: string }>
  paymentData: {
    paymentType: 'MPESA' | 'SASAPAY'
    transactionReference: string
    amount: number
    accountNumber?: string
    details?: string
    expectedPaymentDate: string
    actualPaymentDate?: string
    paymentMessageBlob?: string
  }
  customDays?: number
}

export interface CompletePostpaidEnrollmentRequest {
  packagePlanId: number
  premium: number
  annualPremium: number
  productName: string
}

export interface CreatePolicyResponse {
  status: number
  correlationId: string
  message: string
  policy: {
    id: string
    policyNumber: string
    status: string
    productName: string
    premium: number
    startDate: string
    endDate: string
    paymentAcNumber: string | null
  }
  payment: {
    id: number
    paymentType: string
    transactionReference: string
    amount: number
    expectedPaymentDate: string
    actualPaymentDate?: string
  }
}

export async function createPolicy(data: CreatePolicyRequest): Promise<CreatePolicyResponse> {
  try {
    const token = await getSupabaseToken()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/policies`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `create-policy-${Date.now()}`
        },
        body: JSON.stringify(data)
      }
    )

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}))
      throw new Error(errorData.error?.message ?? `Failed to create policy: ${response.statusText}`)
    }

    return await response.json()
  } catch (error) {
    console.error('Error creating policy:', error)
    throw error
  }
}

/** Update postpaid shell policy with plan/premium at registration payment step (no STK). */
export async function completePostpaidEnrollment(
  customerId: string,
  data: CompletePostpaidEnrollmentRequest
): Promise<{ status: number; correlationId: string; message: string; data: { policyId: string } }> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/${customerId}/policies/postpaid-enrollment`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `postpaid-enrollment-${Date.now()}`,
      },
      body: JSON.stringify(data),
    }
  )
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}))
    throw new Error(
      errorData.error?.message ?? `Failed to complete postpaid enrollment: ${response.statusText}`
    )
  }
  return await response.json()
}

/**
 * Check if a transaction reference already exists
 */
export async function checkTransactionReferenceExists(
  transactionReference: string
): Promise<boolean> {
  try {
    const token = await getSupabaseToken()

    const response = await fetch(
      `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/policies/check-transaction-reference?transactionReference=${encodeURIComponent(transactionReference)}`,
      {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
          'x-correlation-id': `check-transaction-${Date.now()}`
        }
      }
    )

    if (!response.ok) {
      // If request fails, assume it doesn't exist to allow submission
      console.warn('Failed to check transaction reference, allowing submission')
      return false
    }

    const data = await response.json()
    return data.exists === true
  } catch (error) {
    console.error('Error checking transaction reference:', error)
    // On error, return false to allow submission (fail open)
    return false
  }
}

// Recovery API - for customers whose policy creation failed

export interface RecoveryPaymentItem {
  id: string
  transactionReference: string
  paidIn: number
  completionTime: string
  accountNumber: string | null
}

export interface RecoveryCustomer {
  id: string
  fullName: string
  idNumber: string
  packageId: number
  packageName: string
  payments: RecoveryPaymentItem[]
  earliestPaymentDate: string
  registeredAt: string
  registeredByDisplayName: string | null
}

export interface CreatePolicyFromRecoveryRequest {
  customerId: string
  packageId: number
  packagePlanId: number
  premium: number
  annualPremium?: number
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'ANNUALLY' | 'CUSTOM'
  customDays?: number
}

export async function getRecoveryCustomers(): Promise<{
  withPayments: RecoveryCustomer[]
  withoutPayments: RecoveryCustomer[]
}> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/recovery/customers`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `recovery-${Date.now()}`,
      },
    }
  )
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error(err?.error?.message ?? `Failed to fetch: ${response.statusText}`)
  }
  return response.json()
}

/** @deprecated Prefer getRecoveryCustomers */
export async function getCustomersWithoutPolicies(): Promise<{ customers: RecoveryCustomer[] }> {
  const data = await getRecoveryCustomers()
  return { customers: data.withPayments }
}

/** @deprecated Prefer getRecoveryCustomers */
export async function getCustomersWithoutPolicyNoPayments(): Promise<{
  customers: RecoveryCustomer[]
}> {
  const data = await getRecoveryCustomers()
  return { customers: data.withoutPayments }
}

export async function createPolicyFromRecovery(
  data: CreatePolicyFromRecoveryRequest
): Promise<{ policy: { id: string; policyNumber: string; status: string } }> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/recovery/create-policy`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
        'x-correlation-id': `recovery-create-${Date.now()}`
      },
      body: JSON.stringify(data)
    }
  )
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error(err?.error?.message ?? `Failed to create policy: ${response.statusText}`)
  }
  return response.json()
}

export async function getAdditionalPolicyEligibility(
  customerId: string
): Promise<{ canAdd: boolean; blockedReasons: string[] }> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/${customerId}/additional-policies/eligibility`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `add-product-elig-${Date.now()}`,
      },
    }
  )
  if (!response.ok) {
    throw new Error('Failed to check add-product eligibility')
  }
  return response.json()
}

export async function createAdditionalPolicy(
  customerId: string,
  data: Record<string, unknown>
): Promise<{
  status: number
  data: {
    policy: { id: string; paymentAcNumber: string | null; status: string; productName: string }
    stkPush: unknown
  }
}> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/customers/${customerId}/additional-policies`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `add-product-${Date.now()}`,
      },
      body: JSON.stringify(data),
    }
  )
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error(err?.error?.message ?? 'Failed to add product')
  }
  return response.json()
}

export async function createPolicyWithoutPayments(
  data: CreatePolicyFromRecoveryRequest
): Promise<{ policy: { id: string; policyNumber: string | null; status: string } }> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/recovery/create-policy-no-payments`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `recovery-create-no-payments-${Date.now()}`
      },
      body: JSON.stringify(data)
    }
  )
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error(
      err?.error?.message ?? `Failed to create policy: ${response.statusText}`
    )
  }
  return response.json()
}

// Member number reconciliation (temp feature: align DB member numbers with issued cards)

export interface MemberNumberReconciliationDependant {
  fullName: string
  memberNumber: string
}

export interface MemberNumberReconciliationRow {
  customerId: string
  fullName: string
  phoneNumber: string
  idNumber: string
  dependantCount: number
  policyId: string | null
  policyNumber: string | null
  principalMemberNumber: string | null
  dependants: MemberNumberReconciliationDependant[]
}

export async function getMemberNumberReconciliation(): Promise<{ rows: MemberNumberReconciliationRow[] }> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/recovery/member-number-reconciliation`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `reconciliation-${Date.now()}`,
      },
    }
  )
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error(err?.error?.message ?? err?.message ?? `Failed to fetch: ${response.statusText}`)
  }
  return response.json()
}

export async function reconcilePolicyMemberNumbers(
  policyId: string,
  policyNumber: string
): Promise<{ message: string }> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/recovery/member-number-reconciliation/${policyId}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `reconciliation-update-${Date.now()}`,
      },
      body: JSON.stringify({ policyNumber }),
    }
  )
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error(err?.error?.message ?? err?.message ?? `Failed to reconcile: ${response.statusText}`)
  }
  return response.json()
}

// Messaging API - list deliveries, get delivery, resend (Support/Admin only)

export interface MessagingDelivery {
  id: string
  templateKey: string
  channel: 'SMS' | 'EMAIL'
  customerId: string | null
  policyId: string | null
  recipientPhone: string | null
  recipientEmail: string | null
  requestedLanguage: string
  usedLanguage: string | null
  status: string
  attemptCount: number
  maxAttempts: number
  nextAttemptAt: string | null
  lastAttemptAt: string | null
  providerMessageId: string | null
  renderedSubject: string | null
  renderedBody: string | null
  renderedTextBody: string | null
  renderError: string | null
  lastError: string | null
  createdAt: string
  updatedAt: string
  customer?: { id: string; firstName: string; lastName: string } | null
  policy?: { id: string; policyNumber: string } | null
}

export interface ListDeliveriesParams {
  customerId?: string
  customerName?: string
  recipientPhone?: string
  policyId?: string
  channel?: 'SMS' | 'EMAIL'
  status?: string
  page?: number
  pageSize?: number
}

export async function listMessagingDeliveries(params?: ListDeliveriesParams): Promise<{ data: MessagingDelivery[] }> {
  const token = await getSupabaseToken()
  const searchParams = new URLSearchParams()
  if (params?.customerId) searchParams.set('customerId', params.customerId)
  if (params?.customerName) searchParams.set('customerName', params.customerName)
  if (params?.recipientPhone) searchParams.set('recipientPhone', params.recipientPhone)
  if (params?.policyId) searchParams.set('policyId', params.policyId)
  if (params?.channel) searchParams.set('channel', params.channel)
  if (params?.status) searchParams.set('status', params.status)
  if (params?.page) searchParams.set('page', String(params.page))
  if (params?.pageSize) searchParams.set('pageSize', String(params.pageSize ?? 20))

  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/messaging/deliveries?${searchParams}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `messaging-list-${Date.now()}`,
      },
    }
  )
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error(err?.error?.message ?? `Failed to list deliveries: ${response.statusText}`)
  }
  const body = await response.json()
  return { data: body.data ?? [] }
}

export async function getMessagingDelivery(deliveryId: string): Promise<MessagingDelivery> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/messaging/deliveries/${deliveryId}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `messaging-get-${Date.now()}`,
      },
    }
  )
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error(err?.error?.message ?? `Failed to get delivery: ${response.statusText}`)
  }
  const body = await response.json()
  return body.data
}

export async function resendMessagingDelivery(deliveryId: string): Promise<{ newDeliveryId: string }> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/messaging/deliveries/${deliveryId}/resend`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `messaging-resend-${Date.now()}`,
      },
    }
  )
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error(err?.error?.message ?? `Failed to resend delivery: ${response.statusText}`)
  }
  const body = await response.json()
  return { newDeliveryId: body.data?.newDeliveryId ?? body.newDeliveryId ?? deliveryId }
}

// ── Admin messaging campaigns ────────────────────────────────────────────────

export type CampaignChannel = 'SMS' | 'EMAIL'
export type AudienceMode = 'SCHEME_CUSTOMERS' | 'SCHEME_CONTACTS' | 'PASTE_LIST'
export type MessagingCampaignStatus =
  | 'DELAYED'
  | 'DISPATCHING'
  | 'COMPLETED'
  | 'COMPLETED_WITH_FAILURES'
  | 'CANCELLED'
  | 'FAILED_PREFLIGHT'

export interface CampaignAudience {
  modes: AudienceMode[]
  schemeIds?: number[]
  packageIds?: number[]
  customerStatuses?: string[]
  policyStatuses?: string[]
  pasteList?: string[]
}

export interface CampaignComposeRequest {
  name: string
  channel: CampaignChannel
  subject?: string
  body?: string
  audience: CampaignAudience
  confirmationName?: string
}

export interface CampaignPreflightRow {
  customerName?: string | null
  phone?: string | null
  email?: string | null
  customerId?: string | null
  error: string
}

export interface CampaignPreviewResponse {
  sendableCount: number
  largeAudienceWarning: boolean
  requiresNameConfirmation: boolean
  perSchemeCounts: Array<{ schemeId: number; schemeName: string; recipientCount: number }>
  perPackageCounts?: Array<{ packageId: number; packageName: string; recipientCount: number }>
  sample?: {
    customerId?: string | null
    address: string
    renderedSubject?: string | null
    renderedBody: string
    placeholderHighlights: Array<{ key: string; value: string; colorToken: string }>
  } | null
  blockingErrors: CampaignPreflightRow[]
  softSkips: CampaignPreflightRow[]
  characterCount: number
  smsSegmentCount?: number | null
}

export interface CampaignProgress {
  targetedCount: number
  handedOffCount: number
  receiptConfirmedCount: number
}

export interface CampaignDetail {
  id: string
  name: string
  requestedName: string
  channel: CampaignChannel
  templateKey: string
  status: MessagingCampaignStatus
  subjectWithPlaceholders?: string | null
  bodyWithPlaceholders: string
  audienceSnapshot: Record<string, unknown>
  progress: CampaignProgress
  dispatchStartsAt?: string | null
  dispatchStartedAt?: string | null
  completedAt?: string | null
  cancelledAt?: string | null
  cancelledBy?: string | null
  createdBy: string
  createdAt: string
  auditEvents?: Array<{
    eventType: string
    actorUserId?: string | null
    payload?: Record<string, unknown>
    createdAt: string
  }>
  blockingErrors?: CampaignPreflightRow[]
  softSkips?: CampaignPreflightRow[]
}

export interface CampaignListResponse {
  data: CampaignDetail[]
  page: number
  pageSize: number
  total: number
}

export interface ListCampaignsParams {
  channel?: CampaignChannel
  status?: MessagingCampaignStatus
  page?: number
  pageSize?: number
}

async function messagingCampaignFetch(
  path: string,
  init?: RequestInit & { idempotencyKey?: string }
): Promise<Response> {
  const token = await getSupabaseToken()
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'x-correlation-id': `campaign-${Date.now()}`,
    ...(init?.headers as Record<string, string> | undefined),
  }
  if (init?.idempotencyKey) {
    headers['Idempotency-Key'] = init.idempotencyKey
  }
  const { idempotencyKey: _k, ...rest } = init ?? {}
  return fetch(`${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}${path}`, {
    ...rest,
    headers,
  })
}

/** Preview campaign preflight (no history row). */
export async function previewMessagingCampaign(
  request: CampaignComposeRequest
): Promise<CampaignPreviewResponse> {
  const response = await messagingCampaignFetch('/internal/messaging/campaigns/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error(err?.error?.message ?? `Failed to preview campaign: ${response.statusText}`)
  }
  const body = await response.json()
  return body.data ?? body
}

/** Send campaign (creates DELAYED or FAILED_PREFLIGHT row). */
export async function createMessagingCampaign(
  request: CampaignComposeRequest,
  options?: { idempotencyKey?: string }
): Promise<CampaignDetail> {
  const response = await messagingCampaignFetch('/internal/messaging/campaigns', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    idempotencyKey: options?.idempotencyKey,
  })
  const body = await response.json().catch(() => ({}))
  // Failed preflight returns 422 with saved campaign in data
  if (response.status === 422 && body?.data?.id) {
    return body.data as CampaignDetail
  }
  if (!response.ok) {
    throw new Error(
      body?.message ?? body?.error?.message ?? `Failed to create campaign: ${response.statusText}`
    )
  }
  return body.data ?? body
}

export async function listMessagingCampaigns(
  params?: ListCampaignsParams
): Promise<CampaignListResponse> {
  const searchParams = new URLSearchParams()
  if (params?.channel) searchParams.set('channel', params.channel)
  if (params?.status) searchParams.set('status', params.status)
  if (params?.page) searchParams.set('page', String(params.page))
  if (params?.pageSize) searchParams.set('pageSize', String(params.pageSize))
  const qs = searchParams.toString()
  const response = await messagingCampaignFetch(
    `/internal/messaging/campaigns${qs ? `?${qs}` : ''}`
  )
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error(err?.error?.message ?? `Failed to list campaigns: ${response.statusText}`)
  }
  const body = await response.json()
  return {
    data: body.data ?? [],
    page: body.page ?? params?.page ?? 1,
    pageSize: body.pageSize ?? params?.pageSize ?? 20,
    total: body.total ?? 0,
  }
}

export async function getMessagingCampaign(campaignId: string): Promise<CampaignDetail> {
  const response = await messagingCampaignFetch(`/internal/messaging/campaigns/${campaignId}`)
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error(err?.error?.message ?? `Failed to get campaign: ${response.statusText}`)
  }
  const body = await response.json()
  return body.data ?? body
}

export async function cancelMessagingCampaign(campaignId: string): Promise<CampaignDetail> {
  const response = await messagingCampaignFetch(
    `/internal/messaging/campaigns/${campaignId}/cancel`,
    { method: 'POST' }
  )
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error(err?.error?.message ?? `Failed to cancel campaign: ${response.statusText}`)
  }
  const body = await response.json()
  return body.data ?? body
}

/** Download campaign errors.csv or skips.csv as Blob. */
export async function downloadMessagingCampaignCsv(
  campaignId: string,
  kind: 'errors' | 'skips'
): Promise<Blob> {
  const response = await messagingCampaignFetch(
    `/internal/messaging/campaigns/${campaignId}/${kind}.csv`
  )
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error(err?.error?.message ?? `Failed to download ${kind}.csv: ${response.statusText}`)
  }
  return response.blob()
}

export interface MessagingTemplateRow {
  id: string
  templateKey: string
  channel: 'SMS' | 'EMAIL'
  language: string
  subject?: string | null
  body: string
  textBody?: string | null
  description?: string | null
  isActive: boolean
}

export async function listMessagingTemplates(options?: {
  excludeAdminCampaignShells?: boolean
}): Promise<MessagingTemplateRow[]> {
  const token = await getSupabaseToken()
  const params = new URLSearchParams()
  if (options?.excludeAdminCampaignShells !== false) {
    params.set('excludeAdminCampaignShells', 'true')
  }
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/messaging/templates?${params}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `templates-list-${Date.now()}`,
      },
    }
  )
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error(err?.error?.message ?? `Failed to list templates: ${response.statusText}`)
  }
  const body = await response.json()
  return body.data ?? []
}

export async function updateMessagingTemplate(
  templateId: string,
  patch: {
    subject?: string | null
    body?: string
    textBody?: string | null
    description?: string | null
    isActive?: boolean
  }
): Promise<MessagingTemplateRow> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/messaging/templates/${templateId}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `templates-patch-${Date.now()}`,
      },
      body: JSON.stringify(patch),
    }
  )
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error(err?.error?.message ?? `Failed to update template: ${response.statusText}`)
  }
  const body = await response.json()
  return body.data ?? body
}

// ── Policy lifecycle (admin) ─────────────────────────────────────────────────

export interface PolicyLifecyclePolicy {
  id: string
  policyNumber?: string | null
  status: string
}

export interface PolicyLifecycleResponse {
  status: number
  correlationId: string
  message: string
  policy: PolicyLifecyclePolicy
  newPolicyId?: string
}

export interface ModifyPolicyOptionsPayment {
  id: number
  transactionReference: string
  amount: number
  expectedPaymentDate: string
  actualPaymentDate?: string
  paymentStatus: string
}

export interface ModifyPolicyOptionsScheme {
  packageSchemeId: number
  schemeName: string
  isPostpaid: boolean
}

export interface ModifyPolicyOptions {
  status: number
  correlationId: string
  message: string
  packageId: number
  packageName: string
  packageSlug: string | null
  paymentFrequencies: Array<{ frequency: string; installmentCount: number }>
  familyCategory: string
  additionalSpouse: boolean
  additionalSpouseCount?: number
  currentPackagePlanId: number
  currentPlanName?: string
  currentPremium: number
  currentFrequency: string
  currentPaymentCadence: number
  currentExpectedInstallmentCount?: number | null
  currentPackageSchemeId: number | null
  paymentMigrationAllowed: boolean
  eligiblePayments: ModifyPolicyOptionsPayment[]
  schemes: ModifyPolicyOptionsScheme[]
}

export type PolicyNumberChoice = 'KEEP_EXISTING' | 'GENERATE_NEW'

export interface ModifyPolicyRequest {
  reason: string
  packagePlanId: number
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'ANNUALLY' | 'CUSTOM'
  premium: number
  annualPremium?: number
  customDays?: number
  packageSchemeId?: number
  policyNumberChoice: PolicyNumberChoice
  firstPaymentId?: number
}

async function policyLifecycleFetch<T>(
  path: string,
  method: 'GET' | 'POST',
  body?: unknown
): Promise<T> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}${path}`,
    {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `policy-lifecycle-${Date.now()}`,
      },
      ...(body != null ? { body: JSON.stringify(body) } : {}),
    }
  )
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error(err?.error?.message ?? `Request failed: ${response.statusText}`)
  }
  return response.json() as Promise<T>
}

export async function deactivateCustomerPolicy(
  customerId: string,
  policyId: string,
  reason: string
): Promise<PolicyLifecycleResponse> {
  return policyLifecycleFetch(
    `/internal/customers/${customerId}/policies/${policyId}/deactivate`,
    'POST',
    { reason }
  )
}

export async function terminateCustomerPolicy(
  customerId: string,
  policyId: string,
  reason: string
): Promise<PolicyLifecycleResponse> {
  return policyLifecycleFetch(
    `/internal/customers/${customerId}/policies/${policyId}/terminate`,
    'POST',
    { reason }
  )
}

export async function activateCustomerPolicy(
  customerId: string,
  policyId: string,
  reason: string
): Promise<PolicyLifecycleResponse> {
  return policyLifecycleFetch(
    `/internal/customers/${customerId}/policies/${policyId}/activate`,
    'POST',
    { reason }
  )
}

export async function resetCustomerPolicyStartDate(
  customerId: string,
  policyId: string,
  reason: string,
  startDate: string
): Promise<PolicyLifecycleResponse> {
  return policyLifecycleFetch(
    `/internal/customers/${customerId}/policies/${policyId}/reset-start-date`,
    'POST',
    { reason, startDate }
  )
}

export interface UnmappedMpesaPaymentItem {
  id: string
  transactionReference: string
  paidIn: number
  completionTime: string
  accountNumber: string | null
  source: 'IPN' | 'STATEMENT'
}

export interface UnmappedMpesaPaymentsPagination {
  page: number
  pageSize: number
  totalItems: number
  totalPages: number
  hasNextPage: boolean
  hasPreviousPage: boolean
}

export interface UnmappedMpesaPaymentsResponse {
  status: number
  correlationId: string
  items: UnmappedMpesaPaymentItem[]
  pagination: UnmappedMpesaPaymentsPagination
}

export interface RemapMpesaPaymentsResponse {
  status: number
  correlationId: string
  message: string
  mappedCount: number
  totalAmount: number
  lifecycleAction: string
  note?: string
}

export async function listUnmappedMpesaPaymentsForRemap(
  customerId: string,
  policyId: string,
  accountNumber: string,
  page: number = 1
): Promise<UnmappedMpesaPaymentsResponse> {
  const q = encodeURIComponent(accountNumber)
  const pageQuery = encodeURIComponent(String(page))
  return policyLifecycleFetch(
    `/internal/customers/${customerId}/policies/${policyId}/unmapped-mpesa-payments?accountNumber=${q}&page=${pageQuery}`,
    'GET'
  )
}

export async function remapMpesaPaymentsToPolicy(
  customerId: string,
  policyId: string,
  body: { accountNumber: string; itemIds: string[]; reason: string }
): Promise<RemapMpesaPaymentsResponse> {
  return policyLifecycleFetch(
    `/internal/customers/${customerId}/policies/${policyId}/remap-mpesa-payments`,
    'POST',
    body
  )
}

export interface DetachablePaymentItem {
  id: number
  transactionReference: string
  amount: number
  expectedPaymentDate: string
  actualPaymentDate: string | null
  paymentStatus: string
  accountNumber: string | null
  details: string | null
}

export interface DetachablePaymentsResponse {
  status: number
  correlationId: string
  items: DetachablePaymentItem[]
}

export interface DetachPaymentsResponse {
  status: number
  correlationId: string
  message: string
  detachedCount: number
  detachedTotalAmount: number
  sourceLifecycleAction: string
  rematchFound: boolean
  targetPolicyId?: string | null
  targetPolicyNumber?: string | null
  rematchedCount: number
  rematchedTotalAmount: number
  targetLifecycleAction?: string | null
  detachSmsEnqueued: boolean
  rematchSmsEnqueued: boolean
  note?: string
}

export async function listDetachablePayments(
  customerId: string,
  policyId: string
): Promise<DetachablePaymentsResponse> {
  return policyLifecycleFetch(
    `/internal/customers/${customerId}/policies/${policyId}/detachable-payments`,
    'GET'
  )
}

export async function detachPaymentsFromPolicy(
  customerId: string,
  policyId: string,
  body: { paymentIds: number[]; newAccountNumber: string; reason: string }
): Promise<DetachPaymentsResponse> {
  return policyLifecycleFetch(
    `/internal/customers/${customerId}/policies/${policyId}/detach-payments`,
    'POST',
    body
  )
}

export async function getModifyPolicyOptions(
  customerId: string,
  policyId: string
): Promise<ModifyPolicyOptions> {
  return policyLifecycleFetch(
    `/internal/customers/${customerId}/policies/${policyId}/modify-options`,
    'GET'
  )
}

export async function modifyCustomerPolicy(
  customerId: string,
  policyId: string,
  body: ModifyPolicyRequest
): Promise<PolicyLifecycleResponse> {
  return policyLifecycleFetch(
    `/internal/customers/${customerId}/policies/${policyId}/modify`,
    'POST',
    body
  )
}

async function getSupabaseToken(): Promise<string> {
  try {
    // Get the current session from the client-side supabase instance
    const { data: { session }, error } = await supabase.auth.getSession()
    if (error || !session?.access_token) {
      throw new Error('No valid session found')
    }
    return session.access_token
  } catch (error) {
    console.error('Error getting Supabase token:', error)
    throw new Error('Authentication failed')
  }
}

// ---------- LCT Customer Export ----------

export interface LctPendingRow {
  id: string
  policyId: string
  memberNumber: string
  subjectType: 'PRINCIPAL' | 'DEPENDANT'
  customerId: string
  dependantId: string | null
  pendingAction: string | null
  pendingReasons: string[]
  pendingSince: string | null
  productName: string
  schemeName: string
  staffNumber: string | null
  personName: string
  idNumber: string
  phone: string
  relationship: string
  exportEligible?: boolean
  missingFields?: string[]
}

export interface LctPendingGroup {
  principal: LctPendingRow | null
  dependants: LctPendingRow[]
  policyId: string
  customerId: string
}

export interface LctOpenBatch {
  id: string
  status: string
  filename: string
  rowCount: number
  exportedAt: string
  exportedBy: string
}

async function lctFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}${path}`,
    {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'x-correlation-id': `lct-${Date.now()}`,
        ...(options.headers ?? {}),
      },
    }
  )
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}))
    const msg =
      errorData?.error?.message ??
      errorData?.error?.details ??
      (typeof errorData?.message === 'string' ? errorData.message : null) ??
      `HTTP ${response.status}`
    throw new Error(typeof msg === 'object' ? JSON.stringify(msg) : msg)
  }
  return response.json()
}

export interface LctPagination {
  page: number
  pageSize: number
  total: number
  totalPages: number
}

export async function getLctPending(filters?: {
  name?: string
  idNumber?: string
  memberNumber?: string
  phone?: string
  product?: string
  scheme?: string
  page?: number
  pageSize?: number
}): Promise<{
  status: number
  data: {
    groups: LctPendingGroup[]
    openBatch: LctOpenBatch | null
    pagination: LctPagination
  }
}> {
  const params = new URLSearchParams()
  if (filters?.name) params.set('name', filters.name)
  if (filters?.idNumber) params.set('idNumber', filters.idNumber)
  if (filters?.memberNumber) params.set('memberNumber', filters.memberNumber)
  if (filters?.phone) params.set('phone', filters.phone)
  if (filters?.product) params.set('product', filters.product)
  if (filters?.scheme) params.set('scheme', filters.scheme)
  if (filters?.page != null) params.set('page', String(filters.page))
  if (filters?.pageSize != null) params.set('pageSize', String(filters.pageSize))
  const q = params.toString()
  return lctFetch(`/internal/lct-exports/pending${q ? `?${q}` : ''}`)
}

export interface CareOpsQueueItem {
  customerId: string
  customerName: string
  customerPhone?: string | null
  registrationId?: string | null
  partnerId?: number | null
  entityKind: 'SPOUSE' | 'CHILD' | 'BENEFICIARY' | 'CUSTOMER' | 'PARENT'
  entityId?: string | null
  entityName: string
  missingFields: string[]
  missingFieldLabels: string[]
  firstName?: string | null
  middleName?: string | null
  lastName?: string | null
  gender?: string | null
  idType?: string | null
  idNumber?: string | null
  dateOfBirth?: string | null
  phoneNumber?: string | null
  relationship?: string | null
}

export async function getCareOpsMissingQueue(params?: {
  limit?: number
  offset?: number
  partnerId?: number
}): Promise<{ items: CareOpsQueueItem[]; total: number }> {
  const search = new URLSearchParams()
  if (params?.limit != null) search.set('limit', String(params.limit))
  if (params?.offset != null) search.set('offset', String(params.offset))
  if (params?.partnerId != null) search.set('partnerId', String(params.partnerId))
  const q = search.toString()
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/agent-registrations/missing-requirements/queue${q ? `?${q}` : ''}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'x-correlation-id': `care-ops-${Date.now()}`,
      },
    }
  )
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error(err.message ?? `Failed to load care-ops queue (${response.status})`)
  }
  return response.json()
}

export async function getLctErrors(params?: {
  page?: number
  pageSize?: number
}): Promise<{
  status: number
  data: { items: unknown[]; pagination: LctPagination }
}> {
  const search = new URLSearchParams()
  if (params?.page != null) search.set('page', String(params.page))
  if (params?.pageSize != null) search.set('pageSize', String(params.pageSize))
  const q = search.toString()
  return lctFetch(`/internal/lct-exports/errors${q ? `?${q}` : ''}`)
}

export async function getLctBatches(params?: {
  page?: number
  pageSize?: number
}): Promise<{
  status: number
  data: { items: LctOpenBatch[]; pagination: LctPagination }
}> {
  const search = new URLSearchParams()
  if (params?.page != null) search.set('page', String(params.page))
  if (params?.pageSize != null) search.set('pageSize', String(params.pageSize))
  const q = search.toString()
  return lctFetch(`/internal/lct-exports/batches${q ? `?${q}` : ''}`)
}

export async function getLctBatch(id: string): Promise<{ status: number; data: Record<string, unknown> }> {
  return lctFetch(`/internal/lct-exports/batches/${id}`)
}

export async function createLctBatch(syncTargetIds: string[]): Promise<{ status: number; data: LctOpenBatch }> {
  return lctFetch('/internal/lct-exports/batches', {
    method: 'POST',
    body: JSON.stringify({ syncTargetIds }),
  })
}

export async function sendLctBatch(
  id: string,
  body: {
    toEmails?: string[]
    ccEmails?: string[]
    bccEmails?: string[]
    bodyHtml?: string
    bodyText?: string
  }
): Promise<{ status: number; data: Record<string, unknown> }> {
  return lctFetch(`/internal/lct-exports/batches/${id}/send`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export async function cancelLctBatch(id: string): Promise<{ status: number; data: Record<string, unknown> }> {
  return lctFetch(`/internal/lct-exports/batches/${id}/cancel`, { method: 'POST' })
}

export async function downloadLctBatch(id: string): Promise<Blob> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/lct-exports/batches/${id}/download`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `lct-dl-${Date.now()}`,
      },
    }
  )
  if (!response.ok) {
    throw new Error(`Download failed: HTTP ${response.status}`)
  }
  return response.blob()
}

export async function getLctRecipientConfig(templateKey = 'lct_customer_export'): Promise<{
  status: number
  data: { toEmails: string[]; ccEmails: string[]; bccEmails: string[]; templateKey: string }
}> {
  return lctFetch(`/internal/lct-exports/recipient-configs/${templateKey}`)
}

export async function updatePolicyStaffNumber(
  policyId: string,
  staffNumber: string | null
): Promise<{ status: number; data: { id: string; staffNumber: string | null } }> {
  return lctFetch(`/internal/lct-exports/policies/${policyId}/staff-number`, {
    method: 'PATCH',
    body: JSON.stringify({ staffNumber }),
  })
}

// ---------- Healthcare Provider Panels (agent) ----------

export interface PackageProviderPanelSummary {
  packageId: number
  packageName: string
  packageSlug: string | null
  providerCount: number
}

export interface HealthcareProviderListItem {
  id: number
  name: string
  countyId: number
  countyName: string
  subCountyId: number | null
  subCountyName: string | null
  latitude: number | null
  longitude: number | null
  sourceName: string
  isActive: boolean
}

export interface HealthcareProviderPagination {
  page: number
  pageSize: number
  totalItems: number
  totalPages: number
  hasNextPage: boolean
  hasPreviousPage: boolean
}

function healthcareProvidersBaseUrl(): string {
  return `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/healthcare-providers`
}

export async function getPackageProviderPanels(): Promise<PackageProviderPanelSummary[]> {
  const token = await getSupabaseToken()
  const response = await fetch(`${healthcareProvidersBaseUrl()}/packages`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'x-correlation-id': `hp-packages-${Date.now()}`,
    },
  })
  if (!response.ok) {
    throw new Error(`Failed to load provider panels: HTTP ${response.status}`)
  }
  const json = (await response.json()) as { data: PackageProviderPanelSummary[] }
  return json.data
}

export async function getPackageProviders(
  packageId: number,
  options: { page?: number; pageSize?: number; search?: string } = {}
): Promise<{ data: HealthcareProviderListItem[]; pagination: HealthcareProviderPagination }> {
  const token = await getSupabaseToken()
  const params = new URLSearchParams({
    page: String(options.page ?? 1),
    pageSize: String(options.pageSize ?? 20),
  })
  if (options.search?.trim()) {
    params.set('search', options.search.trim())
  }

  const response = await fetch(
    `${healthcareProvidersBaseUrl()}/packages/${packageId}/providers?${params}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `hp-providers-${Date.now()}`,
      },
    }
  )
  if (!response.ok) {
    throw new Error(`Failed to load providers: HTTP ${response.status}`)
  }
  const json = (await response.json()) as {
    data: HealthcareProviderListItem[]
    pagination: HealthcareProviderPagination
  }
  return { data: json.data, pagination: json.pagination }
}

export async function downloadPackageProvidersCsv(packageId: number): Promise<Blob> {
  const token = await getSupabaseToken()
  const response = await fetch(
    `${healthcareProvidersBaseUrl()}/packages/${packageId}/providers/export`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'x-correlation-id': `hp-export-${Date.now()}`,
      },
    }
  )
  if (!response.ok) {
    throw new Error(`Download failed: HTTP ${response.status}`)
  }
  return response.blob()
}

// ---------- Staff Requisitions (stubs; wired in later tasks) ----------

function requisitionsBaseUrl(): string {
  return `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/requisitions`
}

function requisitionPurposesBaseUrl(): string {
  return `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/requisition-purposes`
}

function requisitionSetupBaseUrl(): string {
  return `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/requisition-setup`
}

function requisitionDashboardBaseUrl(): string {
  return `${process.env.NEXT_PUBLIC_INTERNAL_API_BASE_URL}/internal/requisition-dashboard`
}

export async function listRequisitions(params?: Record<string, string | number | undefined>): Promise<unknown> {
  const token = await getSupabaseToken()
  const qs = new URLSearchParams()
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v))
    }
  }
  const q = qs.toString()
  const response = await fetch(`${requisitionsBaseUrl()}${q ? `?${q}` : ''}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'x-correlation-id': `req-list-${Date.now()}`,
    },
  })
  if (!response.ok) throw new Error(`Failed to list requisitions: HTTP ${response.status}`)
  return response.json()
}

export async function createRequisitionDraft(body: unknown): Promise<unknown> {
  const token = await getSupabaseToken()
  const response = await fetch(requisitionsBaseUrl(), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'x-correlation-id': `req-create-${Date.now()}`,
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`Failed to create draft: HTTP ${response.status}`)
  return response.json()
}

export async function getRequisition(id: string): Promise<unknown> {
  const token = await getSupabaseToken()
  const response = await fetch(`${requisitionsBaseUrl()}/${id}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'x-correlation-id': `req-get-${Date.now()}`,
    },
  })
  if (!response.ok) throw new Error(`Failed to get requisition: HTTP ${response.status}`)
  return response.json()
}

export async function updateRequisitionDraft(id: string, body: unknown): Promise<unknown> {
  const token = await getSupabaseToken()
  const response = await fetch(`${requisitionsBaseUrl()}/${id}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'x-correlation-id': `req-patch-${Date.now()}`,
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`Failed to update draft: HTTP ${response.status}`)
  return response.json()
}

export async function deleteRequisitionDraft(id: string): Promise<void> {
  const token = await getSupabaseToken()
  const response = await fetch(`${requisitionsBaseUrl()}/${id}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      'x-correlation-id': `req-del-${Date.now()}`,
    },
  })
  if (!response.ok) throw new Error(`Failed to delete draft: HTTP ${response.status}`)
}

export async function submitRequisition(id: string, body?: unknown): Promise<unknown> {
  const token = await getSupabaseToken()
  const response = await fetch(`${requisitionsBaseUrl()}/${id}/submit`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'x-correlation-id': `req-submit-${Date.now()}`,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) throw new Error(`Failed to submit: HTTP ${response.status}`)
  return response.json()
}

export async function withdrawRequisition(id: string): Promise<unknown> {
  const token = await getSupabaseToken()
  const response = await fetch(`${requisitionsBaseUrl()}/${id}/withdraw`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'x-correlation-id': `req-withdraw-${Date.now()}`,
    },
  })
  if (!response.ok) throw new Error(`Failed to withdraw: HTTP ${response.status}`)
  return response.json()
}

export async function decideRequisitionLines(id: string, body: unknown): Promise<unknown> {
  const token = await getSupabaseToken()
  const response = await fetch(`${requisitionsBaseUrl()}/${id}/decisions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'x-correlation-id': `req-decide-${Date.now()}`,
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`Failed to decide lines: HTTP ${response.status}`)
  return response.json()
}

export async function recordRequisitionPayout(id: string, body: unknown): Promise<unknown> {
  const token = await getSupabaseToken()
  const response = await fetch(`${requisitionsBaseUrl()}/${id}/payout`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'x-correlation-id': `req-payout-${Date.now()}`,
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`Failed to record payout: HTTP ${response.status}`)
  return response.json()
}

export async function uploadRequisitionFile(id: string, file: File): Promise<unknown> {
  const token = await getSupabaseToken()
  const form = new FormData()
  form.append('file', file)
  const response = await fetch(`${requisitionsBaseUrl()}/${id}/files`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'x-correlation-id': `req-file-${Date.now()}`,
    },
    body: form,
  })
  if (!response.ok) throw new Error(`Failed to upload file: HTTP ${response.status}`)
  return response.json()
}

export async function getRequisitionFileDownloadUrl(id: string, fileId: string): Promise<unknown> {
  const token = await getSupabaseToken()
  const response = await fetch(`${requisitionsBaseUrl()}/${id}/files/${fileId}/download-url`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'x-correlation-id': `req-dl-${Date.now()}`,
    },
  })
  if (!response.ok) throw new Error(`Failed to get download URL: HTTP ${response.status}`)
  return response.json()
}

export async function listRequisitionPurposes(): Promise<unknown> {
  const token = await getSupabaseToken()
  const response = await fetch(requisitionPurposesBaseUrl(), {
    headers: {
      Authorization: `Bearer ${token}`,
      'x-correlation-id': `req-purposes-${Date.now()}`,
    },
  })
  if (!response.ok) throw new Error(`Failed to list purposes: HTTP ${response.status}`)
  return response.json()
}

export async function createRequisitionPurpose(name: string): Promise<unknown> {
  const token = await getSupabaseToken()
  const response = await fetch(requisitionPurposesBaseUrl(), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'x-correlation-id': `req-purpose-create-${Date.now()}`,
    },
    body: JSON.stringify({ name }),
  })
  if (!response.ok) throw new Error(`Failed to create purpose: HTTP ${response.status}`)
  return response.json()
}

export interface RequisitionApproverCandidate {
  userId: string
  displayName: string
  phoneNumber: string | null
  roles: string[]
}

export async function getRequisitionSetup(): Promise<unknown> {
  const token = await getSupabaseToken()
  const response = await fetch(requisitionSetupBaseUrl(), {
    headers: {
      Authorization: `Bearer ${token}`,
      'x-correlation-id': `req-setup-get-${Date.now()}`,
    },
  })
  if (!response.ok) throw new Error(`Failed to get setup: HTTP ${response.status}`)
  return response.json()
}

export async function listRequisitionApproverCandidates(): Promise<RequisitionApproverCandidate[]> {
  const token = await getSupabaseToken()
  const response = await fetch(`${requisitionSetupBaseUrl()}/candidates`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'x-correlation-id': `req-setup-candidates-${Date.now()}`,
    },
  })
  if (!response.ok) throw new Error(`Failed to list approver candidates: HTTP ${response.status}`)
  const json = (await response.json()) as { data?: RequisitionApproverCandidate[] }
  return Array.isArray(json.data) ? json.data : []
}

export interface RequisitionAccessContext {
  canAccessModule: boolean
  canCreate: boolean
  isFinanceStandIn: boolean
  isCeoOwnApprover: boolean
  isFinanceOwnApprover: boolean
  canViewCompanyDashboard: boolean
  canEditFullSetup: boolean
  canEditCeoUnavailable: boolean
  canOpenSetup: boolean
  /** Effective CEO-unavailable flag for named first-approver UI on create/submit */
  ceoUnavailable: boolean
}

export async function getRequisitionAccessContext(): Promise<RequisitionAccessContext> {
  const token = await getSupabaseToken()
  const response = await fetch(`${requisitionSetupBaseUrl()}/access-context`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'x-correlation-id': `req-access-${Date.now()}`,
    },
  })
  if (!response.ok) throw new Error(`Failed to load requisition access: HTTP ${response.status}`)
  const json = (await response.json()) as { data?: RequisitionAccessContext }
  if (!json.data) {
    throw new Error('Failed to load requisition access: missing data')
  }
  return json.data
}

export async function updateRequisitionSetup(body: unknown): Promise<unknown> {
  const token = await getSupabaseToken()
  const response = await fetch(requisitionSetupBaseUrl(), {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'x-correlation-id': `req-setup-put-${Date.now()}`,
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`Failed to update setup: HTTP ${response.status}`)
  return response.json()
}

export async function getRequisitionDashboard(scope: 'staff' | 'company' = 'staff'): Promise<unknown> {
  const token = await getSupabaseToken()
  const response = await fetch(`${requisitionDashboardBaseUrl()}?scope=${scope}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'x-correlation-id': `req-dash-${Date.now()}`,
    },
  })
  if (!response.ok) throw new Error(`Failed to load dashboard: HTTP ${response.status}`)
  return response.json()
}

export async function getRequisitionActionToken(token: string): Promise<unknown> {
  const authToken = await getSupabaseToken()
  const response = await fetch(`${requisitionsBaseUrl()}/action/${token}`, {
    headers: {
      Authorization: `Bearer ${authToken}`,
      'x-correlation-id': `req-action-get-${Date.now()}`,
    },
  })
  if (!response.ok) throw new Error(`Failed to get action token: HTTP ${response.status}`)
  return response.json()
}

export async function confirmRequisitionAction(
  token: string,
  decisions: Array<{ lineId: string; decision: 'APPROVED' | 'DECLINED'; declineNote?: string }>,
): Promise<unknown> {
  const authToken = await getSupabaseToken()
  const response = await fetch(`${requisitionsBaseUrl()}/action/${token}/confirm`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${authToken}`,
      'Content-Type': 'application/json',
      'x-correlation-id': `req-action-confirm-${Date.now()}`,
    },
    body: JSON.stringify({ decisions }),
  })
  if (!response.ok) throw new Error(`Failed to confirm action: HTTP ${response.status}`)
  return response.json()
}

export async function nudgeRequisition(id: string, note: string): Promise<unknown> {
  const token = await getSupabaseToken()
  const response = await fetch(`${requisitionsBaseUrl()}/${id}/nudge`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'x-correlation-id': `req-nudge-${Date.now()}`,
    },
    body: JSON.stringify({ note }),
  })
  if (!response.ok) throw new Error(`Failed to nudge: HTTP ${response.status}`)
  return response.json()
}
