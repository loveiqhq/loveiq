// Compiles the Bicep and flattens the nested module deployments into one resource list, with the
// parameter and variable references that are plain values resolved. Anything built from functions
// (format, concat, if...) stays an unresolved string: tests assert on those with regexes.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const bicep = [process.env.BICEP, join(process.env.HOME ?? "", ".local/bin/bicep"), "bicep"].find(
  (p) => p && (p === "bicep" || existsSync(p))
) as string;
const infra = join(__dirname, "..");

export interface Res {
  type: string;
  name: string;
  symbolic: string;
  /** Names of the module deployments this resource sits in, outermost first. */
  path: string[];
  body: Json;
  /** Variables of the template the resource was declared in (resolved where possible). */
  vars: Json;
  /** Parameters of the template the resource was declared in, as resolved for this stack. */
  params: Json;
  /** Parameter definitions (type etc.) of the declaring template. */
  paramDefs: Json;
  /** The resource exactly as compiled, nothing resolved. */
  raw: Json;
}

const REF = /^\[(parameters|variables)\('([^']+)'\)((?:\.\w+|\['[^']+'\]|\[\d+\])*)\]$/;

function walk(value: Json, scope: { params: Json; vars: Json }): Json {
  if (typeof value === "string") {
    const m = REF.exec(value);
    if (!m) return value;
    let cur = m[1] === "parameters" ? scope.params[m[2]] : scope.vars[m[2]];
    for (const seg of m[3].matchAll(/\.(\w+)|\['([^']+)'\]|\[(\d+)\]/g)) {
      if (cur === undefined || cur === null) return value;
      cur = cur[seg[1] ?? seg[2] ?? Number(seg[3])];
    }
    return cur === undefined ? value : cur;
  }
  if (Array.isArray(value)) return value.map((v) => walk(v, scope));
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, scope)]));
  return value;
}

function flatten(template: Json, params: Json, path: string[], out: Res[]): void {
  const vars = Object.fromEntries(Object.entries(template.variables ?? {}).map(([k, v]) => [k, v]));
  let resolved: Json = vars;
  for (let i = 0; i < 4; i++) resolved = walk(vars, { params, vars: resolved });
  const scope = { params, vars: resolved };
  const entries: [string, Json][] = Array.isArray(template.resources)
    ? template.resources.map((r: Json, i: number) => [String(i), r])
    : Object.entries(template.resources ?? {});
  for (const [symbolic, raw] of entries) {
    // A module's embedded template has its own parameters: resolve it only when recursing into it.
    const inner = raw.properties?.template;
    const r = walk(
      inner ? { ...raw, properties: { ...raw.properties, template: undefined } } : raw,
      scope
    );
    if (r.type === "Microsoft.Resources/deployments" && inner) {
      const innerParams: Json = {};
      for (const [pname, def] of Object.entries<Json>(inner.parameters ?? {})) {
        const given = r.properties.parameters?.[pname];
        innerParams[pname] = given ? given.value : def.defaultValue;
      }
      flatten(inner, innerParams, [...path, r.name], out);
    } else {
      out.push({
        type: r.type,
        name: r.name,
        symbolic,
        path,
        body: r,
        vars: scope.vars,
        params,
        paramDefs: template.parameters ?? {},
        raw,
      });
    }
  }
}

/** Compile infra/params/<stack>.bicepparam and return every resource it would deploy. */
export function compileStack(stack: "shared" | "prod" | "staging"): Res[] {
  const out = JSON.parse(
    execFileSync(
      bicep,
      ["build-params", join(infra, "params", `${stack}.bicepparam`), "--stdout"],
      {
        encoding: "utf8",
        env: { ...process.env, LOVEIQ_BOOTSTRAP: "true", LOVEIQ_OPS_EMAIL: "ops@example.com" },
        maxBuffer: 64 * 1024 * 1024,
      }
    )
  );
  const template = JSON.parse(out.templateJson);
  const given = JSON.parse(out.parametersJson).parameters ?? {};
  const params: Json = {};
  for (const [name, def] of Object.entries<Json>(template.parameters ?? {}))
    params[name] = given[name] ? given[name].value : def.defaultValue;
  const res: Res[] = [];
  flatten(template, params, [], res);
  // Conditional modules are compiled whether or not they run: keep only this stack's own.
  return res.filter(
    (r) =>
      !r.body.existing &&
      (r.path.length === 0 ||
        (stack === "shared"
          ? r.path[0] === "loveiq-shared"
          : r.path[0].startsWith("[format('loveiq-")))
  );
}

export const ofType = (rs: Res[], type: string) =>
  rs.filter((r) => r.type.toLowerCase() === type.toLowerCase());

/** Role definition GUID a roleAssignment grants; "custom" for a role defined in this repo. */
export function roleGuid(r: Res): string {
  const text = JSON.stringify(r.body.properties.roleDefinitionId);
  const named = /variables\('roles'\)\.(\w+)/.exec(text);
  if (named) return r.vars.roles[named[1]];
  if (/loveiq-infra-governance/.test(text)) return "custom";
  throw new Error(`cannot tell which role ${text} is`);
}
