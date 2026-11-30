import { describe, expect, it } from "vitest";

import { compileStack, ofType, roleGuid, type Res } from "./arm";

const shared = compileStack("shared");
const prod = compileStack("prod");
const staging = compileStack("staging");

const ROLE = {
  acrPull: "7f951dda-4ed3-4680-a7ca-43fe172d538d",
  acrPush: "8311e382-0749-4cb8-b61a-304f252e45ec",
  keyVaultSecretsUser: "4633458b-17de-408a-b874-0445c86b69e6",
  blobReader: "2a2b9908-6ea1-4ae2-8e65-a410df84e7d1",
  blobContributor: "ba92f5b4-2d11-453d-a403-e96b0029c9fe",
  queueProcessor: "8a0f0c08-91a1-4084-bc3d-661d67233fed",
  queueSender: "c6a89b2d-59bc-44d0-9896-0f6e12d7b80a",
  dnsZoneContributor: "befefa01-2a29-4197-83a8-272ff33ce314",
  contributor: "b24988ac-6180-42a0-ab88-20f7382dd24c",
  owner: "8e3af657-a8ff-443c-a75c-2fe8c4bcb635",
  userAccessAdmin: "18d7d88d-d35e-4fb5-a5c3-7773c20a72d9",
  rbacAdmin: "f58310d9-a9f6-439a-9e8d-f62e7b41a168",
};

const one = (rs: Res[], symbolic: string, module?: string) => {
  const hits = rs.filter((r) => r.symbolic === symbolic && (!module || r.path.at(-1) === module));
  expect(hits, `${symbolic} in ${module ?? "any module"}`).toHaveLength(1);
  return hits[0];
};
const inModule = (rs: Res[], module: string) => rs.filter((r) => r.path.at(-1) === module);
const grants = (rs: Res[]) => ofType(rs, "Microsoft.Authorization/roleAssignments");

describe("network", () => {
  for (const [name, rs] of [
    ["prod", prod],
    ["staging", staging],
  ] as const) {
    it(`${name}: NSG lets only Front Door in on 443 (plus the Azure platform), no SSH`, () => {
      const nsg = ofType(rs, "Microsoft.Network/networkSecurityGroups");
      expect(nsg).toHaveLength(1);
      const rules = nsg[0].body.properties.securityRules.map((r: any) => r.properties);
      const allows = rules.filter((r: any) => r.access === "Allow");
      expect(allows.map((r: any) => [r.sourceAddressPrefix, r.destinationPortRange])).toEqual([
        ["AzureFrontDoor.Backend", "443"],
        ["168.63.129.16/32", "*"],
      ]);
      expect(allows[0]).toMatchObject({ direction: "Inbound", protocol: "Tcp" });
      expect(JSON.stringify(rules)).not.toMatch(/"22"|\*\/0|0\.0\.0\.0\/0|Internet/);
      // The explicit deny beats the default AllowVnetInBound (65000).
      const deny = rules.find((r: any) => r.access === "Deny");
      expect(deny).toMatchObject({
        direction: "Inbound",
        sourceAddressPrefix: "*",
        destinationPortRange: "*",
      });
      expect(deny.priority).toBeLessThan(65000);
    });

    it(`${name}: has a PostgreSQL-delegated subnet`, () => {
      const vnet = one(rs, "vnet");
      const delegated = vnet.body.properties.subnets.filter(
        (s: any) => s.properties.delegations?.length
      );
      expect(delegated).toHaveLength(1);
      expect(delegated[0].properties.delegations[0].properties.serviceName).toBe(
        "Microsoft.DBforPostgreSQL/flexibleServers"
      );
    });
  }
});

