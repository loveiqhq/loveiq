// Immutable database backups. Version-level WORM: every new blob version is immutable for 28 days
// (state Locked cannot be shortened or removed, ever). Lifecycle deletes after 30 days, once the
// lock has expired. No shared keys; writers authenticate with Entra roles.
import { tags, storageName } from '../common/common.bicep'

param location string
@allowed(['Locked', 'Unlocked'])
param immutabilityState string = 'Locked'
param immutabilityDays int = 28
param expireAfterDays int = 30

resource account 'Microsoft.Storage/storageAccounts@2025-01-01' = {
  name: storageName('backup')
  location: location
  tags: tags
  kind: 'StorageV2'
  sku: { name: 'Standard_ZRS' }
  properties: {
    allowSharedKeyAccess: false
    allowBlobPublicAccess: false
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    defaultToOAuthAuthentication: true
    immutableStorageWithVersioning: {
      enabled: true
      immutabilityPolicy: {
        state: immutabilityState
        immutabilityPeriodSinceCreationInDays: immutabilityDays
        allowProtectedAppendWrites: false
      }
    }
  }
}

resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2025-01-01' = {
  parent: account
  name: 'default'
  properties: {
    isVersioningEnabled: true
    deleteRetentionPolicy: { enabled: true, days: 7 }
  }
}

resource dbBackups 'Microsoft.Storage/storageAccounts/blobServices/containers@2025-01-01' = {
  parent: blobService
  name: 'db-backups'
  properties: {
    publicAccess: 'None'
    immutableStorageWithVersioning: { enabled: true }
  }
}

resource lifecycle 'Microsoft.Storage/storageAccounts/managementPolicies@2025-01-01' = {
  parent: account
  name: 'default'
  properties: {
    policy: {
      rules: [
        {
          name: 'expire-db-backups'
          enabled: true
          type: 'Lifecycle'
          definition: {
            filters: {
              blobTypes: ['blockBlob']
              prefixMatch: ['db-backups/']
            }
            actions: {
              baseBlob: { delete: { daysAfterModificationGreaterThan: expireAfterDays } }
              version: { delete: { daysAfterCreationGreaterThan: expireAfterDays } }
            }
          }
        }
      ]
    }
  }
}

resource noDelete 'Microsoft.Authorization/locks@2020-05-01' = {
  scope: account
  name: 'lock-no-delete'
  properties: {
    level: 'CanNotDelete'
    notes: 'Backups must survive mistakes. Remove only deliberately (Phase 11 decommission).'
  }
}
