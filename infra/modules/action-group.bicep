import { tags } from '../common/common.bicep'

param opsEmail string

resource group 'Microsoft.Insights/actionGroups@2023-01-01' = {
  name: 'ag-loveiq-ops'
  location: 'global'
  tags: tags
  properties: {
    groupShortName: 'loveiq-ops'
    enabled: true
    emailReceivers: [
      {
        name: 'ops-email'
        emailAddress: opsEmail
        useCommonAlertSchema: true
      }
    ]
  }
}

output id string = group.id