describe("host VM", () => {
  for (const [name, rs] of [
    ["prod", prod],
    ["staging", staging],
  ] as const) {
    it(`${name}: Arm B2pls_v2, Ubuntu 24.04 arm64, 32 GiB Premium SSD, key-only login, static IP`, () => {
      const vm = one(rs, "vm").body.properties;
      expect(vm.hardwareProfile.vmSize).toBe("Standard_B2pls_v2");
      expect(vm.storageProfile.imageReference).toMatchObject({
        publisher: "Canonical",
        offer: "ubuntu-24_04-lts",
        sku: "server-arm64",
      });
      expect(vm.storageProfile.osDisk.diskSizeGB).toBe(32);
      expect(vm.storageProfile.osDisk.managedDisk.storageAccountType).toBe("Premium_LRS");
      expect(vm.osProfile.linuxConfiguration.disablePasswordAuthentication).toBe(true);
      expect(vm.osProfile.adminPassword).toBeUndefined();
      // Exactly one identity: the user-assigned host identity, no system-assigned one.
      const identity = one(rs, "vm").body.identity;
      expect(identity.type).toBe("UserAssigned");
      expect(Object.keys(identity.userAssignedIdentities)).toHaveLength(1);
      const ip = one(rs, "publicIp").body;
      expect(ip.sku.name).toBe("Standard");
      expect(ip.properties.publicIPAllocationMethod).toBe("Static");
    });
  }

  it("cloud-init installs Docker and the Azure CLI, then runs the bundle's install.sh", () => {
    const text = JSON.stringify(one(prod, "vm").body.properties.osProfile.customData);
    // customData is base64(<cloud-init>): decode what the template says by reading the source.
    expect(text).toContain("base64(");
    const src = require("node:fs").readFileSync(`${__dirname}/../modules/cloud-init.yaml`, "utf8");
    expect(src).toMatch(/docker\.io/);
    expect(src).toMatch(/azure-cli=/);
    expect(src).toMatch(/--container-name host-bundle --name latest\.zip/);
    expect(src).toMatch(/unzip .*\/opt\/loveiq\/host/);
    expect(src).toMatch(/bash \/opt\/loveiq\/host\/install\.sh/);
    expect(src).toMatch(/sha256sum -c/);
  });
});

describe("host.env", () => {
  const read = (f: string) =>
    require("node:fs").readFileSync(`${__dirname}/../${f}`, "utf8") as string;

  it("cloud-init writes exactly the keys infra/host/README.md documents (azure/host)", () => {
    const block = /path: \/etc\/loveiq\/host\.env[\s\S]*?content: \|\n([\s\S]*?)\n  - path/.exec(
      read("modules/cloud-init.yaml")
    )![1];
    const keys = block.split("\n").map((l) => l.trim().split("=")[0]);
    expect(keys).toEqual([
      "STAGE",
      "ACR_NAME",
      "KEY_VAULT_NAME",
      "OPS_STORAGE_ACCOUNT",
      "DEPLOY_QUEUE",
      "RESULTS_QUEUE",
      "HOST_CLIENT_ID",
      "FRONT_DOOR_ID",
      "ORIGIN_HOSTNAME",
      "ALLOWED_HOSTS",
      "AZURE_SUBSCRIPTION_ID",
      "DNS_RESOURCE_GROUP",
    ]);
    expect(block).toContain("DEPLOY_QUEUE=deploy-__STAGE__\n");
    expect(block).toContain("RESULTS_QUEUE=deploy-__STAGE__-results\n");
  });

  it("every placeholder in cloud-init has a value in host-vm.bicep", () => {
    const yaml = read("modules/cloud-init.yaml");
    const bicep = read("modules/host-vm.bicep");
    for (const ph of new Set(yaml.match(/__[A-Z_]+__/g))) expect(bicep, ph).toContain(`'${ph}'`);
  });
});

