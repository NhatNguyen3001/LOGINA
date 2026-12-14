<!-- Research Mode PRs go into `study`, never `main`. The lead reviews and merges; no self-merge. -->

## Card

<!-- Card ID and one line on what this delivers. -->

## Checklist

- [ ] Card ID in the title; only files in my ownership column (or named by the card).
- [ ] Every acceptance test in the card exists, has its ID in the name, and passes; `pnpm check` output pasted (passed, failed, skipped stated honestly).
- [ ] No schema defined outside `@logina/contracts/study`; no `internal` import in `apps/web`.
- [ ] No participant code, UID, raw answer or explanation text in any log line.
- [ ] No em-dashes; Vietnamese UI text only through i18n keys under `study.`.
- [ ] Hackathon untouched: no change in behaviour of existing routes, and its tests still pass.
- [ ] Anything I could not do, or decided myself, is listed for the lead.

## `pnpm check` output

```
(paste here)
```

## For the lead

<!-- What you could not do, and what you decided yourself. -->
