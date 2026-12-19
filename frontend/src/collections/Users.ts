import type { Access, CollectionConfig } from 'payload'
import { shouldUseSecureCookie } from '../lib/env'
import { isInternalRequest, isPayloadAdmin } from '../lib/internal-context'

const readOwnOrAdmin: Access = ({ req }) => {
  if (isInternalRequest(req) || isPayloadAdmin(req)) return true
  if (req.user?.collection === 'users') {
    return { id: { equals: req.user.id } }
  }
  return false
}

export const Users: CollectionConfig = {
  slug: 'users',
  admin: {
    useAsTitle: 'email',
  },
  auth: {
    tokenExpiration: 7200, // 2h session expiry
    // Higher attempt threshold prevents accidental jury demo lockouts while rate-limiter (20/min) blocks brute force.
    maxLoginAttempts: 20,
    lockTime: 60_000,
    cookies: {
      sameSite: 'Lax',
      secure: shouldUseSecureCookie(),
    },
  },
  access: {
    create: ({ req }) => isInternalRequest(req) || isPayloadAdmin(req),
    read: readOwnOrAdmin,
    update: readOwnOrAdmin,
    delete: ({ req }) => isPayloadAdmin(req),
  },
  fields: [
    {
      name: 'role',
      type: 'select',
      required: true,
      defaultValue: 'NRI',
      saveToJWT: true,
      options: [
        { label: 'NRI', value: 'NRI' },
        { label: 'SMB', value: 'SMB' },
      ],
      access: {
        create: ({ req }) => isInternalRequest(req) || isPayloadAdmin(req),
        update: ({ req }) => isPayloadAdmin(req),
      },
    },
    {
      name: 'displayName',
      type: 'text',
      required: true,
    },
    {
      name: 'homeCorridor',
      type: 'select',
      required: true,
      defaultValue: 'AED',
      options: ['AED', 'SGD', 'SAR', 'IDR'],
    },
    {
      name: 'isDemo',
      type: 'checkbox',
      defaultValue: false,
      access: {
        create: ({ req }) => isInternalRequest(req) || isPayloadAdmin(req),
        update: ({ req }) => isPayloadAdmin(req),
      },
    },
    {
      name: 'isSimulated',
      type: 'checkbox',
      defaultValue: true,
      access: {
        create: ({ req }) => isInternalRequest(req) || isPayloadAdmin(req),
        update: () => false,
      },
    },
    {
      name: 'kycStatus',
      type: 'select',
      defaultValue: 'simulated_verified',
      options: ['simulated_verified'],
      access: {
        create: ({ req }) => isInternalRequest(req) || isPayloadAdmin(req),
        update: ({ req }) => isPayloadAdmin(req),
      },
    },
  ],
  versions: false,
}