describe("database", () => {
  const cases = [
    ["prod", prod, 14, "Standard_B2s"],
    ["staging", staging, 7, "Standard_B1ms"],
  ] as const;
  for (const [name, rs, days, sku] of cases) {
    it(`${name}: PostgreSQL 17, private only, ${days} days of backups, ${sku}`, () => {
      const server = one(rs, "server").body;
      expect(server.properties.version).toBe("17");
      expect(server.properties.network.publicNetworkAccess).toBe("Disabled");
      expect(server.properties.network.delegatedSubnetResourceId).toBeTruthy();
      expect(server.properties.network.privateDnsZoneArmResourceId).toBeTruthy();
      expect(server.properties.backup.backupRetentionDays).toBe(days);
      expect(server.properties.storage.storageSizeGB).toBe(32);
      expect(server.sku).toEqual({ name: sku, tier: "Burstable" });
    });

    it(`${name}: extension allow-list, pg_cron preloaded, delete lock`, () => {
      const cfg = (n: string) =>
        ofType(rs, "Microsoft.DBforPostgreSQL/flexibleServers/configurations").find((c) =>
          c.name.includes(`'${n}'`)
        )?.body.properties.value as string;
      const allowed = cfg("azure.extensions").split(",");
      for (const ext of [
        "VECTOR",
        "PG_CRON",
        "PGCRYPTO",
        "UUID-OSSP",
        "PG_TRGM",
        "CITEXT",
        "UNACCENT",
        "PG_STAT_STATEMENTS",
      ])
        expect(allowed).toContain(ext);
      expect(cfg("shared_preload_libraries").split(",")).toContain("pg_cron");
      expect(
        one(rs, "noDelete", rs.find((r) => r.symbolic === "server")?.path.at(-1)).body.properties
          .level
      ).toBe("CanNotDelete");
    });
  }

  it("takes the admin password from a secure parameter, never a literal", () => {
    const src = require("node:fs").readFileSync(
      `${__dirname}/../modules/postgres.bicep`,
      "utf8"
    ) as string;
    expect(src).toMatch(/@secure\(\)\s+@minLength\(24\)\s+param adminPassword string\n/);
    expect(src).toContain("administratorLoginPassword: adminPassword");
    const main = require("node:fs").readFileSync(`${__dirname}/../main.bicep`, "utf8") as string;
    expect(main).toMatch(/@secure\(\)\s+param pgAdminPassword string = ''/);
  });
});

describe("backups", () => {
  const account = ofType(shared, "Microsoft.Storage/storageAccounts").find((r) =>
    JSON.stringify(r.body.name).includes("'backup'")
  )!;

  it("keeps every version immutable for 28 days, locked, in a versioned container", () => {
    const w = account.body.properties.immutableStorageWithVersioning;
    expect(w.enabled).toBe(true);
    expect(w.immutabilityPolicy).toMatchObject({
      state: "Locked",
      immutabilityPeriodSinceCreationInDays: 28,
    });
    expect(one(shared, "dbBackups").body.properties.immutableStorageWithVersioning.enabled).toBe(
      true
    );
    expect(one(shared, "blobService", "storage-backup").body.properties.isVersioningEnabled).toBe(
      true
    );
  });

  it("has no shared keys, no public access, TLS 1.2 and a no-delete lock", () => {
    expect(account.body.properties).toMatchObject({
      allowSharedKeyAccess: false,
      allowBlobPublicAccess: false,
      minimumTlsVersion: "TLS1_2",
    });
    expect(one(shared, "noDelete", "storage-backup").body.properties.level).toBe("CanNotDelete");
  });

  it("deletes after 30 days", () => {
    const rule = one(shared, "lifecycle").body.properties.policy.rules[0];
    expect(rule.definition.actions.baseBlob.delete.daysAfterModificationGreaterThan).toBe(30);
    expect(rule.definition.actions.version.delete.daysAfterCreationGreaterThan).toBe(30);
  });
});

