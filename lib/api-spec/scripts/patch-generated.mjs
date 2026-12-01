// Post-processes Orval's generated React Query client.
//
// Orval 8.21 types the `options.query` parameter of every generated query
// hook (and its `getXQueryOptions` builder) as the FULL
// `UseQueryOptions<...>`, in which `@tanstack/react-query` v5 makes
// `queryKey` mandatory. Every call site here passes a partial such as
// `{ query: { enabled: someBool } }` and relies on the builder to fill in
// `queryKey`/`queryFn`, so the full type makes `pnpm run typecheck` fail
// with ~12 spurious "Property 'queryKey' is missing" errors.
//
// This rewrites that one parameter type to `Partial<UseQueryOptions<...>>`,
// which is what older Orval emitted and what the generated builders already
// assume. Run automatically by `pnpm --filter @workspace/api-spec codegen`
// right after `orval`, before the typecheck. Mutation hooks
// (`UseMutationOptions`) are left untouched — they don't have this problem.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const target = path.resolve(
  here,
  "..",
  "..",
  "api-client-react",
  "src",
  "generated",
  "api.ts",
);

const before = readFileSync(target, "utf8");

// `query?:UseQueryOptions<...inner...>, request?:` → wrap `...inner...` in Partial<>.
// The inner type ends at the first `>, request?:` (the only place that exact
// sequence occurs per hook — nested generics close with `>>,` not `>, r`).
const re = /query\?:\s*UseQueryOptions<([\s\S]*?)>,\s*request\?:/g;
let count = 0;
const after = before.replace(re, (_m, inner) => {
  count += 1;
  return `query?:Partial<UseQueryOptions<${inner}>>, request?:`;
});

if (count === 0) {
  console.warn(
    "[patch-generated] no UseQueryOptions params found — Orval output shape may have changed; check whether this patch is still needed",
  );
} else {
  writeFileSync(target, after);
  console.log(`[patch-generated] wrapped ${count} query option param(s) in Partial<>`);
}
