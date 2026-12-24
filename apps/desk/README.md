# Apply Pilot for Chrome

This standalone Manifest V3 extension is the job board entry point. It does not use the old popup, resume API, or simulated automation. No build step.

1. In desktop Chrome open chrome://extensions and enable Developer mode. Choose Load unpacked and select the directory containing this manifest.json (apps/desk in the repo). Pin Apply Pilot and click its icon.
2. In My profile, enter contact information, target titles, a PDF résumé and optional experience examples, one per line. Data from older extensions is not imported.
3. Search Web3 roles from Coinbase, Blockchain.com, Ripple, OKX and Binance. Title matches appear first. Check the source and location before applying. Refresh retrieves new employer listings. Providers can return stale or incomplete jobs.
4. Click Apply. The extension opens a separate employer tab to read its questions. Edit the draft and review it. Filling sends contact details and attachments to that site and may trigger autosave. The extension never approves a submission on a timer.
5. For custom fields like Greenhouse country or city, use Open form, complete the fields there, switch back and choose Check answers again. Review any changed values. Click Confirm and submit once. If the form changes structure or cannot be read, complete it manually. Never submit in both places.
6. Applications stores local attempts, including answers, time and confirmation text when detected. Unverified means check the employer tab or email before retrying. Manual submissions are not tracked. Deleting a record removes duplicate protection. Closing a draft may close its tab and lose unsaved answers.

## Privacy and scope

The local Chrome profile stores the résumé, personal information and history without app-level encryption. Clear profile and delete history separately. Uninstalling clears local data. The extension requests scripting and storage, plus access to the two board APIs and their hosted forms. No external AI service is called. Draft and revise requires an already available Chrome LanguageModel. Otherwise use manual editing or insert an excerpt from your profile. Always check accuracy. The PDF is attached, not parsed.

Only ordinary single-page forms are supported. Custom widgets, multi-selects, redirected pages, extra work history, CAPTCHA, verification, uploads that replace their input and changed questions may need manual completion. Receipt detection reads a confirmation message on the hosted site. It cannot verify the employer's internal record.

## Verification

Run node --test flow.test.cjs with Playwright and Chromium installed. CHROME_BIN can override the browser path. The tests intercept all HTTP traffic and substitute Chrome APIs. They cover controlled submission, review, edits, attachment, history, duplicate prevention, required field and drift checks. They do not exercise a real employer submission, the installed extension permissions, or on-device generation. For a manual smoke test load unpacked, refresh, choose a posting, inspect the checklist and close before sharing data.
