'use client';

import { useState, useEffect, useMemo } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { Loader2 } from 'lucide-react';
import { updateBrandAmbassador, getPartners, getBrandAmbassadorRoles, BrandAmbassador, Partner, ROLES } from '@/lib/api';
import { useIsBootstrap } from '@/hooks/useIsBootstrap';
import { formatPhoneNumber, getPhoneValidationError, toNationalPhoneNumber } from '@/lib/phone-validation';
import * as Sentry from '@sentry/nextjs';

interface EditBADialogProps {
  brandAmbassador: BrandAmbassador;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}

function buildInitialForm(brandAmbassador: BrandAmbassador) {
  const isStaff = brandAmbassador.isStaff === true;
  return {
    partnerId: Number(brandAmbassador.partnerId),
    phoneNumber: toNationalPhoneNumber(brandAmbassador.phoneNumber),
    perRegistrationRateShillings: brandAmbassador.perRegistrationRateCents
      ? Math.round(brandAmbassador.perRegistrationRateCents / 100).toString()
      : '0',
    isActive: brandAmbassador.isActive,
    isStaff,
    // Non-staff is always agent; staff roles load from API
    roles: isStaff ? ([] as string[]) : [ROLES.BRAND_AMBASSADOR],
  };
}

export default function EditBADialog({
  brandAmbassador,
  open,
  onOpenChange,
  onSuccess,
}: EditBADialogProps) {
  const [formData, setFormData] = useState(() => buildInitialForm(brandAmbassador));
  const [partners, setPartners] = useState<Partner[]>([]);
  const [loadingPartners, setLoadingPartners] = useState(false);
  const [loadingRoles, setLoadingRoles] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const { isBootstrap, loading: bootstrapLoading } = useIsBootstrap();
  const isRootUser = brandAmbassador.isBootstrapUser === true;

  // Load partners + roles when dialog opens for a given BA
  useEffect(() => {
    if (!open) {
      return;
    }

    let cancelled = false;
    const initial = buildInitialForm(brandAmbassador);
    setFormData(initial);
    setPhoneError(getPhoneValidationError(initial.phoneNumber));
    setError(null);

    const load = async () => {
      setLoadingPartners(true);
      setLoadingRoles(initial.isStaff);

      try {
        const partnersData = await getPartners();
        if (cancelled) return;
        setPartners(partnersData);
      } catch (err) {
        console.error('Failed to load partners:', err);
        if (!cancelled) {
          setError('Failed to load partners');
        }
      } finally {
        if (!cancelled) {
          setLoadingPartners(false);
        }
      }

      if (!initial.isStaff) {
        if (!cancelled) {
          setLoadingRoles(false);
        }
        return;
      }

      try {
        const roles = await getBrandAmbassadorRoles(brandAmbassador.id);
        if (cancelled) return;
        setFormData((prev) => ({
          ...prev,
          roles: roles.length > 0 ? roles : [ROLES.BRAND_AMBASSADOR],
        }));
      } catch (err) {
        console.error('Failed to load roles:', err);
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load roles');
          // Keep dialog usable with a safe default
          setFormData((prev) => ({
            ...prev,
            roles: prev.roles.length > 0 ? prev.roles : [ROLES.BRAND_AMBASSADOR],
          }));
        }
      } finally {
        if (!cancelled) {
          setLoadingRoles(false);
        }
      }
    };

    void load();

    return () => {
      cancelled = true;
    };
  }, [open, brandAmbassador.id, brandAmbassador.partnerId, brandAmbassador.isStaff, brandAmbassador.isActive, brandAmbassador.phoneNumber, brandAmbassador.perRegistrationRateCents]);

  const partnerOptions = useMemo(() => {
    const byId = new Map<number, Partner>();
    for (const partner of partners) {
      byId.set(Number(partner.id), partner);
    }
    // Always include the BA's current partner so the select can display it
    if (brandAmbassador.partner) {
      byId.set(Number(brandAmbassador.partner.id), {
        id: Number(brandAmbassador.partner.id),
        partnerName: brandAmbassador.partner.partnerName,
        isActive: brandAmbassador.partner.isActive,
      });
    } else if (!byId.has(Number(brandAmbassador.partnerId))) {
      byId.set(Number(brandAmbassador.partnerId), {
        id: Number(brandAmbassador.partnerId),
        partnerName: `Partner ${brandAmbassador.partnerId}`,
        isActive: true,
      });
    }
    return Array.from(byId.values()).filter(
      (partner) => partner.isActive || Number(partner.id) === Number(formData.partnerId),
    );
  }, [partners, brandAmbassador.partner, brandAmbassador.partnerId, formData.partnerId]);

  const handleStaffToggle = (checked: boolean) => {
    setFormData((prev) => ({
      ...prev,
      isStaff: checked,
      roles: checked ? prev.roles : [ROLES.BRAND_AMBASSADOR],
    }));
    setError(null);
  };

  const handleRoleToggle = (role: string, checked: boolean) => {
    if (!formData.isStaff && role === ROLES.BRAND_AMBASSADOR) {
      return;
    }

    if (!checked && formData.roles.length === 1) {
      setError('User must have at least one role');
      return;
    }

    setFormData((prev) => ({
      ...prev,
      roles: checked
        ? [...prev.roles, role]
        : prev.roles.filter((r) => r !== role),
    }));
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      if (formData.phoneNumber) {
        const phoneErr = getPhoneValidationError(formData.phoneNumber);
        if (phoneErr) {
          setPhoneError(phoneErr);
          setLoading(false);
          return;
        }
      }

      const roles = formData.isStaff ? formData.roles : [ROLES.BRAND_AMBASSADOR];
      if (roles.length === 0) {
        setError('User must have at least one role');
        setLoading(false);
        return;
      }

      const updateData: {
        partnerId?: number;
        phoneNumber?: string;
        perRegistrationRateShillings?: number;
        isActive?: boolean;
        isStaff?: boolean;
        roles?: string[];
      } = {};

      if (formData.partnerId !== Number(brandAmbassador.partnerId)) {
        updateData.partnerId = formData.partnerId;
      }

      const originalNationalPhone = toNationalPhoneNumber(brandAmbassador.phoneNumber);
      if (formData.phoneNumber !== originalNationalPhone) {
        updateData.phoneNumber = formData.phoneNumber || undefined;
      }

      const rateShillings = parseFloat(formData.perRegistrationRateShillings) || 0;
      const currentRateShillings = brandAmbassador.perRegistrationRateCents
        ? brandAmbassador.perRegistrationRateCents / 100
        : 0;

      if (Math.abs(rateShillings - currentRateShillings) > 0.01) {
        updateData.perRegistrationRateShillings = rateShillings;
      }

      if (!isRootUser && formData.isActive !== brandAmbassador.isActive) {
        updateData.isActive = formData.isActive;
      }

      if (formData.isStaff !== (brandAmbassador.isStaff === true)) {
        updateData.isStaff = formData.isStaff;
      }

      updateData.roles = roles;

      await updateBrandAmbassador(brandAmbassador.id, updateData);

      onSuccess();
      onOpenChange(false);
    } catch (err) {
      console.error('Error updating brand ambassador:', err);
      if (err instanceof Error) {
        Sentry.captureException(err, {
          tags: {
            component: 'EditBADialog',
            action: 'update_brand_ambassador',
          },
          extra: {
            baId: brandAmbassador.id,
          },
        });
      }
      setError(err instanceof Error ? err.message : 'Failed to update brand ambassador');
    } finally {
      setLoading(false);
    }
  };

  const partnerSelectValue = Number.isFinite(formData.partnerId)
    ? formData.partnerId.toString()
    : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit Brand Ambassador</DialogTitle>
          <DialogDescription>Update brand ambassador information</DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {error && (
            <div className="bg-destructive/15 text-destructive text-sm p-3 rounded-md">
              {error}
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="displayName">Display Name</Label>
            <Input
              id="displayName"
              value={brandAmbassador.displayName ?? 'N/A'}
              disabled
              className="bg-muted"
            />
            <p className="text-sm text-muted-foreground">
              Display name cannot be changed
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="partnerId">Partner *</Label>
            <Select
              value={partnerSelectValue}
              onValueChange={(value) =>
                setFormData({ ...formData, partnerId: parseInt(value, 10) })
              }
              disabled={loadingPartners && partnerOptions.length === 0}
            >
              <SelectTrigger>
                <SelectValue
                  placeholder={loadingPartners ? 'Loading partners...' : 'Select a partner'}
                />
              </SelectTrigger>
              <SelectContent>
                {partnerOptions.map((partner) => (
                  <SelectItem key={partner.id} value={partner.id.toString()}>
                    {partner.partnerName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="phoneNumber">Phone Number</Label>
            <Input
              id="phoneNumber"
              value={formData.phoneNumber}
              onChange={(e) => {
                const formatted = formatPhoneNumber(e.target.value);
                setFormData({ ...formData, phoneNumber: formatted });
                setPhoneError(getPhoneValidationError(formatted));
              }}
              placeholder="01XXXXXXXX or 07XXXXXXXX"
              maxLength={10}
            />
            {phoneError && (
              <p className="text-sm text-destructive">{phoneError}</p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="perRegistrationRateShillings">Rate per Registration (KSh)</Label>
            <Input
              id="perRegistrationRateShillings"
              type="number"
              value={formData.perRegistrationRateShillings}
              onChange={(e) =>
                setFormData({ ...formData, perRegistrationRateShillings: e.target.value })
              }
              placeholder="200"
              min="0"
            />
            <p className="text-sm text-muted-foreground">
              Rate in Kenyan Shillings per successful registration
            </p>
          </div>

          <div className="flex items-center space-x-2 rounded-md border p-3">
            <Checkbox
              id="isStaff"
              checked={formData.isStaff}
              onCheckedChange={(checked) => handleStaffToggle(checked === true)}
            />
            <div className="space-y-0.5">
              <Label htmlFor="isStaff" className="text-sm font-medium cursor-pointer">
                Is staff
              </Label>
              <p className="text-xs text-muted-foreground">
                Enable only for internal staff. Unlocks additional portal roles.
              </p>
            </div>
          </div>

          <div className="space-y-3">
            <Label>User Roles *</Label>
            {loadingRoles || bootstrapLoading ? (
              <div className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span className="text-sm text-muted-foreground">Loading roles...</span>
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  <div className="flex items-center space-x-2">
                    <Checkbox
                      id="brand_ambassador"
                      checked={formData.roles.includes(ROLES.BRAND_AMBASSADOR)}
                      onCheckedChange={(checked) =>
                        handleRoleToggle(ROLES.BRAND_AMBASSADOR, checked === true)
                      }
                      disabled={!formData.isStaff}
                    />
                    <Label htmlFor="brand_ambassador" className="text-sm font-normal">
                      Agent (can register customers)
                    </Label>
                  </div>
                  {formData.isStaff && (
                    <>
                      <div className="flex items-center space-x-2">
                        <Checkbox
                          id="customer_care"
                          checked={formData.roles.includes(ROLES.CUSTOMER_CARE)}
                          onCheckedChange={(checked) =>
                            handleRoleToggle(ROLES.CUSTOMER_CARE, checked === true)
                          }
                        />
                        <Label htmlFor="customer_care" className="text-sm font-normal">
                          Customer Care (search any customer; download statements)
                        </Label>
                      </div>
                      <div className="flex items-center space-x-2">
                        <Checkbox
                          id="registration_admin"
                          checked={formData.roles.includes(ROLES.REGISTRATION_ADMIN)}
                          onCheckedChange={(checked) =>
                            handleRoleToggle(ROLES.REGISTRATION_ADMIN, checked === true)
                          }
                        />
                        <Label htmlFor="registration_admin" className="text-sm font-normal">
                          Registration Admin (can manage Agents and resolve MRs)
                        </Label>
                      </div>
                      <div className="flex items-center space-x-2">
                        <Checkbox
                          id="requisition"
                          checked={formData.roles.includes(ROLES.REQUISITION)}
                          onCheckedChange={(checked) =>
                            handleRoleToggle(ROLES.REQUISITION, checked === true)
                          }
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
                            onCheckedChange={(checked) =>
                              handleRoleToggle(ROLES.SETUP_ADMIN, checked === true)
                            }
                          />
                          <Label htmlFor="setup_admin" className="text-sm font-normal">
                            Setup Admin (can configure packages, pricing, and activation)
                          </Label>
                        </div>
                      )}
                    </>
                  )}
                </div>
                <p className="text-sm text-muted-foreground">
                  {formData.isStaff
                    ? 'Staff may hold one or more roles. Agent is optional. CEO and finance are assigned outside this screen.'
                    : 'Agents always have the Agent role. Turn on Is staff to assign internal roles.'}
                </p>
              </>
            )}
          </div>

          <div className="flex items-center justify-between space-x-2 p-4 border rounded-md">
            <div className="space-y-0.5">
              <Label htmlFor="isActive" className="text-base">
                Status
              </Label>
              <p className="text-sm text-muted-foreground">
                {isRootUser
                  ? 'Root user status cannot be changed'
                  : formData.isActive
                    ? 'Brand Ambassador is active and can log in'
                    : 'Brand Ambassador is inactive and cannot log in'}
              </p>
            </div>
            <Switch
              id="isActive"
              checked={formData.isActive}
              onCheckedChange={(checked) => setFormData({ ...formData, isActive: checked })}
              disabled={isRootUser}
            />
          </div>

          <div className="flex gap-4 pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={loading}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={loading || loadingRoles}>
              {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save Changes
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
