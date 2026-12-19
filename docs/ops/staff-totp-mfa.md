# Staff TOTP multi-factor authentication

Staff portal users must complete authenticator-app (TOTP) 2FA. Non-staff agents and member PIN login are unchanged.

## Enable TOTP on each environment

Local Supabase (`supabase/config.toml`):

```toml
[auth.mfa.totp]
enroll_enabled = true
verify_enabled = true
```

Restart local Supabase after changing those flags.

Hosted projects (staging and production):

1. Open the Supabase Dashboard for the project.
2. Go to **Authentication** → **Multi-Factor**.
3. Turn **TOTP enroll** and **TOTP verify** on.
4. Leave phone MFA off.

The app still decides who must enroll. Enabling TOTP on the project does not change the login page by itself.

## Who must use 2FA

Required when the Auth user has any of these roles:

- `registration_admin`
- `setup_admin`
- `customer_care`
- `requisition`
- `ceo`
- `finance`

Not required:

- Agents whose only portal role is `brand_ambassador`
- Members on `/self/customer`

## Lost authenticator

A registration admin can reset TOTP from **Agent Management** → key icon (**Change Password**) → **Reset authenticator**. The staff user enrolls a new authenticator on the next login.