describe("storage", () => {
  const accounts = ofType(shared, "Microsoft.Storage/storageAccounts");
  it("has no shared-key access and TLS 1.2+ on every account", () => {
    expect(accounts).toHaveLength(3);
    for (const a of accounts)
      expect(a.body.properties).toMatchObject({
        allowSharedKeyAccess: false,
        minimumTlsVersion: "TLS1_2",
      });
  });

  it("only the static container is anonymously readable", () => {
    const containers = ofType(shared, "Microsoft.Storage/storageAccounts/blobServices/containers");
    const open = containers.filter((c) => c.body.properties.publicAccess !== "None");
    expect(open.map((c) => c.symbolic)).toEqual(["staticContainer"]);
    const publicAccounts = accounts.filter((a) => a.body.properties.allowBlobPublicAccess === true);
    expect(publicAccounts).toHaveLength(1);
  });

  it("ops storage has the deploy and result queues and the host-bundle container", () => {
    const queues = one(shared, "queue", "storage-ops").body;
    expect(JSON.stringify(queues)).toContain("copyIndex");
    const src = require("node:fs").readFileSync(
      `${__dirname}/../modules/storage-ops.bicep`,
      "utf8"
    );
    for (const q of [
      "deploy-prod",
      "deploy-staging",
      "deploy-prod-results",
      "deploy-staging-results",
    ])
      expect(src).toContain(`'${q}'`);
    expect(one(shared, "hostBundle", "storage-ops").body.properties.publicAccess).toBe("None");
  });
});

describe("identities and roles", () => {
  const rolesOf = (rs: Res[]) => grants(rs).map(roleGuid).sort();

  it("deploy identities hold exactly their listed roles", () => {
    for (const stage of ["prod", "staging"]) {
      const mod = inModule(shared, `gh-deploy-${stage}`);
      expect(rolesOf(mod)).toEqual(
        [ROLE.acrPush, ROLE.blobContributor, ROLE.queueSender, ROLE.queueProcessor].sort()
      );
      const scopes = Object.fromEntries(grants(mod).map((r) => [r.symbolic, String(r.body.scope)]));
      expect(scopes.acrPush).toMatch(/registries/);
      expect(scopes.staticWriter).toMatch(/containers.*'static'\)\]$/);
      expect(scopes.deploySender).toMatch(/queues.*deploy-\{0\}'/);
      expect(scopes.resultsProcessor).toMatch(/queues.*deploy-\{0\}-results'/);
      expect(scopes.deploySender).not.toMatch(/results/);
    }
  });

  it("the backup identity can only write to db-backups", () => {
    const mod = inModule(shared, "gh-backup");
    expect(rolesOf(mod)).toEqual([ROLE.blobContributor]);
    expect(String(grants(mod)[0].body.scope)).toMatch(
      /containers.*'backup'\), 'default', 'db-backups'/
    );
  });

  it("each stage host identity holds exactly its listed roles", () => {
    for (const rs of [prod, staging]) {
      const all = grants(rs)
        .filter((r) => r.path.length > 1)
        .map(roleGuid)
        .sort();
      expect(all).toEqual(
        [
          ROLE.acrPull,
          ROLE.keyVaultSecretsUser,
          ROLE.blobReader,
          ROLE.queueProcessor,
          ROLE.queueSender,
          ROLE.dnsZoneContributor,
        ].sort()
      );
      // The DNS role sits on a single TXT record set, not the zone.
      expect(String(one(rs, "txtRole").body.scope)).toMatch(/dnsZones\/TXT.*_acme-challenge/);
      expect(String(one(rs, "bundleReader").body.scope)).toMatch(/containers.*host-bundle/);
    }
  });

  it("no identity except id-gh-infra gets Contributor, Owner or User Access Administrator", () => {
    const wide = [ROLE.contributor, ROLE.owner, ROLE.userAccessAdmin, ROLE.rbacAdmin];
    for (const rs of [shared, prod, staging])
      for (const g of grants(rs)) {
        if (g.path.length <= 1) continue; // subscription-level assignments: checked below
        expect(wide).not.toContain(roleGuid(g));
      }
  });

  it("id-gh-infra: Contributor + condition-limited RBAC Administrator + custom lock/policy role", () => {
    const top = grants(shared).filter((r) => r.path.length <= 1);
    expect(top.map((r) => r.symbolic).sort()).toEqual([
      "infraContributor",
      "infraGovernance",
      "infraRbac",
    ]);
    expect(roleGuid(one(shared, "infraContributor"))).toBe(ROLE.contributor);
    const rbac = one(shared, "infraRbac").body.properties;
    expect(roleGuid(one(shared, "infraRbac"))).toBe(ROLE.rbacAdmin);
    expect(rbac.conditionVersion).toBe("2.0");
    expect(rbac.condition).toMatch(/GuidEquals/);
    expect(rbac.condition).toMatch(
      /@Request\[Microsoft\.Authorization\/roleAssignments:RoleDefinitionId\]/
    );
    expect(rbac.condition).toMatch(
      /@Resource\[Microsoft\.Authorization\/roleAssignments:RoleDefinitionId\]/
    );
    expect(rbac.condition).toMatch(/roleAssignments\/delete/);
  });

  it("the ABAC condition lists only the roles the stacks hand out", () => {
    const vars = one(shared, "infraRbac").vars;
    expect([...vars.delegableRoles].sort()).toEqual(
      [
        ROLE.acrPull,
        ROLE.acrPush,
        ROLE.keyVaultSecretsUser,
        ROLE.blobReader,
        ROLE.blobContributor,
        ROLE.queueProcessor,
        ROLE.queueSender,
        ROLE.dnsZoneContributor,
      ].sort()
    );
    for (const bad of [ROLE.owner, ROLE.contributor, ROLE.userAccessAdmin, ROLE.rbacAdmin])
      expect(vars.delegableRoles).not.toContain(bad);
    // Everything the modules actually assign is delegable, so a CI deploy never hits the condition.
    const granted = new Set(
      [shared, prod, staging].flatMap((rs) =>
        grants(rs)
          .filter((r) => r.path.length > 1)
          .map(roleGuid)
      )
    );
    for (const g of granted) expect(vars.delegableRoles).toContain(g);
  });

  it("the custom governance role can write locks and policy assignments but not delete them", () => {
    const def = one(shared, "governanceRole").body.properties;
    const actions: string[] = def.permissions.flatMap((p: any) => p.actions);
    expect(actions.sort()).toEqual([
      "Microsoft.Authorization/locks/read",
      "Microsoft.Authorization/locks/write",
      "Microsoft.Authorization/policyAssignments/read",
      "Microsoft.Authorization/policyAssignments/write",
    ]);
    expect(def.permissions.every((p: any) => !p.dataActions?.length && !p.notActions?.length)).toBe(
      true
    );
  });

  it("id-gh-infra uploads the host bundle and nothing else on storage", () => {
    const mod = inModule(shared, "gh-infra");
    expect(rolesOf(mod)).toEqual([ROLE.blobContributor]);
    expect(String(grants(mod)[0].body.scope)).toMatch(/host-bundle/);
  });
});

