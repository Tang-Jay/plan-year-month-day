# Plan-Year-Month-Day

Schedule milestones on a yearly calendar, set monthly targets and log each day's progress in Obsidian. Your tasks and counts stay in two Markdown notes in your vault.

[Install in Obsidian](https://community.obsidian.md/plugins/plan-year-month-day) · [Download the latest release](https://github.com/Tang-Jay/plan-year-month-day/releases/latest) · [Read in Simplified Chinese](README.zh-CN.md)

<p align="center">
  <a href="docs/overview.webp"><img src="docs/overview.webp" width="480" alt="The yearly calendar, monthly grid and daily log on one board"></a>
</p>

<table width="100%">
  <tr>
    <td width="33%" align="center"><a href="docs/daily.webp"><img src="docs/daily.webp" width="100%" alt="Daily log with controls to add or remove tasks and enter counts"></a></td>
    <td width="33%" align="center"><a href="docs/monthly.webp"><img src="docs/monthly.webp" width="100%" alt="Monthly grid showing unfilled days and a running total of 12 out of 20"></a></td>
    <td width="33%" align="center"><a href="docs/yearly.webp"><img src="docs/yearly.webp" width="100%" alt="Yearly calendar with monthly goals and tasks scheduled for specific dates"></a></td>
  </tr>
</table>

## First use

Say your goal is 20 practice sessions this month. You've completed ten so far. Log two more today and the [daily card and monthly grid](docs/progress.png) both show **12/20 (60%)**.

The interface is in Simplified Chinese. Use Obsidian 1.16.2 or later. No other plugin is required.

1. Enable the plugin and open the task board from the pie chart icon on the left ribbon. You can also search for **Plan-Year-Month-Day** in the command palette.
2. The first screen lists the missing notes. Choose the setup button to create them. To reuse compatible files, set their vault-relative paths in plugin settings first. Changing paths does not move data.
3. Use the first action below the daily cards. Enter a name, keep the monthly option selected and save. Click the goal on the card to set a total for this month.
4. Use the third or fourth action below the cards to enter counts for both monthly and dated tasks. Both actions are available on days with only dated tasks. With the daily card focused, Alt or Option + Shift + N adds a task. Alt or Option + Shift + D opens the removal picker. Select a task and check its month or date before confirming.

## Link a task to a note

Type `[[` to see recent files and notes already linked from the task plan. Filter them by name or alias. For other files, enter the complete name or path, or type a folder path ending in `/` to search its direct children. Select a result with the arrow keys and Enter or Tab, or click it. Escape dismisses the list. Press Enter again to save. Use `[[Reading#Chapter 2|outline]]` to link to a heading with a short label.

Click the link in a daily card, monthly grid or calendar to open the note in a new tab. Click the month or date label next to a calendar entry to edit the task. Appending links to an existing task keeps its counts and goal when the original name matches a single task that month. Give similar tasks distinct names.

Suggestions use Obsidian's local link resolver and cached metadata. The picker neither lists the entire vault nor reads the text of suggested files. No queries or paths leave the device.

## Calendar

In the [yearly calendar](docs/year.png), select a month heading or the add button below its task list to focus a blank monthly task. Select a date to schedule a one-off task. Click a listed task to edit or mark it complete, then save. The last button in the calendar header expands or collapses the year. Each section navigates independently. You can plan ahead, but actual counts are limited to today and earlier.

The calendar opens on this year if it has tasks. Otherwise it shows the next year with plans, or the most recent past year with tasks. If there are no tasks, it opens on this year. Use the shortcuts beneath the heading to switch to another year with tasks. Adding a task for a different year brings that year into view. Each month lists all its tasks, labeled by month or day.

Daily cards, the monthly grid, the task editor and the calendar show the same monthly tasks. Older study logs may have goals without a corresponding task. These appear in their original month unless the plan already schedules that task.

Reaching a monthly target automatically checks the task on the daily card and in the editor and strikes through its title across the board. If the count falls below the target, these marks disappear unless you checked the task manually. Automatic completion leaves the checkbox in the note unchanged.

Select a date in the monthly grid header to add a dated task. Dated tasks appear below monthly tasks in date order, one per row. Select the total beneath the task name or the ratio on the daily card to change the target for that task and date. The default is one. Select the scheduled cell to rename or check off the task.

Select the count at the bottom left of the daily card to enter progress. Changing or resetting the target preserves the actual count. Raising the target from one to five changes 1/1 to 1/5. Reaching the target checks the task in all three views. Checking it manually fills the remaining count and unchecking it clears the count. Custom progress is saved in a hidden comment on the dated task line, so renaming it preserves its progress and monthly tasks with the same name keep separate counts.

## What gets saved

| Action | Result |
| --- | --- |
| Daily count | Enter the total completed on the selected day. Saving again replaces that day's count. A blank monthly task count means missing. |
| Cumulative count | For monthly tasks, enter the month-to-date total. The board subtracts earlier counts and adjusts only the selected day. For dated tasks, enter that day's total in either form. If you completed two and then one more, enter three. |
| Monthly task counts | A dashed circle is unfilled. A filled cell shows the cumulative total through that date. Click either to review or enter counts. The percentage caps at 100% and the ratio keeps the actual total. |
| Task order | When a month has multiple tasks, drag the six-dot handle beside a name or click it to move the row up or down. You can also focus the handle and use the arrow keys. The order is saved per month in plugin settings and applies to daily cards, the monthly grid, the task editor and the calendar. Sorting leaves both notes unchanged. |
| Complete or rename a monthly task | Checking a monthly task keeps its counts. Renaming it keeps its daily counts and custom target for that month. Other months stay unchanged. If the new name already has records for that month, the board asks for another name. |
| Dated task target and count | Use a positive whole number for the target. In either form, leave a dated task blank to keep its count or enter zero to clear it. Changing or resetting the target preserves the count. Checking the box fills the remaining count. Unchecking it clears the count. |
| Delete a monthly task | Confirmation clears its daily counts and target for the selected month, including zero entries. Recreating it starts with a blank log. Default targets still apply. The same rule applies when saving removals on the yearly calendar. |
| Delete a dated task | The task, its target and its count are removed together. All other tasks and counts stay intact. |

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
