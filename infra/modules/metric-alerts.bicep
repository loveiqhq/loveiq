// One static-threshold metric alert per entry of `alerts` on a single resource.
import { tags } from '../common/common.bicep'

type alertDef = {
  name: string
  description: string
  metricName: string
  metricNamespace: string
  operator: 'GreaterThan' | 'LessThan'
  threshold: int
  severity: 0 | 1 | 2 | 3 | 4
}

param scopeId string
param actionGroupId string
param alerts alertDef[]

resource alert 'Microsoft.Insights/metricAlerts@2026-01-01' = [
  for a in alerts: {
    name: a.name
    location: 'global'
    tags: tags
    properties: {
      description: a.description
      severity: a.severity
      enabled: true
      scopes: [scopeId]
      evaluationFrequency: 'PT5M'
      windowSize: 'PT15M'
      criteria: {
        'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
        allOf: [
          {
            name: 'criterion'
            criterionType: 'StaticThresholdCriterion'
            metricName: a.metricName
            metricNamespace: a.metricNamespace
            operator: a.operator
            threshold: a.threshold
            timeAggregation: 'Average'
          }
        ]
      }
      actions: [{ actionGroupId: actionGroupId }]
    }
  }
]