describe("federated credentials", () => {
  const read = (f: string) =>
    require("node:fs").readFileSync(`${__dirname}/../${f}`, "utf8") as string;

  it("use GitHub's issuer and the Entra token-exchange audience", () => {
    const common = read("common/common.bicep");
    expect(common).toContain("var githubIssuer = 'https://token.actions.githubusercontent.com'");
    expect(common).toContain("var githubAudience = 'api://AzureADTokenExchange'");
    for (const m of ["gh-deploy-prod", "gh-deploy-staging", "gh-infra", "gh-backup"]) {
      const p = one(shared, "federation", m).body.properties;
      expect(p.issuer).toBe("https://token.actions.githubusercontent.com");
      expect(p.audiences).toEqual(["api://AzureADTokenExchange"]);
    }
  });

  it("subjects pin the environment AND the workflow file on main (job_workflow_ref)", () => {
    // The subject is built by githubSubject(); make sure the template is what we think it is...
    expect(read("common/common.bicep")).toContain(
      "'repo:${repo}:environment:${environment}:job_workflow_ref:${repo}/.github/workflows/${workflowFile}@refs/heads/main'"
    );
    // ...then apply it to each credential's real inputs.
    const subject = (m: string) => {
      const r = one(shared, "federation", m);
      const file = /'([\w-]+\.yml)'\)\]$/.exec(String(r.body.properties.subject))![1];
      const { repo, environment } = r.params;
      return `repo:${repo}:environment:${environment}:job_workflow_ref:${repo}/.github/workflows/${file}@refs/heads/main`;
    };
    const base = "repo:loveiqhq/loveiq:environment";
    const ref = "job_workflow_ref:loveiqhq/loveiq/.github/workflows";
    expect(subject("gh-deploy-prod")).toBe(
      `${base}:azure-production:${ref}/deploy.yml@refs/heads/main`
    );
    expect(subject("gh-deploy-staging")).toBe(
      `${base}:azure-staging:${ref}/deploy.yml@refs/heads/main`
    );
    expect(subject("gh-infra")).toBe(`${base}:azure-infra:${ref}/infra-deploy.yml@refs/heads/main`);
    // db-backup.yml runs in the production environment.
    expect(subject("gh-backup")).toBe(
      `${base}:azure-production:${ref}/db-backup.yml@refs/heads/main`
    );
  });
});

