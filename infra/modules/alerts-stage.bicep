// VM and PostgreSQL alerts for one stage. Thresholds are first guesses: tune after the spike.
param stage string
param vmId string
param postgresId string
param actionGroupId string
param maxConnectionsAlert int

module vmAlerts 'metric-alerts.bicep' = {
  name: 'alerts-vm-${stage}'
  params: {
    scopeId: vmId
    actionGroupId: actionGroupId
    alerts: [
      {
        name: 'alert-${stage}-vm-availability'
        description: 'Host VM is not available.'
        metricName: 'VmAvailabilityMetric'
        metricNamespace: 'Microsoft.Compute/virtualMachines'
        operator: 'LessThan'
        threshold: 1
        severity: 0
      }
      {
        name: 'alert-${stage}-vm-cpu'
        description: 'Host VM CPU above 85% for 15 minutes.'
        metricName: 'Percentage CPU'
        metricNamespace: 'Microsoft.Compute/virtualMachines'
        operator: 'GreaterThan'
        threshold: 85
        severity: 2
      }
    ]
  }
}

module pgAlerts 'metric-alerts.bicep' = {
  name: 'alerts-pg-${stage}'
  params: {
    scopeId: postgresId
    actionGroupId: actionGroupId
    alerts: [
      {
        name: 'alert-${stage}-pg-cpu'
        description: 'PostgreSQL CPU above 85% for 15 minutes.'
        metricName: 'cpu_percent'
        metricNamespace: 'Microsoft.DBforPostgreSQL/flexibleServers'
        operator: 'GreaterThan'
        threshold: 85
        severity: 2
      }
      {
        name: 'alert-${stage}-pg-memory'
        description: 'PostgreSQL memory above 85%.'
        metricName: 'memory_percent'
        metricNamespace: 'Microsoft.DBforPostgreSQL/flexibleServers'
        operator: 'GreaterThan'
        threshold: 85
        severity: 2
      }
      {
        name: 'alert-${stage}-pg-storage'
        description: 'PostgreSQL storage above 80% (autogrow is off).'
        metricName: 'storage_percent'
        metricNamespace: 'Microsoft.DBforPostgreSQL/flexibleServers'
        operator: 'GreaterThan'
        threshold: 80
        severity: 1
      }
      {
        name: 'alert-${stage}-pg-connections'
        description: 'PostgreSQL connections close to the limit.'
        metricName: 'active_connections'
        metricNamespace: 'Microsoft.DBforPostgreSQL/flexibleServers'
        operator: 'GreaterThan'
        threshold: maxConnectionsAlert
        severity: 2
      }
    ]
  }
}
