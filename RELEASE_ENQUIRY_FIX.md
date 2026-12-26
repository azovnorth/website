# Enquiry fix release

Base `main` commit: `0665e7b324324334c068925ed1a372a35c7a2554`.

This document describes the prepared change and its verification requirements. It does not confirm publication or successful email delivery.

## Scope

- The main enquiry form submits contact details, the project description, and selected services to the existing Formspree endpoint.
- The main form and quick-contact form share validation, sending, success, and error handling.
- Copying enquiry details always uses current inputs and service selections.
- Controls are locked while a request is pending. A confirmed submission retains its details and offers an explicit action to start another enquiry.
- Failed or unconfirmed submissions retain the entered information. There is no automatic POST retry.
- Labels, required-field guidance, accessible status feedback, mobile input sizing, and navigation offsets are improved.
- Ordinary HTML POST submission remains available without the JavaScript enhancement.

The site remains static HTML, CSS, and JavaScript. There is no new application server, production dependency, or runtime build requirement.

## Automated verification

Use Node.js 20 or later:

```sh
npm ci && npm test
```

The regression suite contains 30 cases using a simulated DOM and mocked network/clipboard behaviour. It covers current-value capture, selected services, validation, duplicate-submit protection, success, provider errors, ambiguous failures, and data retention. **The tests do not make real Formspree POST requests or send emails.**

The cloud browser could not reach the local preview. Live delivery, actual inbox receipt, and visual browser appearance—including mobile Safari and Chrome—remain unverified.

## Deploy through GitHub

1. Create a release branch from the current `main`. If `main` has changed since the base commit above, reconcile those changes before merging.
2. Review the diff and run the regression suite. Open a pull request describing the enquiry fix and these remaining verification steps.
3. Merge the reviewed change into the branch used by GitHub Pages. Record the final release commit.
4. Confirm that the GitHub Pages deployment succeeds and that `https://azovnorth.ca/` displays the new enquiry form.

Deployment requires only the changed `index.html`. The package files and tests are development aids; GitHub Pages does not need to run npm to serve this release.

For a manual GitHub upload, extract the release ZIP and replace the repository-root `index.html` with the included version on a new branch, then open a pull request. Existing images, the custom domain, and the other site assets do not need replacement. Include the package files and `tests/` directory as well if maintaining the regression suite in GitHub.

## Owner verification checklist

Perform these checks after deployment, using contact details you control and clearly labelled test messages:

- [ ] Confirm the existing Formspree form is active and its recipient is the intended business inbox.
- [ ] Send **one** test through the main enquiry form. Select at least two different services and enter a recognisable machine name and description.
- [ ] Confirm the success feedback, then verify the actual inbox receipt. Check the contact details, description, machine name, and **every selected service** in the received message.
- [ ] Send **one** separately labelled test through the quick-contact form. Verify its success feedback and actual inbox receipt.
- [ ] On mobile Safari and Chrome, check the enquiry navigation, visible headings, readable fields, keyboard behaviour, buttons, and preview wrapping. These visual checks do not require additional submissions.
- [ ] Edit enquiry details and service selections, then copy the preview. Confirm the copied text reflects the latest values; copying must not send a message.

**A timeout or network error is ambiguous:** the provider may have accepted the request even though the browser did not receive confirmation. Check Formspree and the inbox before manually retrying. The page preserves the details and never retries a POST automatically. Browser success confirms provider acceptance, not independently verified inbox delivery.

## Rollback

For the recorded single release commit, create a revert commit:

```sh
git revert <release-commit>
```

Review and publish that revert through the same GitHub Pages workflow, then verify the public page. Keep the original release and revert in history.
