# BHQ Master-to-Vendor app: rules for changes

- **Keep the Help page true.** Whenever a change alters how the app works (steps, buttons, pages, rules, who may do what), update
  `src/live/LiveHelpPage.tsx` in the same commit, and `src/live/LiveSetupPage.tsx` when the setup steps change. `tests/help-page.test.ts`
  checks that every sidebar page is explained and that the buttons named in the help exist; add new button names there.
