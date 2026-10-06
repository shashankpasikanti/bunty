# Workspace Cleanup Review

Status: REVIEW_ONLY  
Date: 2026-09-29

## Intended Project Root

The intended BUNTY engineering pack root is:

`C:\New AI OS system\New Projects\Bunty AI\SRPAILABS_BUNTY_ENGINEERING_PACK_v0.4_FINAL_DEEP\SRPAILABS_BUNTY_ENGINEERING_PACK_v0.4_FINAL_DEEP`

## Accidental Outer Scaffold

The following paths exist directly under:

`C:\New AI OS system\New Projects\Bunty AI`

They appear to be an accidental scaffold created during Phase 1 path correction:

| Path | Kind | Matching path exists in intended root | Notes |
|---|---|---:|---|
| `dist/` | directory | yes | Build output. |
| `docs/` | directory | yes | Contains older/different status files. |
| `node_modules/` | directory | yes | Dependency install output. |
| `packages/` | directory | yes | Contains older/different source copy. |
| `scripts/` | directory | yes | Source copy. |
| `services/` | directory | yes | Source copy. |
| `tests/` | directory | yes | Source copy. |
| `next-env.d.ts` | file | yes | Same file hash as intended root. |
| `package-lock.json` | file | yes | Same file hash as intended root at review time. |
| `package.json` | file | yes | Different from intended root; older copy. |
| `tsconfig.build.json` | file | yes | Same file hash as intended root. |
| `tsconfig.json` | file | yes | Different from intended root; older copy. |

## Unique / Different Files Found Outside Intended Root

No source file was found that exists only outside the intended root in the reviewed source folders.

Different outdated copies were found outside the intended root:

| Outer relative path | Inner exists | Same hash |
|---|---:|---:|
| `docs/status/phase-1.md` | yes | no |
| `docs/status/evidence/phase-1-milestone-1.md` | yes | no |
| `packages/security/src/index.ts` | yes | no |
| `package.json` | yes | no |
| `tsconfig.json` | yes | no |

## Cleanup Safety Assessment

Cleanup is likely safe only after a human confirms the intended root above is authoritative and no editor/process is using the outer scaffold.

Do not delete yet.

## Proposed Safe Cleanup List

After explicit approval, remove only these accidental outer paths:

- `C:\New AI OS system\New Projects\Bunty AI\dist`
- `C:\New AI OS system\New Projects\Bunty AI\docs`
- `C:\New AI OS system\New Projects\Bunty AI\node_modules`
- `C:\New AI OS system\New Projects\Bunty AI\packages`
- `C:\New AI OS system\New Projects\Bunty AI\scripts`
- `C:\New AI OS system\New Projects\Bunty AI\services`
- `C:\New AI OS system\New Projects\Bunty AI\tests`
- `C:\New AI OS system\New Projects\Bunty AI\next-env.d.ts`
- `C:\New AI OS system\New Projects\Bunty AI\package-lock.json`
- `C:\New AI OS system\New Projects\Bunty AI\package.json`
- `C:\New AI OS system\New Projects\Bunty AI\tsconfig.build.json`
- `C:\New AI OS system\New Projects\Bunty AI\tsconfig.json`

Keep:

- `C:\New AI OS system\New Projects\Bunty AI\SRPAILABS_BUNTY_ENGINEERING_PACK_v0.4_FINAL_DEEP`

