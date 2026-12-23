import { type CSSProperties, useState } from 'react'
import { companyLetters, logoLayout } from '../../../shared/companyAvatar'
import { isCompanyLogo } from '../../../shared/directory'
import { initials } from '../../../shared/people'

export function PersonAvatar({ person }: { person: { name: string } }) {
  return <span className="person-initials people-avatar" aria-hidden="true">{/^[A-Z]{2}$/.test(person.name) ? person.name : initials(person.name)}</span>
}

type Company = { name: string; picture: string | null; domains?: string[] }
type Layout = ReturnType<typeof logoLayout>

// Keep sampling bounded even for a PNG restored from an older backup.
function measureLogo(image: HTMLImageElement): Layout | undefined {
  const { naturalWidth: w, naturalHeight: h } = image
  const scale = Math.min(1, 96 / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return
  try {
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    return logoLayout(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)
  } catch { return undefined } // If pixels can't be read, keep the original image.
}

export function CompanyAvatar({ company, size = 28, domain = company.domains?.[0] }: {
  company: Company; size?: 16 | 20 | 22 | 28 | 36; domain?: string
}) {
  const [loaded, setLoaded] = useState<{ picture: string; layout: Layout }>()
  const { picture } = company
  const layout = loaded?.picture === picture ? loaded.layout : undefined
  const box = { width: size, height: size }
  const className = 'person-initials people-avatar people-company-avatar'
  if (isCompanyLogo(picture) && layout !== null) {
    return <span className={className} aria-hidden="true" data-logo={layout?.tone ?? 'loading'}
      style={{ ...box, '--logo-tint': layout?.tint } as CSSProperties}>
      <img key={picture} data-testid="company-logo" alt="" draggable={false} src={picture}
        style={layout && { width: layout.width + '%', height: layout.height + '%', left: layout.left + '%', top: layout.top + '%' }}
        onLoad={event => {
          const result = measureLogo(event.currentTarget)
          if (result !== undefined) setLoaded({ picture, layout: result })
        }} onError={() => setLoaded({ picture, layout: null })} />
    </span>
  }
  const { text, double, light, dark } = companyLetters(company.name, domain, size)
  return <span className={className} aria-hidden="true" data-testid="company-letters" dir="auto"
    style={{ ...box, '--letter-light': light, '--letter-dark': dark, fontSize: Math.round(size * (double ? 0.395 : 0.505)),
      letterSpacing: double ? '-.045em' : '-.025em' } as CSSProperties}>{text}</span>
}
