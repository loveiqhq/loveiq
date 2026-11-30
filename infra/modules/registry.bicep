import { tags, registryName } from '../common/common.bicep'

param location string

resource acr 'Microsoft.ContainerRegistry/registries@2025-04-01' = {
  name: registryName()
  location: location
  tags: tags
  sku: { name: 'Basic' }
  properties: {
    adminUserEnabled: false
    anonymousPullEnabled: false
    publicNetworkAccess: 'Enabled'
  }
}

output loginServer string = acr.properties.loginServer
