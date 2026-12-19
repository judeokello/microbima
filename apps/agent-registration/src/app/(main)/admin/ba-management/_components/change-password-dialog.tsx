'use client';

import { useState } from 'react';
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
import { Loader2 } from 'lucide-react';
import { resetBrandAmbassadorMfa, updateBrandAmbassadorPassword } from '@/lib/api';
import * as Sentry from '@sentry/nextjs';

interface ChangePasswordDialogProps {
  brandAmbassadorId: string;
  brandAmbassadorName: string;
  isStaff: boolean;
  mfaEnrolled: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}

export default function ChangePasswordDialog({
  brandAmbassadorId,
  brandAmbassadorName,
  isStaff,
  mfaEnrolled,
  open,
  onOpenChange,
  onSuccess,
}: ChangePasswordDialogProps) {
  const [formData, setFormData] = useState({
    password: '',
    confirmPassword: '',
  });
  const [loading, setLoading] = useState(false);
  const [resettingMfa, setResettingMfa] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [enrolled, setEnrolled] = useState(mfaEnrolled);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setPasswordError(null);

    // Validate passwords match
    if (formData.password !== formData.confirmPassword) {
      setPasswordError('Passwords do not match');
      setLoading(false);
      return;
    }

    // Validate password length
    if (formData.password.length < 6) {
      setPasswordError('Password must be at least 6 characters long');
      setLoading(false);
      return;
    }

    try {
      await updateBrandAmbassadorPassword(brandAmbassadorId, formData.password);
      onSuccess();
      onOpenChange(false);
      // Reset form
      setFormData({ password: '', confirmPassword: '' });
    } catch (err) {
      console.error('Error updating password:', err);
      // Report error to Sentry
      if (err instanceof Error) {
        Sentry.captureException(err, {
          tags: {
            component: 'ChangePasswordDialog',
            action: 'update_password',
          },
          extra: {
            baId: brandAmbassadorId,
          },
        });
      }
      setError(err instanceof Error ? err.message : 'Failed to update password');
    } finally {
      setLoading(false);
    }
  };

  const handleResetMfa = async () => {
    const confirmed = window.confirm(
      `Reset authenticator for ${brandAmbassadorName}? They will set up two-factor authentication again on next login.`,
    );
    if (!confirmed) {
      return;
    }

    setResettingMfa(true);
    setError(null);
    try {
      await resetBrandAmbassadorMfa(brandAmbassadorId);
      setEnrolled(false);
      onSuccess();
    } catch (err) {
      console.error('Error resetting authenticator:', err);
      if (err instanceof Error) {
        Sentry.captureException(err, {
          tags: {
            component: 'ChangePasswordDialog',
            action: 'reset_mfa',
          },
          extra: {
            baId: brandAmbassadorId,
          },
        });
      }
      setError(err instanceof Error ? err.message : 'Failed to reset authenticator');
    } finally {
      setResettingMfa(false);
    }
  };

  const handleOpenChange = (newOpen: boolean) => {
    if (!newOpen) {
      // Reset form when closing
      setFormData({ password: '', confirmPassword: '' });
      setError(null);
      setPasswordError(null);
      setEnrolled(mfaEnrolled);
    } else {
      setEnrolled(mfaEnrolled);
    }
    onOpenChange(newOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Change Password</DialogTitle>
          <DialogDescription>
            Update the password for {brandAmbassadorName}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="bg-destructive/15 text-destructive text-sm p-3 rounded-md">
              {error}
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="password">New Password *</Label>
            <Input
              id="password"
              type="password"
              value={formData.password}
              onChange={(e) => setFormData({ ...formData, password: e.target.value })}
              placeholder="Enter new password"
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="confirmPassword">Confirm Password *</Label>
            <Input
              id="confirmPassword"
              type="password"
              value={formData.confirmPassword}
              onChange={(e) => setFormData({ ...formData, confirmPassword: e.target.value })}
              placeholder="Confirm new password"
              required
            />
            {passwordError && (
              <p className="text-sm text-destructive">{passwordError}</p>
            )}
          </div>

          <p className="text-sm text-muted-foreground">
            Password must be at least 6 characters long. No email notification will be sent.
          </p>

          <div className="flex gap-4 pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenChange(false)}
              disabled={loading || resettingMfa}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={loading || resettingMfa}>
              {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Update Password
            </Button>
          </div>
        </form>

        {isStaff && (
          <div className="space-y-3 border-t pt-4">
            <div>
              <p className="text-sm font-medium">Two-factor authentication</p>
              <p className="text-sm text-muted-foreground">
                {enrolled ? 'Enrolled' : 'Not enrolled'}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleResetMfa()}
              disabled={!enrolled || loading || resettingMfa}
            >
              {resettingMfa && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Reset authenticator
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
