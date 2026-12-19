import type { Access, CollectionConfig } from 'payload'
import { shouldUseSecureCookie } from '../lib/env'

const isPayloadAdmin: Access = ({ req }) => req.user?.collection === 'admins'

export const Admins: CollectionConfig = {
  slug: 'admins',
  access: {
    create: () => false,
    delete: isPayloadAdmin,
    read: isPayloadAdmin,
    update: isPayloadAdmin,
  },
  admin: {
    useAsTitle: 'email',
  },
  auth: {
    tokenExpiration: 7200,
    maxLoginAttempts: 20,
    lockTime: 60_000,
    cookies: {
      sameSite: 'Lax',
      secure: shouldUseSecureCookie(),
    },
  },
  fields: [
    // Email added by default
    // Add more fields as needed
  ],
  versions: false,
}
