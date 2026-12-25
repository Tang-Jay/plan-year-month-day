# Contributing to Plan-Year-Month-Day

Use a separate test vault with fictional tasks and counts. When reporting an issue, include your Obsidian version, platform, theme, view and steps to reproduce. Remove personal data and paths from examples and screenshots.

## Local checks

Run these commands with Node.js 24 from the repository root.

```sh
npm ci --ignore-scripts
npm run build
npm test
```

Edit the files in `src/` and the scoped rules in `styles.css`. The build generates `main.js`. Copy the built script, `manifest.json` and `styles.css` to `.obsidian/plugins/plan-year-month-day/` in the test vault. Enable the plugin and open the board with the pie chart icon on the ribbon.

## Before opening a pull request

- Check both the dedicated view and a `plan-ymd` block in a note. Try narrow and wide panes, including widths on each side of 428 and 560 pixels.
- Add a monthly task and one for a fixed date. Log a zero, update a cumulative count, then confirm that the daily card and monthly grid agree.
- Scroll to the last day. Verify that both leading columns stay visible and that the current day remains highlighted as you scroll back.
- Open the delete dialog, change the selected task with the arrow keys, then filter the results. Confirm that deletion requires a fresh choice. Delete a monthly task and check that only its counts and target for that month were cleared. Verify that removal of a dated task leaves the log untouched.
- Keep data local. Describe any change to the Markdown format and how existing notes are preserved.

Include the checks you ran and any platform limitations in your pull request. Leave version bumps and tags to the maintainer.
