// Public DNS zones. Records are migrated later, zone by zone; delegation (NS) is set at each
// registrar by hand. CanNotDelete locks: losing a zone would take the domain down.
import { tags } from '../common/common.bicep'

param zones array

resource zone 'Microsoft.Network/dnsZones@2018-05-01' = [
  for z in zones: {
    name: z
    location: 'global'
    tags: tags
  }
]

resource noDelete 'Microsoft.Authorization/locks@2020-05-01' = [
  for (z, i) in zones: {
    scope: zone[i]
    name: 'lock-no-delete'
    properties: {
      level: 'CanNotDelete'
      notes: 'DNS zone for ${z}'
    }
  }
]
