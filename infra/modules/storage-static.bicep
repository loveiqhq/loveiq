// Static assets served by Front Door (/_next/static/*). Front Door Standard has no Private Link
// to storage, so the `static` container is anonymously readable. Nothing else is: the account has
// no shared keys, and every other container stays private. Only public build output belongs here.
import { tags, storageName } from '../common/common.bicep'

param location string

resource account 'Microsoft.Storage/storageAccounts@2025-01-01' = {
  name: storageName('static')
  location: location
  tags: tags
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: {
    allowSharedKeyAccess: false
    allowBlobPublicAccess: true
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    defaultToOAuthAuthentication: true
    accessTier: 'Hot'
  }
}

resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2025-01-01' = {
  parent: account
  name: 'default'
}

resource staticContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2025-01-01' = {
  parent: blobService
  name: 'static'
  properties: { publicAccess: 'Blob' }
}

output blobHost string = replace(replace(account.properties.primaryEndpoints.blob, 'https://', ''), '/', '')
