# Plan-Year-Month-Day

Turn “read more” into a goal you can finish. Set a target of 20 chapters this month. Log three chapters one day and two the next. The daily card and monthly grid now show 5/20, or 25%. Use the yearly calendar to plan your next goal and schedule milestones.

[Download the latest release](https://github.com/Tang-Jay/plan-year-month-day/releases/latest) · [Read in Simplified Chinese](README.zh-CN.md)

![Daily cards and a March grid showing completed exercises and cumulative progress](docs/progress.png)

## First use

The interface is in Simplified Chinese. Use Obsidian 1.16.2 or later. No other plugin is required.

1. Enable the plugin and open the task board from the pie chart icon on the left ribbon. You can also search for **Plan-Year-Month-Day** in the command palette.
2. The first screen lists the missing notes. Choose the setup button to create them. To reuse compatible files, set their vault-relative paths in plugin settings first. Changing paths does not move data.
3. Use the first action below the daily cards. Enter a name, keep the monthly option selected and save. Click the goal on the card to set a total for this month.
4. Use the third action for the day's count, or the fourth for a month-to-date total. With the daily card focused, Alt or Option + Shift + N adds a task. Alt or Option + Shift + D opens the removal picker. Select a task and check its month or date before confirming.

## Calendar

![A twelve-month calendar with monthly goals, checkmarks and dated exams](docs/year.png)

Select a month heading to plan a goal or select a date to schedule a one-off task. Click a listed task to edit or mark it complete, then save. The last button in the calendar header expands or collapses the year. Each section navigates independently. You can plan ahead, but actual counts are limited to today and earlier.

The calendar opens on this year if it has tasks. Otherwise it shows the next year with plans, or the most recent past year with tasks. If there are no tasks, it opens on this year. Use the shortcuts beneath the heading to switch to another year with tasks. Adding a task for a different year brings that year into view. Each month lists all its tasks, labeled by month or day.

## What gets saved

| Action | Result |
| --- | --- |
| Daily count | Saving again replaces the selected day's count. Zero means recorded, a blank means missing. |
| Cumulative count | The new total minus earlier counts in this month replaces only the selected day's count. A lower total requires correcting earlier days first. |
| Monthly grid | A dashed circle is unfilled. A filled cell shows the cumulative total through that date. Click either to review or enter counts. The percentage caps at 100% and the ratio keeps the actual total. |
| Complete or rename | Checking a task keeps its counts. Counts are linked by name and do not migrate when a task is renamed. |
| Delete a monthly task | Confirmation clears its daily counts and target for the selected month, including zero entries. Recreating it starts with a blank log. Default targets still apply. The same rule applies when saving removals on the yearly calendar. |
| Delete a dated task | Only that dated task is removed. Other months, tasks and counts stay intact. |

The settings contain two editable exam presets for a math and an English paper, with targets of 23 and 48. Each line pairs a task name suffix with a positive integer using an equals sign. Longer matches win. Clear the list to disable presets. A goal set on a card overrides the preset for that month. An unset target displays **XX**.

## Embed in a note

Use the insert command or put this block on a blank line in a note.

```plan-ymd
all
```

Replace `all` with `day`, `month` or `year` to show one section. All blocks use the same two configured files. They accept only a view name.

## Local data

The default folder is `Plan-Year-Month-Day/`. One Markdown note stores tasks grouped by month, the other stores goals and daily counts in tables. Use dedicated files and keep their headings and columns intact. Setup leaves existing notes untouched. Changes are written to the configured notes when you save, confirm removal or toggle a card checkbox. Back up important records before editing by hand. Disabling the plugin leaves the notes in place.

For logs imported from the older study dashboard, a goal without any matching monthly task appears in its own month. An explicit monthly schedule takes priority. Newly created logs show scheduled monthly tasks only.

The insert command also inserts a display block at the cursor in the active note. Settings are stored in the standard plugin data file. The plugin works offline without telemetry, network requests, accounts, fees or access to files outside your vault.

## Manual installation

Download `main.js`, `manifest.json` and `styles.css` from the [same release](https://github.com/Tang-Jay/plan-year-month-day/releases/latest). Place the three files in `.obsidian/plugins/plan-year-month-day/` inside the vault, reload Obsidian and enable **Plan-Year-Month-Day** in Community plugins.

## Development

Use Node.js 24 and run `npm ci`, `npm run build` and `npm test`. The build combines the checked-in JavaScript sources without minification. The stylesheet and manifest ship unchanged. Test in a separate vault before using real notes. The screenshots show illustrative data.

[MIT license](LICENSE)
