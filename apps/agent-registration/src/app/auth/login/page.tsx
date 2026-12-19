'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp'
import { Loader2 } from 'lucide-react'
import { requiresStaffMfa, supabase } from '@/lib/supabase'
import { checkBrandAmbassadorActiveStatus } from '@/lib/api'
import { clearPortalSessionExpiredFlag } from '@/components/session-idle-guard'
import {
  TOTP_CODE_LENGTH,
  getStaffAssuranceLevel,
  getVerifiedTotpFactorId,
  startTotpEnrollment,
  totpQrImageSrc,
  verifyTotpCode,
} from '@/lib/staff-mfa'
import { AuthenticatorDownloadLinks } from './_components/authenticator-download-links'

type LoginStep = 'credentials' | 'enroll' | 'challenge'

function redirectForRoles(roles: string[], router: ReturnType<typeof useRouter>) {
  if (roles.includes('registration_admin')) {
    router.push('/admin')
  } else if (roles.includes('brand_ambassador')) {
    router.push('/dashboard')
  } else {
    router.push('/')
  }
}

export default function LoginPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [booting, setBooting] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [step, setStep] = useState<LoginStep>('credentials')
  const [roles, setRoles] = useState<string[]>([])
  const [factorId, setFactorId] = useState<string | null>(null)
  const [qrCode, setQrCode] = useState<string | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const [totpCode, setTotpCode] = useState('')

  const [formData, setFormData] = useState({
    email: '',
    password: ''
  })

  const beginStaffMfa = async (userRoles: string[]) => {
    setRoles(userRoles)
    const assurance = await getStaffAssuranceLevel()
    if (assurance.currentLevel === 'aal2') {
      redirectForRoles(userRoles, router)
      return
    }

    const verifiedFactorId = await getVerifiedTotpFactorId()
    if (verifiedFactorId) {
      setFactorId(verifiedFactorId)
      setQrCode(null)
      setSecret(null)
      setTotpCode('')
      setStep('challenge')
      return
    }

    const enrollment = await startTotpEnrollment()
    setFactorId(enrollment.factorId)
    setQrCode(enrollment.qrCode)
    setSecret(enrollment.secret)
    setTotpCode('')
    setStep('enroll')
  }

  useEffect(() => {
    let cancelled = false

    const resumeExistingSession = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session?.user || cancelled) {
          return
        }

        const userRoles = ((session.user.user_metadata as { roles?: string[] } | undefined)?.roles) ?? []
        setFormData((prev) => ({ ...prev, email: session.user.email ?? prev.email }))

        let staffAccount = requiresStaffMfa({ roles: userRoles })
        try {
          const status = await checkBrandAmbassadorActiveStatus(session.user.id)
          staffAccount = staffAccount || status.isStaff
        } catch {
          // Fall back to role-based detection if the status check fails.
        }
        if (!staffAccount) {
          return
        }

        const assurance = await getStaffAssuranceLevel()
        if (cancelled) {
          return
        }
        if (assurance.currentLevel === 'aal2') {
          redirectForRoles(userRoles, router)
          return
        }

        await beginStaffMfa(userRoles)
      } catch (err: unknown) {
        if (!cancelled) {
          const errorMessage = err instanceof Error ? err.message : 'Could not resume sign-in'
          setError(errorMessage)
        }
      } finally {
        if (!cancelled) {
          setBooting(false)
        }
      }
    }

    void resumeExistingSession()
    return () => {
      cancelled = true
    }
    // Resume once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError(null)

    try {
      if (step === 'credentials') {
        const { data, error: signInError } = await supabase.auth.signInWithPassword({
          email: formData.email,
          password: formData.password
        })

        if (signInError) {
          setError(signInError.message)
          return
        }

        if (data.user) {
          clearPortalSessionExpiredFlag()
          const userMetadata = data.user.user_metadata as { roles?: string[] }
          const userRoles = userMetadata.roles ?? []

          let isStaffAccount = requiresStaffMfa({ roles: userRoles })
          try {
            const status = await checkBrandAmbassadorActiveStatus(data.user.id)

            if (!status.exists || !status.isActive) {
              await supabase.auth.signOut()
              setError('Your account has been deactivated. Please contact your administrator.')
              return
            }
            isStaffAccount = isStaffAccount || status.isStaff
          } catch (statusError) {
            console.error('Error checking BA status:', statusError)
          }

          if (isStaffAccount) {
            await beginStaffMfa(userRoles)
            return
          }

          redirectForRoles(userRoles, router)
        }
        return
      }

      if (!factorId || totpCode.length !== TOTP_CODE_LENGTH) {
        return
      }

      await verifyTotpCode(factorId, totpCode)
      clearPortalSessionExpiredFlag()
      redirectForRoles(roles, router)
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : 'An unexpected error occurred'
      setError(errorMessage)
    } finally {
      setLoading(false)
    }
  }

  const handleInputChange = (field: string, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  const credentialsLocked = step !== 'credentials'
  const totpReady = totpCode.length === TOTP_CODE_LENGTH
  const submitDisabled = loading || booting || (credentialsLocked && !totpReady)
  const submitLabel = credentialsLocked ? 'Continue to log in' : 'Sign In'

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <Loader2 className="h-8 w-8 animate-spin text-gray-600" />
      </div>
    )
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-md w-full space-y-8">
        <Card>
          <CardHeader>
            <CardTitle className="text-2xl text-center">Sign In</CardTitle>
            <CardDescription className="text-center">
              {step === 'enroll'
                ? 'Set up two-factor authentication to continue'
                : step === 'challenge'
                  ? 'Enter the code from your authenticator app'
                  : 'Sign in to your Maisha Poa Agent Registration account'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              <div className="space-y-2">
                <Label htmlFor="email">Email Address</Label>
                <Input
                  id="email"
                  type="email"
                  value={formData.email}
                  onChange={(e) => handleInputChange('email', e.target.value)}
                  placeholder="Enter your email"
                  required
                  disabled={credentialsLocked}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  type="password"
                  value={formData.password}
                  onChange={(e) => handleInputChange('password', e.target.value)}
                  placeholder="Enter your password"
                  required={!credentialsLocked}
                  disabled={credentialsLocked}
                />
              </div>

              {step === 'enroll' && (
                <div className="space-y-3 rounded-md border p-3">
                  <p className="text-sm font-medium">Set up two-factor authentication</p>
                  <p className="text-sm text-muted-foreground">
                    Scan this QR code with Google Authenticator, Microsoft Authenticator or a similar app, then enter the 6-digit code.
                  </p>
                  <AuthenticatorDownloadLinks />
                  {qrCode && (
                    <img
                      src={totpQrImageSrc(qrCode)}
                      alt="Authenticator QR code"
                      className="mx-auto h-44 w-44"
                    />
                  )}
                  {secret && (
                    <p className="break-all text-center text-xs text-muted-foreground">
                      If you cannot scan the code, enter this secret: <span className="font-mono text-foreground">{secret}</span>
                    </p>
                  )}
                </div>
              )}

              {credentialsLocked && (
                <div className="space-y-2">
                  <Label htmlFor="totp">Authentication code</Label>
                  <InputOTP
                    id="totp"
                    maxLength={TOTP_CODE_LENGTH}
                    value={totpCode}
                    onChange={setTotpCode}
                    autoFocus
                  >
                    <InputOTPGroup>
                      {Array.from({ length: TOTP_CODE_LENGTH }).map((_, index) => (
                        <InputOTPSlot key={index} index={index} />
                      ))}
                    </InputOTPGroup>
                  </InputOTP>
                </div>
              )}

              <Button type="submit" className="w-full" disabled={submitDisabled}>
                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {submitLabel}
              </Button>
            </form>

            <div className="mt-6 text-center">
              <p className="text-sm text-muted-foreground">
                Need an account? Contact your administrator.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