describe("Front Door", () => {
  const fd = (s: string) => one(shared, s, "frontdoor");

  it("is Standard with a 120 s origin timeout", () => {
    expect(fd("profile").body.sku.name).toBe("Standard_AzureFrontDoor");
    expect(fd("profile").body.properties.originResponseTimeoutSeconds).toBe(120);
  });

  const header = (rule: string, name: string, r: "body" | "raw" = "body") =>
    fd(rule)[r].properties.actions.find((a: any) => a.parameters.headerName === name);

  it("overwrites x-viewer-country with {geo_country} for both stages", () => {
    for (const rule of ["ruleProd", "ruleStaging"]) {
      const a = header(rule, "x-viewer-country");
      expect(a.name).toBe("ModifyRequestHeader");
      expect(a.parameters).toMatchObject({
        headerAction: "Overwrite",
        headerName: "x-viewer-country",
        value: "{geo_country}",
      });
    }
  });

  it("overwrites X-Origin-Verify with each stage's own secure parameter, never a literal", () => {
    const want = { ruleProd: "originVerifySecretProd", ruleStaging: "originVerifySecretStaging" };
    for (const [rule, param] of Object.entries(want)) {
      expect(header(rule, "X-Origin-Verify").parameters).toMatchObject({
        headerAction: "Overwrite",
      });
      expect(header(rule, "X-Origin-Verify", "raw").parameters.value).toBe(
        `[parameters('${param}')]`
      );
      expect(fd(rule).paramDefs[param].type).toBe("securestring");
    }
    // Declared securestring in shared and main too, with no literal default.
    const sharedMod = ofType(shared, "Microsoft.Cdn/profiles")[0];
    const main = require("node:fs").readFileSync(`${__dirname}/../main.bicep`, "utf8") as string;
    for (const p of ["originVerifySecretProd", "originVerifySecretStaging"]) {
      expect(sharedMod.paramDefs[p].type).toBe("securestring");
      expect(main).toMatch(new RegExp(`@secure\\(\\)\\s+param ${p} string = ''`));
    }
    // Each app route uses its own stage's rule set and no other.
    const sets = (r: string) => JSON.stringify(fd(r).raw.properties.ruleSets);
    expect(sets("routeProd")).toContain("ProdHeaders");
    expect(sets("routeProd")).not.toContain("StagingHeaders");
    expect(sets("routeStaging")).toContain("StagingHeaders");
    expect(sets("routeStaging")).not.toContain("ProdHeaders");
  });

  it("runs no health probes: every origin group has a single origin", () => {
    const groups = ofType(shared, "Microsoft.Cdn/profiles/originGroups");
    expect(groups).toHaveLength(1); // one looped resource...
    expect(groups[0].body.properties.healthProbeSettings).toBeUndefined();
    const names = (fd("profile").vars.groups as { name: string }[]).map((g) => g.name);
    expect(names).toEqual(["app-prod", "app-staging", "static", "posthog", "posthog-assets"]);
    // ...with one origin per group (looped over the same array).
    expect(
      JSON.stringify(ofType(shared, "Microsoft.Cdn/profiles/originGroups/origins")[0].raw.copy)
    ).toContain("groups");
    for (const r of ["routeProd", "routeStaging"])
      expect(JSON.stringify(fd(r).raw.properties.ruleSets)).not.toContain("PostHogRelay");
  });

  it("redirects alias domains with a 308, keeping path and query", () => {
    const rule = fd("ruleAlias").body.properties;
    const action = rule.actions[0];
    expect(action.name).toBe("UrlRedirect");
    expect(action.parameters.redirectType).toBe("PermanentRedirect"); // HTTP 308
    expect(action.parameters.customHostname).toBe("www.loveiq.org");
    expect(action.parameters.customPath).toBeUndefined();
    expect(action.parameters.customQueryString).toBeUndefined();
    expect(action.parameters.destinationProtocol).toBe("Https");
    // matchValues is computed from the alias-role domains of the shared params.
    expect(String(rule.conditions[0].parameters.matchValues)).toMatch(/'alias'/);
    const domains = fd("profile").params.domains as { hostName: string; role: string }[];
    // The aliases and the apex. The www site and staging must never redirect.
    expect(
      domains
        .filter((d) => d.role === "alias")
        .map((d) => d.hostName)
        .sort()
    ).toEqual(
      ["loveiq.de", "loveiq.org", "loveiqreport.com", "myloveiq.org", "tryloveiq.com"].sort()
    );
    expect(domains.find((d) => d.hostName === "www.loveiq.org")?.role).toBe("prod");
    expect(domains.find((d) => d.hostName === "staging.loveiq.org")?.role).toBe("staging");
  });

  it("relays /relay/* to PostHog EU, prefix stripped, Cookie deleted", () => {
    const actions = fd("ruleRelay").body.properties.actions;
    expect(actions[0].parameters).toMatchObject({
      sourcePattern: "/relay/",
      destination: "/",
      preserveUnmatchedPath: true,
    });
    expect(actions[1].parameters).toMatchObject({ headerAction: "Delete", headerName: "Cookie" });
    const hosts = (fd("profile").vars.groups as { host: string }[]).map((g) => g.host);
    expect(hosts).toContain("eu.i.posthog.com");
    expect(hosts).toContain("eu-assets.i.posthog.com");
    expect(fd("routeRelay").body.properties.patternsToMatch).toEqual(["/relay/*"]);
    expect(fd("routeRelayStatic").body.properties.patternsToMatch).toEqual(["/relay/static/*"]);
  });

  it("caches /_next/static/* from blob and leaves the app route uncached over HTTPS", () => {
    const s = fd("routeStatic").body.properties;
    expect(s.patternsToMatch).toEqual(["/_next/static/*"]);
    expect(s.cacheConfiguration).toBeDefined();
    expect(s.originPath).toBe("/static");
    for (const r of ["routeProd", "routeStaging"]) {
      const p = fd(r).body.properties;
      expect(p.cacheConfiguration).toBeUndefined();
      expect(p.forwardingProtocol).toBe("HttpsOnly");
      expect(p.patternsToMatch).toEqual(["/*"]);
    }
  });

  it("sends the origin hostname as the host header", () => {
    for (const o of ofType(shared, "Microsoft.Cdn/profiles/originGroups/origins"))
      expect(o.body.properties.originHostHeader).toBe(o.body.properties.hostName);
  });

  it("has a Standard WAF: method allow-list + per-IP rate limit, Detection by default", () => {
    const waf = fd("waf").body;
    expect(waf.sku.name).toBe("Standard_AzureFrontDoor");
    expect(waf.properties.policySettings.mode).toBe("Detection");
    expect(waf.properties.managedRules).toBeUndefined();
    const rules = waf.properties.customRules.rules;
    const methods = rules.find((r: any) => r.ruleType === "MatchRule");
    expect(methods.matchConditions[0]).toMatchObject({
      matchVariable: "RequestMethod",
      negateCondition: true,
    });
    expect(methods.matchConditions[0].matchValue).not.toContain("TRACE");
    const rate = rules.find((r: any) => r.ruleType === "RateLimitRule");
    expect(rate).toMatchObject({
      rateLimitThreshold: 1000,
      rateLimitDurationInMinutes: 1,
      action: "Block",
    });
    expect(rate.groupBy).toEqual([{ variableName: "SocketAddr" }]);
  });
});

