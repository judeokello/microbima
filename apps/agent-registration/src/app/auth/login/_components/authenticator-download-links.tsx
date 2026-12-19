'use client'

import { siApple, siGoogleauthenticator, siGoogleplay } from 'simple-icons'
import { SimpleIcon } from '@/components/simple-icon'

const AUTHENTICATOR_APPS = [
  {
    name: 'Google Authenticator',
    icon: (
      <SimpleIcon
        icon={siGoogleauthenticator}
        className="size-6"
        style={{ fill: `#${siGoogleauthenticator.hex}` }}
      />
    ),
    playStoreUrl:
      'https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2',
    appStoreUrl: 'https://apps.apple.com/app/google-authenticator/id388497605',
  },
  {
    name: 'Microsoft Authenticator',
    icon: <MicrosoftAuthenticatorIcon />,
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.azure.authenticator',
    appStoreUrl: 'https://apps.apple.com/app/microsoft-authenticator/id983156458',
  },
] as const

function MicrosoftAuthenticatorIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-6" aria-hidden="true" focusable="false">
      <rect x="2" y="2" width="9" height="9" fill="#F25022" />
      <rect x="13" y="2" width="9" height="9" fill="#7FBA00" />
      <rect x="2" y="13" width="9" height="9" fill="#00A4EF" />
      <rect x="13" y="13" width="9" height="9" fill="#FFB900" />
    </svg>
  )
}

function StoreLink({
  href,
  label,
  icon,
}: {
  href: string
  label: string
  icon: typeof siGoogleplay
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={label}
      aria-label={label}
      className="inline-flex h-9 w-9 items-center justify-center rounded-md border bg-background hover:bg-muted"
    >
      <SimpleIcon icon={icon} className="size-5" />
    </a>
  )
}

export function AuthenticatorDownloadLinks() {
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">
        Need an authenticator app? Download Google Authenticator or Microsoft Authenticator:
      </p>
      <div className="space-y-2">
        {AUTHENTICATOR_APPS.map((app) => (
          <div
            key={app.name}
            className="flex items-center justify-between gap-3 rounded-md bg-muted/50 px-3 py-2"
          >
            <div className="flex items-center gap-2">
              {app.icon}
              <span className="text-sm font-medium">{app.name}</span>
            </div>
            <div className="flex items-center gap-2">
              <StoreLink
                href={app.playStoreUrl}
                label={`${app.name} on Google Play`}
                icon={siGoogleplay}
              />
              <StoreLink
                href={app.appStoreUrl}
                label={`${app.name} on the App Store`}
                icon={siApple}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
