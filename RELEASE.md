# Plan-Year-Month-Day 1.0.3

**Monthly task deletion now clears the task’s daily counts and custom target for the selected month.** Check the month and task name before confirming. This applies both to the daily removal picker and to removals saved from the annual calendar. You can cancel before saving.

Checking off a task preserves its history. Removing a dated task has no effect on monthly counts. Updating the plugin does not remove any existing records.

**删除月任务会清除该任务在所选月份的每日计数和单独设置的目标。** 每日记录和年历都在保存前提示影响范围。勾选完成会保留记录。删除日任务不会影响同名月任务。升级本身不会清除任何计数。

Tested with Node.js 24 and isolated Chromium using synthetic notes. Tests cover cancellation, same-name tasks across months, legacy goals, stale edits and failed writes. Physical mobile devices were not tested.

[Installation](https://github.com/Tang-Jay/plan-year-month-day#manual-installation) · [中文说明](https://github.com/Tang-Jay/plan-year-month-day/blob/main/README.zh-CN.md)