describe("Key Vault", () => {
  for (const [name, rs] of [
    ["prod", prod],
    ["staging", staging],
  ] as const) {
    it(`${name}: RBAC mode, 90-day soft delete, purge protection`, () => {
      expect(one(rs, "vault").body.properties).toMatchObject({
        enableRbacAuthorization: true,
        enableSoftDelete: true,
        softDeleteRetentionInDays: 90,
        enablePurgeProtection: true,
      });
      expect(one(rs, "vault").body.properties.accessPolicies).toBeUndefined();
    });
  }
});

describe("registry, DNS, guardrails", () => {
  it("ACR is Basic with the admin user off", () => {
    const acr = one(shared, "acr");
    expect(acr.body.sku.name).toBe("Basic");
    expect(acr.body.properties.adminUserEnabled).toBe(false);
  });

  it("DNS zones are locked against deletion, and the origin names exist per stage", () => {
    expect(one(shared, "noDelete", "dns-zones").body.properties.level).toBe("CanNotDelete");
    const zones = one(shared, "zone", "dns-zones").params.zones as string[];
    expect(zones).toHaveLength(8);
    expect(zones).toContain("adriatecharena.com");
    const a = (rs: Res[]) => one(rs, "originA").body.properties;
    expect(a(prod).ARecords).toHaveLength(1);
    expect(one(prod, "originA").path.at(-1)).toBeTruthy();
    expect(String(one(prod, "acmeTxt").body.name)).toMatch(/_acme-challenge/);
    expect(one(prod, "acmeTxt").body.properties.TXTRecords).toEqual([]);
  });

  it("policy allows only westeurope and global", () => {
    const p = one(shared, "allowedLocationsPolicy").body.properties;
    expect(p.policyDefinitionId).toMatch(/e56962a6-4747-49cd-b67b-bf8b01975c4c/);
    expect(p.parameters.listOfAllowedLocations.value).toEqual(["westeurope", "global"]);
  });

  it("budget is $250 a month with 50/80/100% alerts", () => {
    const b = one(shared, "budget").body.properties;
    expect(b.amount).toBe(250);
    expect(b.timeGrain).toBe("Monthly");
    expect(
      Object.values<any>(b.notifications)
        .map((n) => n.threshold)
        .sort()
    ).toEqual([50, 80, 100].sort());
    for (const n of Object.values<any>(b.notifications)) expect(n.contactEmails).toHaveLength(1);
  });

  it("creates the four resource groups in westeurope", () => {
    const rgs = ofType(shared, "Microsoft.Resources/resourceGroups");
    expect(rgs.map((r) => r.name).sort()).toEqual([
      "rg-loveiq-backup",
      "rg-loveiq-prod",
      "rg-loveiq-shared",
      "rg-loveiq-staging",
    ]);
    for (const r of rgs) expect(r.body.location).toBe("westeurope");
  });
});

describe("monitoring", () => {
  it("alerts on VM availability/CPU, PostgreSQL CPU/memory/storage/connections, Front Door 5xx", () => {
    const metrics = (rs: Res[]) => {
      const src = rs.filter((r) => r.symbolic === "alert").map((r) => r.path.at(-1));
      return src.length;
    };
    expect(metrics(shared)).toBeGreaterThan(0);
    const read = (f: string) =>
      require("node:fs").readFileSync(`${__dirname}/../modules/${f}`, "utf8") as string;
    const stage = read("alerts-stage.bicep");
    for (const m of [
      "VmAvailabilityMetric",
      "Percentage CPU",
      "cpu_percent",
      "memory_percent",
      "storage_percent",
      "active_connections",
    ])
      expect(stage).toContain(`'${m}'`);
    // No origin-health alert: probes are off (single-origin groups), so that metric has no data.
    expect(read("shared.bicep")).not.toContain("OriginHealthPercentage");
    expect(read("shared.bicep")).toContain("'Percentage5XX'");
    expect(ofType(shared, "Microsoft.Insights/actionGroups")).toHaveLength(1);
  });
});
