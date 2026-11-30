import { tags } from '../common/common.bicep'

param stage string
param location string
param skuName string
@allowed(['Burstable', 'GeneralPurpose', 'MemoryOptimized'])
param skuTier string
param storageSizeGB int = 32
param backupRetentionDays int
param delegatedSubnetId string
param privateDnsZoneId string
param adminLogin string = 'loveiqadmin'
@secure()
@minLength(24)
param adminPassword string
// pg_cron runs jobs in this one database.
param cronDatabase string = 'postgres'

// Names as the azure.extensions allow-list expects them (uppercase, uuid-ossp with a hyphen).
// https://learn.microsoft.com/azure/postgresql/extensions/how-to-allow-extensions
var allowedExtensions = 'VECTOR,PG_CRON,PGCRYPTO,UUID-OSSP,PG_TRGM,CITEXT,UNACCENT,PG_STAT_STATEMENTS'

resource server 'Microsoft.DBforPostgreSQL/flexibleServers@2025-08-01' = {
  name: 'psql-loveiq-${stage}'
  location: location
  tags: tags
  sku: {
    name: skuName
    tier: skuTier
  }
  properties: {
    version: '17'
    administratorLogin: adminLogin
    administratorLoginPassword: adminPassword
    authConfig: {
      activeDirectoryAuth: 'Disabled'
      passwordAuth: 'Enabled'
    }
    storage: {
      storageSizeGB: storageSizeGB
      autoGrow: 'Disabled'
    }
    backup: {
      backupRetentionDays: backupRetentionDays
      geoRedundantBackup: 'Disabled'
    }
    highAvailability: { mode: 'Disabled' }
    network: {
      publicNetworkAccess: 'Disabled'
      delegatedSubnetResourceId: delegatedSubnetId
      privateDnsZoneArmResourceId: privateDnsZoneId
    }
  }
}

// Server parameters must be written one at a time.
resource extensions 'Microsoft.DBforPostgreSQL/flexibleServers/configurations@2025-08-01' = {
  parent: server
  name: 'azure.extensions'
  properties: { value: allowedExtensions, source: 'user-override' }
}

resource preload 'Microsoft.DBforPostgreSQL/flexibleServers/configurations@2025-08-01' = {
  parent: server
  name: 'shared_preload_libraries'
  dependsOn: [extensions]
  properties: { value: 'pg_cron,pg_stat_statements', source: 'user-override' }
}

resource cronDb 'Microsoft.DBforPostgreSQL/flexibleServers/configurations@2025-08-01' = {
  parent: server
  name: 'cron.database_name'
  dependsOn: [preload]
  properties: { value: cronDatabase, source: 'user-override' }
}

resource noDelete 'Microsoft.Authorization/locks@2020-05-01' = {
  scope: server
  name: 'lock-no-delete'
  properties: {
    level: 'CanNotDelete'
    notes: 'Production data. Remove only deliberately.'
  }
}

output id string = server.id
output name string = server.name
