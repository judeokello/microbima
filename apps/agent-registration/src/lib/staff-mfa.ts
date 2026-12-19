import { supabase } from '@/lib/supabase'

export const TOTP_CODE_LENGTH = 6

export function totpQrImageSrc(qrCode: string): string {
  if (qrCode.startsWith('data:')) {
    return qrCode
  }
  return `data:image/svg+xml;utf-8,${encodeURIComponent(qrCode)}`
}

export async function getStaffAssuranceLevel(): Promise<{
  currentLevel: string | null
  nextLevel: string | null
}> {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
  if (error) {
    throw error
  }
  return {
    currentLevel: data.currentLevel,
    nextLevel: data.nextLevel,
  }
}

export async function staffSessionNeedsMfa(): Promise<boolean> {
  const { currentLevel } = await getStaffAssuranceLevel()
  return currentLevel !== 'aal2'
}

async function unenrollUnverifiedTotpFactors(): Promise<void> {
  const { data, error } = await supabase.auth.mfa.listFactors()
  if (error) {
    throw error
  }
  const factors = data.all ?? [...(data.totp ?? []), ...(data.phone ?? [])]
  for (const factor of factors) {
    if (factor.factor_type === 'totp' && factor.status === 'unverified') {
      const { error: unenrollError } = await supabase.auth.mfa.unenroll({
        factorId: factor.id,
      })
      if (unenrollError) {
        throw unenrollError
      }
    }
  }
}

export async function getVerifiedTotpFactorId(): Promise<string | null> {
  const { data, error } = await supabase.auth.mfa.listFactors()
  if (error) {
    throw error
  }
  const verified = (data.totp ?? []).find((factor) => factor.status === 'verified')
  return verified?.id ?? data.totp?.[0]?.id ?? null
}

export async function startTotpEnrollment(): Promise<{
  factorId: string
  qrCode: string
  secret: string
}> {
  await unenrollUnverifiedTotpFactors()
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: 'Authenticator app',
  })
  if (error || !data) {
    throw error ?? new Error('Could not start authenticator setup')
  }
  return {
    factorId: data.id,
    qrCode: data.totp.qr_code,
    secret: data.totp.secret,
  }
}

export async function verifyTotpCode(factorId: string, code: string): Promise<void> {
  const challenge = await supabase.auth.mfa.challenge({ factorId })
  if (challenge.error || !challenge.data) {
    throw challenge.error ?? new Error('Could not start authenticator challenge')
  }
  const verify = await supabase.auth.mfa.verify({
    factorId,
    challengeId: challenge.data.id,
    code,
  })
  if (verify.error) {
    throw verify.error
  }
}
