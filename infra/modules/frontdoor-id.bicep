// Runs in rg-loveiq-shared. Reads the Front Door profile's ID (the value of X-Azure-FDID) so the
// stage stacks can hand it to the host without anyone copying it by hand.
resource profile 'Microsoft.Cdn/profiles@2025-06-01' existing = {
  name: 'afd-loveiq'
}

output frontDoorId string = profile.properties.frontDoorId
