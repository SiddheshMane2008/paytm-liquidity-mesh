'use client'

// Decoupled from @payloadcms/figma; Next.js uses images.unoptimized=true locally.
export default function imageLoader({ src }: { src: string }): string {
  return src
}
