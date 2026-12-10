'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Loader2 } from 'lucide-react'
import { createBrandAmbassador, getPartners, ROLES, Partner } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { useIsBootstrap } from '@/hooks/useIsBootstrap'
import { formatPhoneNumber, getPhoneValidationError } from '@/lib/phone-validation'

export default function BARegistrationPage() {
  const router = useRouter()
  const { loading: authLoading } = useAuth()
  const { isBootstrap, loading: bootstrapLoading } = useIsBootstrap()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)

  const [formData, setFormData] = useState({
    email: '',
    password: '',
    confirmPassword: '',
    firstName: '',
    lastName: '',
    phone: '',
    partnerId: '',
    perRegistrationRateShillings: '',
    roles: [ROLES.BRAND_AMBASSADOR] as string[] // Default to BA role
  })

  const [partners, setPartners] = useState<Partner[]>([])
  const [loadingPartners, setLoadingPartners] = useState(true)
  const [phoneError, setPhoneError] = useState<string | null>(null)

  useEffect(() => {
    async function loadPartners() {
      try {
        setLoadingPartners(true)
        const partnersData = await getPartners()
        setPartners(partnersData)
      } catch (err) {
        console.error('Failed to load partners:', err)
        setError('Failed to load partners. Please refresh the page.')
      } finally {
        setLoadingPartners(false)
      }
    }
    loadPartners()
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError(null)

    try {
      // Validate form
      if (formData.password !== formData.confirmPassword) {
        throw new Error('Passwords do not match')
      }

      if (!formData.email || !formData.password || !formData.firstName || !formData.lastName || !formData.partnerId || !formData.phone?.trim()) {
        throw new Error('Please fill in all required fields')
      }

      // Validate phone number format
      const phoneErr = getPhoneValidationError(formData.phone)
      if (phoneErr) {
        setPhoneError(phoneErr)
        setLoading(false)
        return
      }

      // Role validation - at least one role must be selected
      if (formData.roles.length === 0) {
        throw new Error('Please select at least one role')
      }

      // Create BA - combine firstName and lastName into displayName
      // Convert shillings to number (handle decimal input like 5.50)
      const rateShillings = parseFloat(formData.perRegistrationRateShillings) || 0

      const result = await createBrandAmbassador({
        email: formData.email,
        password: formData.password,
        firstName: formData.firstName,
        lastName: formData.lastName,
        phone: formData.phone,
        partnerId: parseInt(formData.partnerId),
        perRegistrationRateShillings: rateShillings,
        roles: formData.roles
      })

      if (!result.success) {
        throw new Error(result.error ?? 'Failed to create Brand Ambassador')
      }

      setSuccess(true)
      setTimeout(() => {
        router.push('/admin/ba-management')
      }, 2000)

    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred')
    } finally {
      setLoading(false)
    }
  }

  const handleInputChange = (field: string, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  const handleRoleToggle = (role: string, checked: boolean) => {
    setFormData(prev => ({
      ...prev,
      roles: checked
        ? [...prev.roles, role]
        : prev.roles.filter(r => r !== role)
    }))
  }

  if (authLoading || bootstrapLoading) {
    return (
      <div className="flex justify-center items-center min-h-screen">
        <Loader2 className="h-8 w-8 animate-spin" />
      </div>
    )
  }

  if (success) {
    return (
      <div className="max-w-2xl mx-auto">
        <Card>
          <CardHeader>
            <CardTitle className="text-green-600">Success!</CardTitle>
            <CardDescription>
              Agent has been created successfully.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p>Redirecting to Agent management...</p>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="max-w-2xl mx-auto">
      <Card>
        <CardHeader>
          <CardTitle>678</CardTitle>
          <CardDescription>
            Create a new agent account with partner assignment.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="firstName">First Name *</Label>
                <Input
                  id="firstName"
                  value={formData.firstName}
                  onChange={(e) => handleInputChange('firstName', e.target.value)}
                  placeholder="John"
                  required
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="lastName">Last Name *</Label>
                <Input
                  id="lastName"
                  value={formData.lastName}
                  onChange={(e) => handleInputChange('lastName', e.target.value)}
                  placeholder="Doe"
                  required
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="email">Email Address *</Label>
              <Input
                id="email"
                type="email"
                value={formData.email}
                onChange={(e) => handleInputChange('email', e.target.value)}
                placeholder="agent@example.com"
                required
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="password">Password *</Label>
                <Input
                  id="password"
                  type="password"
                  value={formData.password}
                  onChange={(e) => handleInputChange('password', e.target.value)}
                  placeholder="Enter password"
                  required
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="confirmPassword">Confirm Password *</Label>
                <Input
                  id="confirmPassword"
                  type="password"
                  value={formData.confirmPassword}
                  onChange={(e) => handleInputChange('confirmPassword', e.target.value)}
                  placeholder="Confirm password"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="phone">Phone Number *</Label>
                <Input
                  id="phone"
                  value={formData.phone}
                  onChange={(e) => {
                    const formatted = formatPhoneNumber(e.target.value)
                    handleInputChange('phone', formatted)
                    setPhoneError(getPhoneValidationError(formatted))
                  }}
                  placeholder="01XXXXXXXX or 07XXXXXXXX"
                  maxLength={10}
                />
                {phoneError && (
                  <p className="text-sm text-destructive">{phoneError}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="partnerId">Partner *</Label>
                <Select
                  value={formData.partnerId}
                  onValueChange={(value) => handleInputChange('partnerId', value)}
                  disabled={loadingPartners}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={loadingPartners ? "Loading partners..." : "Select a partner"} />
                  </SelectTrigger>
                  <SelectContent>
                    {partners.filter(p => p.isActive).map((partner) => (
                      <SelectItem key={partner.id} value={partner.id.toString()}>
                        {partner.partnerName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="perRegistrationRateShillings">Per Registration Rate (KSh)</Label>
              <Input
                id="perRegistrationRateShillings"
                type="number"
                value={formData.perRegistrationRateShillings}
                onChange={(e) => handleInputChange('perRegistrationRateShillings', e.target.value)}
                placeholder="200"
                min="0"
              />
              <p className="text-sm text-muted-foreground">
                Rate in Kenyan Shillings per successful registration
              </p>
            </div>

            <div className="space-y-3">
              <Label>User Roles</Label>
              <div className="space-y-2">
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="brand_ambassador"
                    checked={formData.roles.includes(ROLES.BRAND_AMBASSADOR)}
                    onCheckedChange={(checked) => handleRoleToggle(ROLES.BRAND_AMBASSADOR, checked as boolean)}
                  />
                  <Label htmlFor="brand_ambassador" className="text-sm font-normal">
                    Agent (can register customers)
                  </Label>
                </div>
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="customer_care"
                    checked={formData.roles.includes(ROLES.CUSTOMER_CARE)}
                    onCheckedChange={(checked) => handleRoleToggle(ROLES.CUSTOMER_CARE, checked as boolean)}
                  />
                  <Label htmlFor="customer_care" className="text-sm font-normal">
                    Customer Care (search any customer; download statements)
                  </Label>
                </div>
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="registration_admin"
                    checked={formData.roles.includes(ROLES.REGISTRATION_ADMIN)}
                    onCheckedChange={(checked) => handleRoleToggle(ROLES.REGISTRATION_ADMIN, checked as boolean)}
                  />
                  <Label htmlFor="registration_admin" className="text-sm font-normal">
                    Registration Admin (can manage Agents and resolve MRs)
                  </Label>
                </div>
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="requisition"
                    checked={formData.roles.includes(ROLES.REQUISITION)}
                    onCheckedChange={(checked) => handleRoleToggle(ROLES.REQUISITION, checked as boolean)}
                  />
                  <Label htmlFor="requisition" className="text-sm font-normal">
                    Requisition (can create staff requisitions and reimbursements)
                  </Label>
                </div>
                {isBootstrap && (
                  <div className="flex items-center space-x-2">
                    <Checkbox
                      id="setup_admin"
                      checked={formData.roles.includes(ROLES.SETUP_ADMIN)}
                      onCheckedChange={(checked) => handleRoleToggle(ROLES.SETUP_ADMIN, checked as boolean)}
                    />
                    <Label htmlFor="setup_admin" className="text-sm font-normal">
                      Setup Admin (can configure packages, pricing, and activation)
                    </Label>
                  </div>
                )}
              </div>
              <p className="text-sm text-muted-foreground">
                Select one or more roles. Agent role is required for customer registration; pair Customer Care with Agent for care users. CEO and finance roles are assigned outside this screen.
              </p>
            </div>

            <div className="flex gap-4 pt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => router.push('/admin/ba-management')}
                disabled={loading}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={loading}>
                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Create Agent
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
